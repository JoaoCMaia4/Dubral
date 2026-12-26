-- DUBRAL step 19: run ONLY on the restored Docker database, with psql ON_ERROR_STOP=1.
-- All fixtures and write probes are rolled back; no real user identifiers are printed.
BEGIN;
DO $$
DECLARE a uuid; u uuid; v uuid; au uuid; uu uuid; vu uuid;
s uuid := gen_random_uuid(); t uuid := gen_random_uuid(); d uuid := gen_random_uuid(); r uuid := gen_random_uuid();
BEGIN
 SELECT id,auth_user_id INTO a,au FROM public.employees WHERE role='admin' AND auth_user_id IS NOT NULL ORDER BY id LIMIT 1;
 SELECT id,auth_user_id INTO u,uu FROM public.employees WHERE role='user' AND auth_user_id IS NOT NULL ORDER BY id LIMIT 1;
 SELECT id,auth_user_id INTO v,vu FROM public.employees WHERE role='user' AND auth_user_id IS NOT NULL AND id<>u ORDER BY id LIMIT 1;
 IF a IS NULL OR u IS NULL OR v IS NULL THEN RAISE EXCEPTION 'Need one administrator and two workers'; END IF;
 PERFORM set_config('dubral_test.admin',a::text,true),set_config('dubral_test.admin_auth',au::text,true),
 set_config('dubral_test.user',u::text,true),set_config('dubral_test.user_auth',uu::text,true),
 set_config('dubral_test.other',v::text,true),set_config('dubral_test.other_auth',vu::text,true),
 set_config('dubral_test.survey',s::text,true),set_config('dubral_test.other_survey',t::text,true),
 set_config('dubral_test.draft',d::text,true),set_config('dubral_test.response',r::text,true);
 INSERT INTO public.surveys(id,title,status,questions,target_type,target_user_ids,is_template,response_count,created_by_id,created_at,updated_at,email_automation_enabled)
 VALUES(s,'TESTE RLS 19 - destinatario','active','[]','specific',ARRAY[u],false,0,a,now(),now(),false),
 (t,'TESTE RLS 19 - outro','active','[]','specific',ARRAY[v],false,0,a,now(),now(),false),
 (d,'TESTE RLS 19 - rascunho','draft','[]','all',NULL,false,0,a,now(),now(),false);
 INSERT INTO public.survey_responses(id,survey_id,employee_id,answers,created_at,updated_at) VALUES(r,t,v,'{}',now(),now());
END $$;
DO $$ BEGIN
 IF has_function_privilege('anon','public.cleanup_old_survey_responses()','EXECUTE') OR has_function_privilege('authenticated','public.cleanup_old_survey_responses()','EXECUTE') THEN RAISE EXCEPTION 'Cleanup still exposed'; END IF;
 IF has_function_privilege('anon','public.link_employee_to_auth()','EXECUTE') OR has_function_privilege('authenticated','public.link_employee_to_auth()','EXECUTE') THEN RAISE EXCEPTION 'Link function still exposed'; END IF;
 IF has_table_privilege('anon','public.employees','SELECT') OR has_table_privilege('authenticated','public.employees','DELETE') THEN RAISE EXCEPTION 'Unexpected employee grants'; END IF;
 IF EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND NOT rowsecurity) THEN RAISE EXCEPTION 'RLS missing'; END IF;
 RAISE NOTICE 'OK: privileged functions, anonymous grants and RLS';
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM set_config('request.jwt.claim.sub',current_setting('dubral_test.user_auth'),true),set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('dubral_test.user_auth'),'role','authenticated')::text,true);
END $$;
DO $$
DECLARE u uuid := current_setting('dubral_test.user')::uuid; v uuid := current_setting('dubral_test.other')::uuid;
s uuid := current_setting('dubral_test.survey')::uuid; t uuid := current_setting('dubral_test.other_survey')::uuid;
d uuid := current_setting('dubral_test.draft')::uuid; r uuid := current_setting('dubral_test.response')::uuid;
new_response uuid := gen_random_uuid(); n integer;
BEGIN
 IF dubral_private.actor_id() IS DISTINCT FROM u OR NOT dubral_private.has_perm('respond_surveys') OR dubral_private.has_perm('total') THEN RAISE EXCEPTION 'Worker permission mapping wrong'; END IF;
 IF (SELECT count(*) FROM public.employees) <> 1 OR EXISTS(SELECT 1 FROM public.employees WHERE id<>u) THEN RAISE EXCEPTION 'Worker sees other employee'; END IF;
 IF EXISTS(SELECT 1 FROM public.employee_positions WHERE employee_id<>u) THEN RAISE EXCEPTION 'Worker sees other employee positions'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.surveys WHERE id=s) OR EXISTS(SELECT 1 FROM public.surveys WHERE id IN (t,d)) THEN RAISE EXCEPTION 'Survey targeting or draft protection failed'; END IF;
 IF EXISTS(SELECT 1 FROM public.survey_responses WHERE employee_id IS DISTINCT FROM u) OR EXISTS(SELECT 1 FROM public.manual_survey_responses) THEN RAISE EXCEPTION 'Worker sees private responses'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.permissions) OR NOT EXISTS(SELECT 1 FROM public.employee_positions WHERE employee_id=u) THEN RAISE EXCEPTION 'Profile catalog unavailable'; END IF;
 BEGIN UPDATE public.employees SET role='admin' WHERE id=u; RAISE EXCEPTION 'Worker promoted self'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.employees SET auth_user_id=current_setting('dubral_test.other_auth')::uuid WHERE id=u; RAISE EXCEPTION 'Worker changed account link'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE public.employees SET role='admin' WHERE id=v; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'Worker modified other employee'; END IF;
 UPDATE public.position_permissions SET permission_id=permission_id; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'Worker modified grants'; END IF;
 UPDATE public.employee_positions SET position_id=position_id WHERE employee_id=u; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'Worker modified own positions'; END IF;
 UPDATE public.surveys SET title='UNAUTHORIZED' WHERE id=s; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'Worker edited survey'; END IF;
 DELETE FROM public.surveys WHERE id=s; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'Worker deleted survey'; END IF;
 UPDATE public.survey_responses SET answers='{}' WHERE id=r; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'Worker edited another response'; END IF;
 BEGIN INSERT INTO public.survey_responses(id,survey_id,employee_id,answers,created_at,updated_at) VALUES(gen_random_uuid(),s,v,'{}',now(),now()); RAISE EXCEPTION 'Worker impersonated another employee'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.survey_responses(id,survey_id,employee_id,answers,created_at,updated_at) VALUES(gen_random_uuid(),t,u,'{}',now(),now()); RAISE EXCEPTION 'Worker answered outside audience'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 INSERT INTO public.survey_responses(id,survey_id,employee_id,answers,created_at,updated_at) VALUES(new_response,s,u,'{}',now(),now());
 UPDATE public.survey_responses SET answers='{"test":true}' WHERE id=new_response; GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'Worker cannot edit own response'; END IF;
 BEGIN UPDATE public.survey_responses SET survey_id=t WHERE id=new_response; RAISE EXCEPTION 'Worker moved response'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM public.dubral_my_response_statuses() WHERE survey_id=s::text) THEN RAISE EXCEPTION 'Own status RPC broken'; END IF;
 IF (SELECT response_count FROM public.surveys WHERE id=s) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Response count trigger broken'; END IF;
 RAISE NOTICE 'OK: worker profile, targeting, own answer, counts and denied administrative operations';
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM set_config('request.jwt.claim.sub',current_setting('dubral_test.admin_auth'),true),set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('dubral_test.admin_auth'),'role','authenticated')::text,true);
END $$;
DO $$
DECLARE a uuid := current_setting('dubral_test.admin')::uuid; s uuid := current_setting('dubral_test.survey')::uuid;
t uuid := current_setting('dubral_test.other_survey')::uuid; d uuid := current_setting('dubral_test.draft')::uuid; n integer;
BEGIN
 IF dubral_private.actor_id() IS DISTINCT FROM a OR NOT dubral_private.real_admin() OR NOT dubral_private.has_perm('manage_sectors') THEN RAISE EXCEPTION 'Administrator lost permissions'; END IF;
 IF (SELECT count(*) FROM public.employees)<2 OR (SELECT count(*) FROM public.surveys WHERE id IN(s,t,d))<>3 THEN RAISE EXCEPTION 'Administrator lost read access'; END IF;
 IF (SELECT count(*) FROM public.survey_responses WHERE survey_id IN(s,t))<>2 THEN RAISE EXCEPTION 'Administrator cannot see results'; END IF;
 UPDATE public.surveys SET title='TESTE RLS 19 - admin' WHERE id=d; GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'Administrator cannot edit survey'; END IF;
 INSERT INTO public.surveys(id,title,status,questions,target_type,is_template,response_count,created_by_id,created_at,updated_at,email_automation_enabled)
 VALUES(gen_random_uuid(),'TESTE RLS 19 - criacao admin','draft','[]','all',false,0,a,now(),now(),false);
 RAISE NOTICE 'OK: administrator retains access, results, creation and editing';
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASSO 19: testes SQL aprovados; dados de teste revertidos' AS resultado;
