-- OPTIONAL: psql -v ON_ERROR_STOP=1 -d dubral_test_counts -f tests/response-count.integration.sql
-- ONLY in a new disposable PostgreSQL database named dubral_test_counts. Never production.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database() <> 'dubral_test_counts' OR to_regclass('public.surveys') IS NOT NULL OR to_regclass('public.survey_responses') IS NOT NULL OR to_regclass('public.manual_survey_responses') IS NOT NULL THEN
  RAISE EXCEPTION 'Requires a new disposable database named dubral_test_counts';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
CREATE TABLE public.surveys(id integer PRIMARY KEY,response_count integer);
CREATE TABLE public.survey_responses(id integer PRIMARY KEY,survey_id integer REFERENCES public.surveys ON DELETE CASCADE,answers text);
CREATE TABLE public.manual_survey_responses(id integer PRIMARY KEY,survey_id integer REFERENCES public.surveys ON DELETE CASCADE,answers text);
INSERT INTO public.surveys VALUES (1,99),(2,NULL),(3,-7);
INSERT INTO public.survey_responses VALUES(1,1,'a');
INSERT INTO public.manual_survey_responses VALUES(1,1,'b');
\ir ../supabase/migrations/20261214211500_atomic_response_counts.sql
CREATE FUNCTION public.assert_counts(a integer,b integer,c integer) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 IF (SELECT response_count FROM public.surveys WHERE id=1) IS DISTINCT FROM a OR (SELECT response_count FROM public.surveys WHERE id=2) IS DISTINCT FROM b OR (SELECT response_count FROM public.surveys WHERE id=3) IS DISTINCT FROM c THEN RAISE EXCEPTION 'Unexpected counters'; END IF;
END $$;
SELECT public.assert_counts(2,0,0);
INSERT INTO public.survey_responses VALUES(2,1,'c'),(3,1,'d');
INSERT INTO public.manual_survey_responses VALUES(2,1,'e');
SELECT public.assert_counts(5,0,0);
UPDATE public.survey_responses SET answers='changed' WHERE id=1;
UPDATE public.manual_survey_responses SET answers='changed' WHERE id=1;
SELECT public.assert_counts(5,0,0);
UPDATE public.survey_responses SET survey_id=2 WHERE id=1;
SELECT public.assert_counts(4,1,0);
DELETE FROM public.manual_survey_responses WHERE id=1;
DELETE FROM public.survey_responses WHERE id=2;
SELECT public.assert_counts(2,1,0);
BEGIN;
 INSERT INTO public.manual_survey_responses VALUES(3,1,'rollback');
 SELECT public.assert_counts(3,1,0);
ROLLBACK;
SELECT public.assert_counts(2,1,0);
DO $$ BEGIN
 BEGIN UPDATE public.surveys SET response_count=123 WHERE id=1;
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'response_count is maintained automatically' THEN RAISE; END IF; RETURN; END;
 RAISE EXCEPTION 'Direct counter manipulation was not blocked';
END $$;
DO $$ BEGIN
 BEGIN TRUNCATE public.manual_survey_responses;
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Use DELETE instead%' THEN RAISE; END IF; RETURN; END;
 RAISE EXCEPTION 'TRUNCATE was not blocked';
END $$;
-- Exercise the trigger under a non-owner client with no UPDATE on surveys.
GRANT INSERT,SELECT ON public.survey_responses TO authenticated;
SET ROLE authenticated;
INSERT INTO public.survey_responses VALUES(4,2,'client');
RESET ROLE;
SELECT public.assert_counts(2,2,0);
DELETE FROM public.surveys WHERE id=1;
SELECT public.assert_counts(NULL,2,0);
INSERT INTO public.surveys(id) VALUES(4);
DO $$ BEGIN IF (SELECT response_count FROM public.surveys WHERE id=4)<>0 THEN RAISE EXCEPTION 'Bad default'; END IF; END $$;
SELECT 'Counter integration smoke checks passed' AS result;
