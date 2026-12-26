-- DUBRAL Passo 17: inspeção administrativa, SEM alterações.
-- Executar no SQL Editor de um clone/teste ANTES de aplicar migrações.
-- Resultados de catálogos não provam autorização correta; testar com contas reais.
BEGIN TRANSACTION READ ONLY;
SELECT current_database() AS database_name, current_setting('server_version') AS postgres_version;
-- Tabelas base utilizadas pelo código. NULL significa ausente.
SELECT name, to_regclass('public.' || name) AS relation
FROM unnest(ARRAY['employees','employee_positions','positions','position_permissions','permissions','sectors','surveys','survey_responses','manual_survey_responses','notifications','audit_logs','dubral_response_identity','dubral_survey_email_delivery','dubral_survey_email_quota']) AS names(name);
-- Estrutura, tipos, valores por defeito e nulabilidade.
SELECT table_name,column_name,data_type,udt_name,is_nullable,column_default
FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('employees','employee_positions','positions','position_permissions','permissions','sectors','surveys','survey_responses','manual_survey_responses','notifications','audit_logs','dubral_response_identity','dubral_survey_email_delivery','dubral_survey_email_quota') ORDER BY table_name,ordinal_position;
-- RLS e políticas em vigor: rever SELECT, INSERT, UPDATE, DELETE e WITH CHECK.
SELECT c.relname AS relation, c.relrowsecurity AS rls_enabled,c.relforcerowsecurity AS rls_forced
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname;
SELECT tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' ORDER BY tablename,policyname;
SELECT table_name,grantee,privilege_type FROM information_schema.role_table_grants WHERE table_schema='public' AND grantee IN ('anon','authenticated','service_role','PUBLIC') ORDER BY table_name,grantee,privilege_type;
SELECT table_name,column_name,grantee,privilege_type FROM information_schema.column_privileges WHERE table_schema='public' AND grantee IN ('anon','authenticated','PUBLIC') AND table_name IN ('employees','employee_positions','positions','position_permissions','permissions','surveys','survey_responses','manual_survey_responses') ORDER BY table_name,column_name,grantee,privilege_type;
-- Triggers, constraints e funções existentes, incluindo duplicações de contadores ou emails.
SELECT c.relname AS relation,t.tgname AS trigger_name,t.tgenabled,pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY c.relname,t.tgname;
SELECT c.relname AS relation, con.conname,pg_get_constraintdef(con.oid) AS definition FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' ORDER BY c.relname,con.conname;
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS arguments,p.prosecdef AS security_definer,has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'dubral_%' ORDER BY p.proname;
SELECT extname,extversion FROM pg_extension WHERE extname IN ('pg_cron','pg_net','supabase_vault');
ROLLBACK;
-- Executar os blocos de diagnóstico nos PASSO-09, 10, 11 e 14 após confirmar os nomes e tipos acima.
-- A presença de RLS não basta: verificar políticas demasiado permissivas ou concessões a funções SECURITY DEFINER.
