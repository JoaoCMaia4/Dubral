-- Step 18: quota-safe survey delivery. Apply after step 14. No emails are sent by this migration.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.dubral_survey_email_quota (
  period text PRIMARY KEY CHECK(period IN ('daily','monthly')),
  resets_at timestamptz NOT NULL,
  used_floor integer NOT NULL CHECK(used_floor>=0)
);
ALTER TABLE public.dubral_survey_email_quota ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dubral_survey_email_quota FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.dubral_survey_email_quota TO service_role;
-- The provider snapshot includes account-wide sends (including SMTP). The local
-- floor is advanced atomically before each attempt so concurrent Edge invocations
-- cannot independently spend the same headroom, even when provider data lags.
CREATE FUNCTION public.dubral_survey_quota_remaining(p_daily_used integer,p_daily_limit integer,p_daily_reset timestamptz,
 p_monthly_used integer,p_monthly_limit integer,p_monthly_reset timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE daily_floor integer; monthly_floor integer;
BEGIN
 IF p_daily_reset<=clock_timestamp() OR p_monthly_reset<=clock_timestamp() OR
    p_daily_used<0 OR p_monthly_used<0 OR p_daily_limit NOT BETWEEN 0 AND 100 OR p_monthly_limit NOT BETWEEN 0 AND 3000 THEN
   RETURN jsonb_build_object('daily_remaining',0,'monthly_remaining',0);
 END IF;
 SELECT used_floor INTO daily_floor FROM public.dubral_survey_email_quota WHERE period='daily' AND resets_at=p_daily_reset;
 SELECT used_floor INTO monthly_floor FROM public.dubral_survey_email_quota WHERE period='monthly' AND resets_at=p_monthly_reset;
 RETURN jsonb_build_object('daily_remaining',greatest(0,p_daily_limit-20-greatest(p_daily_used,coalesce(daily_floor,0))),
 'monthly_remaining',greatest(0,p_monthly_limit-20-greatest(p_monthly_used,coalesce(monthly_floor,0))));
END $$;
CREATE FUNCTION public.dubral_claim_survey_email_quota(p_survey text,p_kind text,p_recipient text,p_employee text,
 p_daily_used integer,p_daily_limit integer,p_daily_reset timestamptz,p_monthly_used integer,p_monthly_limit integer,p_monthly_reset timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE result text; existing text; capacity jsonb;
BEGIN
 -- A transaction lock shared by every survey claim, including Cron and manual publication.
 PERFORM pg_catalog.pg_advisory_xact_lock(18746,18);
 IF EXISTS (SELECT 1 FROM public.dubral_response_identity WHERE survey_key=p_survey AND employee_key=p_employee) THEN RETURN 'answered'; END IF;
 SELECT state INTO existing FROM public.dubral_survey_email_delivery WHERE survey_key=p_survey AND kind=p_kind AND recipient_key=p_recipient;
 IF existing IN ('sent','failed','uncertain') THEN RETURN existing; END IF;
 IF p_daily_reset<=clock_timestamp() OR p_monthly_reset<=clock_timestamp() OR EXISTS(
 SELECT 1 FROM public.dubral_survey_email_quota WHERE (period='daily' AND resets_at>p_daily_reset) OR (period='monthly' AND resets_at>p_monthly_reset)) THEN RETURN 'quota_wait'; END IF;
 capacity:=public.dubral_survey_quota_remaining(p_daily_used,p_daily_limit,p_daily_reset,p_monthly_used,p_monthly_limit,p_monthly_reset);
 IF (capacity->>'daily_remaining')::integer<=0 OR (capacity->>'monthly_remaining')::integer<=0 THEN RETURN 'quota_wait'; END IF;
 result:=public.dubral_claim_survey_email(p_survey,p_kind,p_recipient,p_employee);
 IF result='claimed' THEN
   INSERT INTO public.dubral_survey_email_quota AS q(period,resets_at,used_floor) VALUES
    ('daily',p_daily_reset,p_daily_used+1),('monthly',p_monthly_reset,p_monthly_used+1)
   ON CONFLICT(period) DO UPDATE SET used_floor=CASE WHEN q.resets_at=excluded.resets_at THEN greatest(q.used_floor+1,excluded.used_floor) ELSE excluded.used_floor END,
    resets_at=excluded.resets_at;
 END IF;
 RETURN result;
END $$;
-- Explicit 429 rejections are not ambiguous and should never exhaust the five
-- delivery attempts. Keep the existing delivery key and defer until eligible.
ALTER TABLE public.dubral_survey_email_delivery DROP CONSTRAINT dubral_survey_email_delivery_attempts_check;
ALTER TABLE public.dubral_survey_email_delivery ADD CONSTRAINT dubral_survey_email_delivery_attempts_check CHECK(attempts BETWEEN 0 AND 5);
CREATE FUNCTION public.dubral_defer_survey_email(p_survey text,p_kind text,p_recipient text,p_next_attempt_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 UPDATE public.dubral_survey_email_delivery SET state='retry',attempts=greatest(0,attempts-1),updated_at=now(),
 next_attempt_at=greatest(now()+interval '5 seconds',p_next_attempt_at)
 WHERE survey_key=p_survey AND kind=p_kind AND recipient_key=p_recipient AND state='sending';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.dubral_survey_quota_remaining(integer,integer,timestamptz,integer,integer,timestamptz),
 public.dubral_claim_survey_email_quota(text,text,text,text,integer,integer,timestamptz,integer,integer,timestamptz),
 public.dubral_defer_survey_email(text,text,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dubral_survey_quota_remaining(integer,integer,timestamptz,integer,integer,timestamptz),
 public.dubral_claim_survey_email_quota(text,text,text,text,integer,integer,timestamptz,integer,integer,timestamptz),
 public.dubral_defer_survey_email(text,text,text,timestamptz) TO service_role;
COMMIT;
