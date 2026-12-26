-- Step 11: response_count counts stored response rows (digital + manual),
-- not the number of eligible recipients. Run after steps 09 and 10.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.survey_responses, public.manual_survey_responses, public.surveys IN SHARE ROW EXCLUSIVE MODE;

-- Do not silently double count if a legacy trigger is already maintaining the field.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
    WHERE NOT t.tgisinternal AND t.tgenabled <> 'D'
      AND t.tgrelid IN ('public.survey_responses'::regclass,'public.manual_survey_responses'::regclass,'public.surveys'::regclass)
      AND p.prosrc ILIKE '%response_count%'
  ) THEN
    RAISE EXCEPTION 'Existing response_count trigger found: review and reconcile before step 11';
  END IF;
  IF EXISTS (SELECT 1 FROM public.survey_responses r WHERE r.survey_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.surveys s WHERE s.id=r.survey_id))
     OR EXISTS (SELECT 1 FROM public.manual_survey_responses r WHERE r.survey_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.surveys s WHERE s.id=r.survey_id)) THEN
    RAISE EXCEPTION 'Orphan responses found: review before step 11';
  END IF;
END $$;

-- Reconcile all existing counters while writes are blocked, without deleting answers.
WITH counts AS (
  SELECT survey_id, sum(n) AS total FROM (
    SELECT survey_id, count(*) AS n FROM public.survey_responses GROUP BY survey_id
    UNION ALL
    SELECT survey_id, count(*) AS n FROM public.manual_survey_responses GROUP BY survey_id
  ) r GROUP BY survey_id
), expected AS (
  SELECT s.id, coalesce(c.total,0) AS total FROM public.surveys s LEFT JOIN counts c ON c.survey_id=s.id
)
UPDATE public.surveys s SET response_count=e.total FROM expected e
WHERE s.id=e.id AND s.response_count IS DISTINCT FROM e.total;
ALTER TABLE public.surveys ALTER COLUMN response_count SET DEFAULT 0,
  ALTER COLUMN response_count SET NOT NULL,
  ADD CONSTRAINT dubral_nonnegative_response_count CHECK (response_count >= 0);

CREATE FUNCTION public.dubral_sync_response_count() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    -- Editing answers, metadata or identity does not change the number of rows.
    IF OLD.survey_id IS NOT DISTINCT FROM NEW.survey_id THEN RETURN NEW; END IF;
    -- Acquire both parent locks in a stable order if a response is transferred.
    PERFORM s.id FROM public.surveys s WHERE s.id IN (OLD.survey_id,NEW.survey_id)
      ORDER BY s.id FOR NO KEY UPDATE;
  END IF;
  IF TG_OP<>'INSERT' THEN
    IF OLD.survey_id IS NOT NULL THEN
      -- A cascade from deletion of a survey can have no surviving parent row.
      UPDATE public.surveys SET response_count=response_count-1 WHERE id=OLD.survey_id;
    END IF;
  END IF;
  IF TG_OP<>'DELETE' THEN
    IF NEW.survey_id IS NULL THEN RAISE EXCEPTION 'Response must belong to a survey'; END IF;
    UPDATE public.surveys SET response_count=response_count+1 WHERE id=NEW.survey_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Response survey does not exist'; END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;

-- SECURITY INVOKER deliberately: ordinary API clients must not write the derived count.
-- The nested UPDATE performed by the privileged sync function runs as its owner.
CREATE FUNCTION public.dubral_guard_response_count() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.response_count IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'New survey response_count must be zero'; END IF;
  ELSIF NEW.response_count IS DISTINCT FROM OLD.response_count THEN
    IF pg_catalog.pg_trigger_depth() < 2 OR current_user <> (
      SELECT pg_catalog.pg_get_userbyid(p.proowner) FROM pg_catalog.pg_proc p
      WHERE p.oid='public.dubral_sync_response_count()'::regprocedure
    ) THEN
      RAISE EXCEPTION 'response_count is maintained automatically';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- TRUNCATE bypasses row triggers (including the identity registry from step 10).
CREATE FUNCTION public.dubral_block_response_truncate() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  RAISE EXCEPTION 'Use DELETE instead of TRUNCATE to preserve response counters and identities';
END $$;

CREATE TRIGGER dubral_guard_survey_response_count BEFORE INSERT OR UPDATE ON public.surveys
  FOR EACH ROW EXECUTE FUNCTION public.dubral_guard_response_count();
CREATE TRIGGER dubral_count_digital_responses AFTER INSERT OR UPDATE OR DELETE ON public.survey_responses
  FOR EACH ROW EXECUTE FUNCTION public.dubral_sync_response_count();
CREATE TRIGGER dubral_count_manual_responses AFTER INSERT OR UPDATE OR DELETE ON public.manual_survey_responses
  FOR EACH ROW EXECUTE FUNCTION public.dubral_sync_response_count();
CREATE TRIGGER dubral_block_digital_truncate BEFORE TRUNCATE ON public.survey_responses
  FOR EACH STATEMENT EXECUTE FUNCTION public.dubral_block_response_truncate();
CREATE TRIGGER dubral_block_manual_truncate BEFORE TRUNCATE ON public.manual_survey_responses
  FOR EACH STATEMENT EXECUTE FUNCTION public.dubral_block_response_truncate();
REVOKE ALL ON FUNCTION public.dubral_sync_response_count(), public.dubral_guard_response_count(), public.dubral_block_response_truncate() FROM PUBLIC, anon, authenticated;
COMMIT;
