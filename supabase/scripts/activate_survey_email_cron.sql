-- OPTIONAL: run ONLY after testing step 14 in staging.
-- Enable pg_cron, pg_net and Vault first, and create two secrets in Vault:
-- dubral_email_function_url = full HTTPS URL of send-survey-notification in THIS environment
-- dubral_email_cron_secret = same random secret as Edge Function DUBRAL_CRON_SECRET
-- Do not put secret values in this file. Confirm there is no previous email Cron job.
DO $$
BEGIN
 IF (SELECT count(*) FROM vault.decrypted_secrets WHERE name='dubral_email_function_url' AND decrypted_secret ~ '^https://[^/]+/functions/v1/send-survey-notification$')<>1
 OR (SELECT count(*) FROM vault.decrypted_secrets WHERE name='dubral_email_cron_secret' AND length(decrypted_secret)>=32)<>1 THEN
   RAISE EXCEPTION 'Missing or invalid DUBRAL Vault configuration';
 END IF;
END $$;
SELECT cron.schedule('dubral-survey-email-v14','*/5 * * * *', $job$
 SELECT net.http_post(
   url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='dubral_email_function_url'),
   headers := jsonb_build_object('Content-Type','application/json','x-dubral-cron-secret',
       (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='dubral_email_cron_secret')),
   body := '{}'::jsonb,
   timeout_milliseconds := 60000
 );
$job$);
-- To disable: SELECT cron.unschedule('dubral-survey-email-v14');
