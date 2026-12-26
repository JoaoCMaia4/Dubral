-- DUBRAL step 19. Test against a restored copy before production.
-- No historical data deleted. Uses the exact UUID/array schema exported by DUBRAL.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.employees, public.employee_positions, public.positions,
 public.position_permissions, public.permissions, public.sectors, public.surveys,
 public.survey_responses, public.manual_survey_responses IN SHARE ROW EXCLUSIVE MODE;

-- Do not silently drop newly introduced or custom policies.
DO $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename IN
 ('employees','employee_positions','positions','position_permissions','permissions','sectors','surveys','survey_responses','manual_survey_responses');
 IF n <> 33 OR EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename IN
 ('employees','employee_positions','positions','position_permissions','permissions','sectors','surveys','survey_responses','manual_survey_responses')
 AND (permissive <> 'PERMISSIVE' OR roles <> ARRAY['authenticated'::name]
 OR (policyname <> 'employees_select_own' AND (coalesce(qual,'true') <> 'true' OR coalesce(with_check,'true') <> 'true'))))
 THEN RAISE EXCEPTION 'Unexpected existing policies; compare with DUBRAL_Politicas.txt before proceeding'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.employees WHERE role='admin' AND auth_user_id IS NOT NULL) THEN
  RAISE EXCEPTION 'No linked administrator found'; END IF;
END $$;
CREATE UNIQUE INDEX dubral_unique_employee_auth_user ON public.employees(auth_user_id) WHERE auth_user_id IS NOT NULL;
INSERT INTO public.permissions(id,key,label) VALUES (gen_random_uuid(),'manage_sectors','Gerir setores') ON CONFLICT (key) DO NOTHING;

-- Helpers are not in the Data API schema; no caller-supplied identity for actor checks.
CREATE SCHEMA dubral_private;
REVOKE ALL ON SCHEMA dubral_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA dubral_private TO authenticated;
CREATE FUNCTION dubral_private.actor_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT id FROM public.employees WHERE auth_user_id=auth.uid()
$$;
CREATE FUNCTION dubral_private.real_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.employees WHERE id=dubral_private.actor_id() AND role='admin')
$$;
CREATE FUNCTION dubral_private.canonical(p text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE p WHEN 'answer_surveys' THEN 'respond_surveys' WHEN 'view_all_results' THEN 'view_responses'
 WHEN 'view_own_results' THEN 'view_own_responses' ELSE p END
$$;
CREATE FUNCTION dubral_private.has_perm(p text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT dubral_private.real_admin() OR EXISTS(
 SELECT 1 FROM public.employee_positions ep JOIN public.position_permissions pp ON pp.position_id=ep.position_id
 JOIN public.permissions pe ON pe.id=pp.permission_id WHERE ep.employee_id=dubral_private.actor_id()
 AND (pe.key='total' OR dubral_private.canonical(pe.key)=dubral_private.canonical(p)))
$$;
CREATE FUNCTION dubral_private.directory() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT dubral_private.has_perm('manage_employees') OR dubral_private.has_perm('create_all_surveys')
 OR dubral_private.has_perm('create_own_surveys') OR dubral_private.has_perm('view_responses') OR dubral_private.has_perm('view_own_responses')
$$;
-- Delegated managers may manage ordinary workers/positions, not grant elevated capabilities.
CREATE FUNCTION dubral_private.basic_position(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.positions WHERE id=p) AND NOT EXISTS(
 SELECT 1 FROM public.position_permissions pp JOIN public.permissions pe ON pe.id=pp.permission_id
 WHERE pp.position_id=p AND dubral_private.canonical(pe.key) <> 'respond_surveys')
$$;
CREATE FUNCTION dubral_private.basic_employee(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.employees WHERE id=p AND role='user') AND NOT EXISTS(
 SELECT 1 FROM public.employee_positions ep JOIN public.position_permissions pp ON pp.position_id=ep.position_id
 JOIN public.permissions pe ON pe.id=pp.permission_id WHERE ep.employee_id=p AND dubral_private.canonical(pe.key) <> 'respond_surveys')
$$;
CREATE FUNCTION dubral_private.basic_grant(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.permissions WHERE id=p AND dubral_private.canonical(key)='respond_surveys')
$$;
CREATE FUNCTION dubral_private.employee_manager(p uuid, p_role text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT dubral_private.real_admin() OR (p_role='user' AND (dubral_private.has_perm('total') OR
 (dubral_private.has_perm('manage_employees') AND p<>dubral_private.actor_id() AND dubral_private.basic_employee(p))))
$$;
CREATE FUNCTION dubral_private.can_assign(p_employee uuid,p_position uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT dubral_private.real_admin() OR (dubral_private.has_perm('total') AND EXISTS(SELECT 1 FROM public.employees WHERE id=p_employee AND role='user')) OR
 (dubral_private.has_perm('manage_employees') AND p_employee<>dubral_private.actor_id() AND dubral_private.basic_employee(p_employee) AND dubral_private.basic_position(p_position))
$$;
CREATE FUNCTION dubral_private.can_edit_position(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT dubral_private.has_perm('total') OR (dubral_private.has_perm('manage_positions') AND dubral_private.basic_position(p))
$$;
CREATE FUNCTION dubral_private.can_edit_grant(p_position uuid,p_permission uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT dubral_private.has_perm('total') OR (dubral_private.has_perm('manage_positions') AND dubral_private.basic_position(p_position) AND dubral_private.basic_grant(p_permission))
$$;
CREATE FUNCTION dubral_private.recipient(p_employee uuid,p_type text,p_sectors uuid[],p_positions uuid[],p_users uuid[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.employees e WHERE e.id=p_employee AND CASE p_type
 WHEN 'all' THEN true WHEN 'sector' THEN e.sector_id=ANY(p_sectors)
 WHEN 'specific' THEN e.id=ANY(p_users) WHEN 'position' THEN EXISTS(SELECT 1 FROM public.employee_positions ep WHERE ep.employee_id=e.id AND ep.position_id=ANY(p_positions))
 ELSE false END)
$$;
CREATE FUNCTION dubral_private.manage_survey(p_owner uuid,p_template boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN p_template THEN dubral_private.has_perm('manage_templates') ELSE dubral_private.has_perm('create_all_surveys') OR
 (p_owner=dubral_private.actor_id() AND dubral_private.has_perm('create_own_surveys')) END
$$;
CREATE FUNCTION dubral_private.results_for(p_owner uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT dubral_private.has_perm('view_responses') OR (p_owner=dubral_private.actor_id() AND dubral_private.has_perm('view_own_responses'))
$$;
CREATE FUNCTION dubral_private.results(p_survey uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.surveys s WHERE s.id=p_survey AND NOT s.is_template AND dubral_private.results_for(s.created_by_id))
$$;
CREATE FUNCTION dubral_private.respond(p_survey uuid,p_employee uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT p_employee=dubral_private.actor_id() AND dubral_private.has_perm('respond_surveys') AND EXISTS(
 SELECT 1 FROM public.surveys s WHERE s.id=p_survey AND NOT s.is_template AND s.status='active'
 AND (s.start_date IS NULL OR s.start_date<=now()) AND (s.end_date IS NULL OR s.end_date>=now())
 AND dubral_private.recipient(p_employee,s.target_type,s.target_sector_ids,s.target_position_ids,s.target_user_ids))
$$;
CREATE FUNCTION dubral_private.responded(p_survey uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.dubral_response_identity r WHERE r.survey_key=p_survey::text AND r.employee_key=dubral_private.actor_id()::text)
$$;
CREATE FUNCTION dubral_private.manual_allowed(p_survey uuid,p_employee uuid,p_new boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT dubral_private.has_perm('view_responses') AND EXISTS(SELECT 1 FROM public.surveys s WHERE s.id=p_survey AND NOT s.is_template
 AND s.status IN ('active','closed','archived') AND (s.start_date IS NULL OR s.start_date<=now())
 AND (NOT p_new OR dubral_private.recipient(p_employee,s.target_type,s.target_sector_ids,s.target_position_ids,s.target_user_ids)))
$$;

-- Old automatic linking by email conflicts with the updated invite function, which
-- creates and links a specific account explicitly. Keep the trigger callable internally
-- but make it inert. Existing account links are not modified.
CREATE OR REPLACE FUNCTION public.link_employee_to_auth() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.link_employee_to_auth(), public.cleanup_old_survey_responses() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.cleanup_old_survey_responses() SET search_path='';

-- Guard columns not protected by a row predicate alone.
CREATE FUNCTION dubral_private.verified_email(p_email text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=auth.uid() AND u.email_confirmed_at IS NOT NULL AND lower(u.email)=lower(p_email))
$$;
CREATE FUNCTION dubral_private.guard_employee() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE actor uuid;
BEGIN
 IF current_user NOT IN ('authenticated','anon') THEN RETURN NEW; END IF;
 actor := dubral_private.actor_id();
 IF TG_OP='INSERT' THEN
   IF NEW.auth_user_id IS NOT NULL OR NEW.role IS NULL OR NEW.role NOT IN ('user','admin') OR (NEW.role='admin' AND NOT dubral_private.real_admin()) THEN
     RAISE EXCEPTION 'Invalid employee identity or role' USING ERRCODE='42501'; END IF;
 ELSE
   IF NEW.id IS DISTINCT FROM OLD.id OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN
     RAISE EXCEPTION 'Account association is maintained by the server' USING ERRCODE='42501'; END IF;
   IF NEW.role IS DISTINCT FROM OLD.role AND (NOT dubral_private.real_admin() OR OLD.id=actor OR NEW.role IS NULL OR NEW.role NOT IN ('user','admin')) THEN
     RAISE EXCEPTION 'Role change forbidden' USING ERRCODE='42501'; END IF;
   IF NOT coalesce(dubral_private.employee_manager(OLD.id,OLD.role),false) AND
     (to_jsonb(NEW)-ARRAY['email','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['email','updated_at']) THEN
     RAISE EXCEPTION 'Only the verified email may be synchronized' USING ERRCODE='42501'; END IF;
   IF OLD.id=actor AND NEW.email IS DISTINCT FROM OLD.email AND NOT dubral_private.verified_email(NEW.email) THEN
     RAISE EXCEPTION 'Confirm email in Auth first' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dubral_rls_guard_employee BEFORE INSERT OR UPDATE ON public.employees FOR EACH ROW EXECUTE FUNCTION dubral_private.guard_employee();
CREATE FUNCTION dubral_private.guard_digital_response() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF current_user IN ('authenticated','anon') AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.survey_id IS DISTINCT FROM OLD.survey_id OR NEW.employee_id IS DISTINCT FROM OLD.employee_id OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
  RAISE EXCEPTION 'Response identity is immutable' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dubral_rls_guard_digital_response BEFORE UPDATE ON public.survey_responses FOR EACH ROW EXECUTE FUNCTION dubral_private.guard_digital_response();
CREATE FUNCTION dubral_private.guard_survey() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF current_user IN ('authenticated','anon') AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.created_by_id IS DISTINCT FROM OLD.created_by_id OR NEW.is_template IS DISTINCT FROM OLD.is_template OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
  RAISE EXCEPTION 'Survey identity and type are immutable' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dubral_rls_guard_survey BEFORE UPDATE ON public.surveys FOR EACH ROW EXECUTE FUNCTION dubral_private.guard_survey();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA dubral_private FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA dubral_private TO authenticated;
REVOKE EXECUTE ON FUNCTION dubral_private.guard_employee(),dubral_private.guard_digital_response(),dubral_private.guard_survey() FROM authenticated;

-- Remove legacy permissive policies. RLS uses OR between permissive policies.
DO $$
DECLARE r record;
BEGIN
 FOR r IN SELECT tablename,policyname FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename IN
 ('employees','employee_positions','positions','position_permissions','permissions','sectors','surveys','survey_responses','manual_survey_responses') LOOP
 EXECUTE format('DROP POLICY %I ON public.%I',r.policyname,r.tablename);
 END LOOP;
END $$;
REVOKE ALL ON public.employees, public.employee_positions, public.positions, public.position_permissions, public.permissions, public.sectors, public.surveys, public.survey_responses, public.manual_survey_responses FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employees, public.employee_positions, public.positions, public.position_permissions, public.permissions, public.sectors, public.surveys, public.survey_responses, public.manual_survey_responses TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.employees TO authenticated; -- deletion only through existing safe RPC
GRANT SELECT ON public.permissions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_positions, public.positions, public.position_permissions, public.sectors, public.surveys, public.survey_responses, public.manual_survey_responses TO authenticated;

CREATE POLICY dubral_employee_read ON public.employees FOR SELECT TO authenticated USING (id=(SELECT dubral_private.actor_id()) OR (SELECT dubral_private.directory()));
CREATE POLICY dubral_employee_insert ON public.employees FOR INSERT TO authenticated WITH CHECK (auth_user_id IS NULL AND (SELECT dubral_private.has_perm('manage_employees')) AND (role='user' OR (role='admin' AND (SELECT dubral_private.real_admin()))));
CREATE POLICY dubral_employee_update ON public.employees FOR UPDATE TO authenticated USING (id=(SELECT dubral_private.actor_id()) OR dubral_private.employee_manager(id,role)) WITH CHECK (id=(SELECT dubral_private.actor_id()) OR dubral_private.employee_manager(id,role));

CREATE POLICY dubral_employee_position_read ON public.employee_positions FOR SELECT TO authenticated USING (employee_id=(SELECT dubral_private.actor_id()) OR (SELECT dubral_private.directory()));
CREATE POLICY dubral_employee_position_write ON public.employee_positions FOR ALL TO authenticated USING (dubral_private.can_assign(employee_id,position_id)) WITH CHECK (dubral_private.can_assign(employee_id,position_id));
CREATE POLICY dubral_permission_read ON public.permissions FOR SELECT TO authenticated USING ((SELECT dubral_private.actor_id()) IS NOT NULL);
CREATE POLICY dubral_position_read ON public.positions FOR SELECT TO authenticated USING ((SELECT dubral_private.actor_id()) IS NOT NULL);
CREATE POLICY dubral_position_insert ON public.positions FOR INSERT TO authenticated WITH CHECK ((SELECT dubral_private.has_perm('manage_positions')));
CREATE POLICY dubral_position_update ON public.positions FOR UPDATE TO authenticated USING (dubral_private.can_edit_position(id)) WITH CHECK (dubral_private.can_edit_position(id));
CREATE POLICY dubral_position_delete ON public.positions FOR DELETE TO authenticated USING (dubral_private.can_edit_position(id));
CREATE POLICY dubral_position_permission_read ON public.position_permissions FOR SELECT TO authenticated USING ((SELECT dubral_private.actor_id()) IS NOT NULL);
CREATE POLICY dubral_position_permission_write ON public.position_permissions FOR ALL TO authenticated USING (dubral_private.can_edit_grant(position_id,permission_id)) WITH CHECK (dubral_private.can_edit_grant(position_id,permission_id));
CREATE POLICY dubral_sector_read ON public.sectors FOR SELECT TO authenticated USING ((SELECT dubral_private.actor_id()) IS NOT NULL);
CREATE POLICY dubral_sector_write ON public.sectors FOR ALL TO authenticated USING ((SELECT dubral_private.has_perm('manage_sectors'))) WITH CHECK ((SELECT dubral_private.has_perm('manage_sectors')));

CREATE POLICY dubral_survey_read ON public.surveys FOR SELECT TO authenticated USING (
 dubral_private.manage_survey(created_by_id,is_template) OR (NOT is_template AND (
 dubral_private.results_for(created_by_id) OR dubral_private.responded(id) OR
 (status='active' AND (start_date IS NULL OR start_date<=now()) AND (end_date IS NULL OR end_date>=now())
 AND dubral_private.recipient((SELECT dubral_private.actor_id()),target_type,target_sector_ids,target_position_ids,target_user_ids)))));
CREATE POLICY dubral_survey_insert ON public.surveys FOR INSERT TO authenticated WITH CHECK (
 created_by_id=(SELECT dubral_private.actor_id()) AND dubral_private.manage_survey(created_by_id,is_template));
CREATE POLICY dubral_survey_update ON public.surveys FOR UPDATE TO authenticated USING (dubral_private.manage_survey(created_by_id,is_template)) WITH CHECK (dubral_private.manage_survey(created_by_id,is_template));
CREATE POLICY dubral_survey_delete ON public.surveys FOR DELETE TO authenticated USING (dubral_private.manage_survey(created_by_id,is_template));
CREATE POLICY dubral_digital_read ON public.survey_responses FOR SELECT TO authenticated USING (employee_id=(SELECT dubral_private.actor_id()) OR dubral_private.results(survey_id));
CREATE POLICY dubral_digital_insert ON public.survey_responses FOR INSERT TO authenticated WITH CHECK (dubral_private.respond(survey_id,employee_id));
CREATE POLICY dubral_digital_update ON public.survey_responses FOR UPDATE TO authenticated USING (dubral_private.respond(survey_id,employee_id)) WITH CHECK (dubral_private.respond(survey_id,employee_id));
CREATE POLICY dubral_digital_delete ON public.survey_responses FOR DELETE TO authenticated USING (dubral_private.results(survey_id));
CREATE POLICY dubral_manual_read ON public.manual_survey_responses FOR SELECT TO authenticated USING (dubral_private.results(survey_id));
CREATE POLICY dubral_manual_insert ON public.manual_survey_responses FOR INSERT TO authenticated WITH CHECK (dubral_private.manual_allowed(survey_id,linked_employee_id,true));
CREATE POLICY dubral_manual_update ON public.manual_survey_responses FOR UPDATE TO authenticated USING (dubral_private.manual_allowed(survey_id,linked_employee_id,false)) WITH CHECK (dubral_private.manual_allowed(survey_id,linked_employee_id,false));
CREATE POLICY dubral_manual_delete ON public.manual_survey_responses FOR DELETE TO authenticated USING (dubral_private.results(survey_id));
COMMIT;
