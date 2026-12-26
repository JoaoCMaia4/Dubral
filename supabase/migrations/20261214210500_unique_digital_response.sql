-- Step 09: preserve all historical answers. If duplicates exist, abort; review manually.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.survey_responses WHERE survey_id IS NOT NULL AND employee_id IS NOT NULL GROUP BY survey_id, employee_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Existing duplicate digital responses: review before applying step 09';
  END IF;
END $$;
CREATE UNIQUE INDEX dubral_unique_digital_response ON public.survey_responses (survey_id, employee_id);
COMMIT;
