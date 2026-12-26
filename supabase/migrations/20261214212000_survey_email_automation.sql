-- Step 14. Apply after the response-identity migration. No emails are sent by this migration.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.surveys ADD COLUMN IF NOT EXISTS notification_sent_at timestamptz;
ALTER TABLE public.surveys ADD COLUMN email_automation_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN email_automation_checked_at timestamptz,
  ADD COLUMN email_reminder_completed_at timestamptz;
-- Do not unexpectedly resend old publications: earlier code did not reliably record delivery.
UPDATE public.surveys SET email_automation_enabled=true
 WHERE is_template IS NOT TRUE AND (status='draft' OR
 (status='active' AND start_date IS NOT NULL AND start_date::timestamptz > now()));
ALTER TABLE public.surveys ALTER COLUMN email_automation_enabled SET DEFAULT true;
CREATE TABLE public.dubral_survey_email_delivery (
  survey_key text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('publication','reminder')),
  recipient_key text NOT NULL CHECK(length(recipient_key)=64),
  state text NOT NULL CHECK(state IN ('sending','sent','retry','failed','uncertain')),
  attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 5),
  updated_at timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz,
  PRIMARY KEY(survey_key,kind,recipient_key)
);
ALTER TABLE public.dubral_survey_email_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dubral_survey_email_delivery FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.dubral_survey_email_delivery TO service_role;
GRANT SELECT ON public.dubral_response_identity TO service_role;
-- The browser cannot forge delivery or scheduling metadata.
CREATE FUNCTION public.dubral_guard_email_metadata() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF current_user IN ('anon','authenticated') THEN
   IF TG_OP='INSERT' THEN
     NEW.email_automation_enabled := true;
     NEW.notification_sent_at := NULL;
     NEW.email_automation_checked_at := NULL;
     NEW.email_reminder_completed_at := NULL;
   ELSIF NEW.email_automation_enabled IS DISTINCT FROM OLD.email_automation_enabled
      OR NEW.notification_sent_at IS DISTINCT FROM OLD.notification_sent_at
      OR NEW.email_automation_checked_at IS DISTINCT FROM OLD.email_automation_checked_at
      OR NEW.email_reminder_completed_at IS DISTINCT FROM OLD.email_reminder_completed_at THEN
     RAISE EXCEPTION 'Email metadata is maintained by the server';
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dubral_guard_email_metadata BEFORE INSERT OR UPDATE ON public.surveys
 FOR EACH ROW EXECUTE FUNCTION public.dubral_guard_email_metadata();
REVOKE ALL ON FUNCTION public.dubral_guard_email_metadata() FROM PUBLIC, anon, authenticated;
-- Atomic claim, shared by immediate requests and Cron. Retry only an explicit rate-limit rejection.
-- An interrupted or uncertain send stays blocked until an administrator reconciles it with Resend.
CREATE FUNCTION public.dubral_claim_survey_email(p_survey text,p_kind text,p_recipient text,p_employee text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE claimed text; existing text;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.surveys s WHERE s.id::text=p_survey AND s.email_automation_enabled
   AND s.is_template IS NOT TRUE AND s.status='active'
   AND (s.start_date IS NULL OR s.start_date::timestamptz <= now())
   AND (s.end_date IS NULL OR s.end_date::timestamptz > now())
   AND ((p_kind='publication' AND s.notification_sent_at IS NULL) OR
        (p_kind='reminder' AND s.notification_sent_at IS NOT NULL AND s.email_reminder_completed_at IS NULL
         AND s.end_date IS NOT NULL AND s.end_date::timestamptz <= now()+interval '24 hours'))) THEN
   RETURN 'ineligible';
 END IF;
 IF p_kind='reminder' AND EXISTS (SELECT 1 FROM public.dubral_response_identity r WHERE r.survey_key=p_survey AND r.employee_key=p_employee) THEN
   RETURN 'answered';
 END IF;
 INSERT INTO public.dubral_survey_email_delivery AS d(survey_key,kind,recipient_key,state,attempts)
 VALUES(p_survey,p_kind,p_recipient,'sending',1)
 ON CONFLICT(survey_key,kind,recipient_key) DO UPDATE SET state='sending',attempts=d.attempts+1,updated_at=now(),next_attempt_at=NULL
 WHERE d.state='retry' AND d.attempts<5 AND d.next_attempt_at<=now()
 RETURNING state INTO claimed;
 IF claimed IS NOT NULL THEN RETURN 'claimed'; END IF;
 SELECT CASE WHEN state='sending' AND updated_at < now()-interval '2 minutes' THEN 'uncertain' ELSE state END INTO existing FROM public.dubral_survey_email_delivery WHERE survey_key=p_survey AND kind=p_kind AND recipient_key=p_recipient;
 RETURN coalesce(existing,'sending');
END $$;
CREATE FUNCTION public.dubral_finish_survey_email(p_survey text,p_kind text,p_recipient text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_state NOT IN ('sent','retry','failed','uncertain') THEN RAISE EXCEPTION 'Invalid delivery state'; END IF;
 UPDATE public.dubral_survey_email_delivery SET
  state=CASE WHEN p_state='retry' AND attempts>=5 THEN 'failed' ELSE p_state END,
  updated_at=now(),next_attempt_at=CASE WHEN p_state='retry' AND attempts<5 THEN now()+interval '5 minutes' ELSE NULL END
 WHERE survey_key=p_survey AND kind=p_kind AND recipient_key=p_recipient AND state='sending';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.dubral_claim_survey_email(text,text,text,text),public.dubral_finish_survey_email(text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dubral_claim_survey_email(text,text,text,text),public.dubral_finish_survey_email(text,text,text,text) TO service_role;
COMMIT;
