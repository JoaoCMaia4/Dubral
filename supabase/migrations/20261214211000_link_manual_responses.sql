-- Step 10: run after step 09, on a test copy first. No historical answers are deleted.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.employees, public.survey_responses, public.manual_survey_responses IN SHARE ROW EXCLUSIVE MODE;
-- Use the actual employee primary-key type (not assumed UUID or bigint).
DO $$
DECLARE typ text;
BEGIN
  SELECT format_type(atttypid, atttypmod) INTO typ FROM pg_attribute
    WHERE attrelid='public.employees'::regclass AND attname='id' AND NOT attisdropped;
  IF typ IS NULL THEN RAISE EXCEPTION 'Missing employees.id'; END IF;
  EXECUTE format('ALTER TABLE public.manual_survey_responses ADD COLUMN linked_employee_id %s REFERENCES public.employees(id) ON DELETE RESTRICT',typ);
END $$;
-- Only match unique non-empty numbers; unknown/ambiguous historic numbers stay unlinked.
UPDATE public.manual_survey_responses m SET linked_employee_id=e.id
FROM public.employees e
WHERE nullif(btrim(m.employee_number::text),'') IS NOT NULL
  AND btrim(e.employee_number::text)=btrim(m.employee_number::text)
  AND NOT EXISTS (SELECT 1 FROM public.employees e2 WHERE e2.id<>e.id AND btrim(e2.employee_number::text)=btrim(m.employee_number::text));
-- A unique registry arbitrates concurrent inserts across both response tables.
CREATE TABLE public.dubral_response_identity (
  survey_key text NOT NULL, employee_key text NOT NULL,
  source text NOT NULL CHECK (source IN ('digital','manual')), response_key text NOT NULL,
  PRIMARY KEY(survey_key,employee_key), UNIQUE(source,response_key)
);
ALTER TABLE public.dubral_response_identity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dubral_response_identity FROM PUBLIC, anon, authenticated;
INSERT INTO public.dubral_response_identity SELECT survey_id::text,employee_id::text,'digital',id::text FROM public.survey_responses WHERE survey_id IS NOT NULL AND employee_id IS NOT NULL;
INSERT INTO public.dubral_response_identity SELECT survey_id::text,linked_employee_id::text,'manual',id::text FROM public.manual_survey_responses WHERE survey_id IS NOT NULL AND linked_employee_id IS NOT NULL;
-- Also prevent repeated manual numbers (including unresolved historical rows).
CREATE UNIQUE INDEX dubral_unique_manual_number ON public.manual_survey_responses(survey_id,(btrim(employee_number::text))) WHERE nullif(btrim(employee_number::text),'') IS NOT NULL;
CREATE FUNCTION public.dubral_validate_manual_identity() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE matched public.employees%ROWTYPE;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF OLD.linked_employee_id IS NOT NULL AND NEW.linked_employee_id IS DISTINCT FROM OLD.linked_employee_id THEN
      RAISE EXCEPTION 'Cannot transfer a linked manual response';
    END IF;
    IF NEW.survey_id IS DISTINCT FROM OLD.survey_id OR NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'Cannot move a manual response'; END IF;
    IF NEW.linked_employee_id IS NOT DISTINCT FROM OLD.linked_employee_id AND NEW.employee_number IS NOT DISTINCT FROM OLD.employee_number THEN RETURN NEW; END IF;
  END IF;
  IF NEW.linked_employee_id IS NULL OR nullif(btrim(NEW.employee_number::text),'') IS NULL THEN RAISE EXCEPTION 'Registered employee required'; END IF;
  SELECT * INTO matched FROM public.employees e WHERE e.id=NEW.linked_employee_id FOR KEY SHARE;
  IF NOT FOUND OR btrim(matched.employee_number::text) IS DISTINCT FROM btrim(NEW.employee_number::text)
     OR EXISTS(SELECT 1 FROM public.employees e WHERE e.id<>NEW.linked_employee_id AND btrim(e.employee_number::text)=btrim(NEW.employee_number::text)) THEN
    RAISE EXCEPTION 'Employee number missing or ambiguous';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dubral_validate_manual_identity BEFORE INSERT OR UPDATE ON public.manual_survey_responses FOR EACH ROW EXECUTE FUNCTION public.dubral_validate_manual_identity();
CREATE FUNCTION public.dubral_sync_response_identity() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; old_employee text; new_employee text;
BEGIN
  kind := CASE WHEN TG_TABLE_NAME='survey_responses' THEN 'digital' ELSE 'manual' END;
  IF TG_OP<>'INSERT' THEN
    old_employee := CASE WHEN kind='digital' THEN to_jsonb(OLD)->>'employee_id' ELSE to_jsonb(OLD)->>'linked_employee_id' END;
  END IF;
  IF TG_OP<>'DELETE' THEN
    new_employee := CASE WHEN kind='digital' THEN to_jsonb(NEW)->>'employee_id' ELSE to_jsonb(NEW)->>'linked_employee_id' END;
  END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.survey_id IS NOT DISTINCT FROM NEW.survey_id AND OLD.id IS NOT DISTINCT FROM NEW.id AND old_employee IS NOT DISTINCT FROM new_employee THEN RETURN NEW; END IF;
  END IF;
  IF TG_OP<>'INSERT' THEN
    DELETE FROM public.dubral_response_identity WHERE source=kind AND response_key=OLD.id::text;
  END IF;
  IF TG_OP<>'DELETE' THEN
    IF NEW.survey_id IS NOT NULL AND new_employee IS NOT NULL THEN
      INSERT INTO public.dubral_response_identity(survey_key,employee_key,source,response_key) VALUES(NEW.survey_id::text,new_employee,kind,NEW.id::text);
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER dubral_sync_digital_identity AFTER INSERT OR UPDATE OR DELETE ON public.survey_responses FOR EACH ROW EXECUTE FUNCTION public.dubral_sync_response_identity();
CREATE TRIGGER dubral_sync_manual_identity AFTER INSERT OR UPDATE OR DELETE ON public.manual_survey_responses FOR EACH ROW EXECUTE FUNCTION public.dubral_sync_response_identity();
REVOKE ALL ON FUNCTION public.dubral_validate_manual_identity(), public.dubral_sync_response_identity() FROM PUBLIC, anon, authenticated;
-- A worker can see only the status of their own responses, never manual answers or other workers.
CREATE FUNCTION public.dubral_my_response_statuses() RETURNS TABLE(survey_id text,is_manual boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT r.survey_key,r.source='manual' FROM public.dubral_response_identity r
 JOIN public.employees e ON e.id::text=r.employee_key WHERE e.auth_user_id=auth.uid()
 AND (SELECT count(*) FROM public.employees a WHERE a.auth_user_id=auth.uid())=1
$$;
REVOKE ALL ON FUNCTION public.dubral_my_response_statuses() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dubral_my_response_statuses() TO authenticated;
COMMIT;
