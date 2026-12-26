-- Step 03. Apply in a test project first; never expose this RPC to browser roles.
-- All deletions below are performed in one PostgreSQL transaction.
BEGIN;
CREATE OR REPLACE FUNCTION public.dubral_delete_employee(
  p_employee_id text,
  p_caller_auth_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $$
DECLARE
  target public.employees%ROWTYPE;
  caller_id public.employees.id%TYPE;
  removed_auth boolean := false;
BEGIN
  -- Serialize employee changes and protect history checks against concurrent writes.
  LOCK TABLE public.employees IN SHARE ROW EXCLUSIVE MODE;
  SELECT id INTO caller_id FROM public.employees
    WHERE auth_user_id = p_caller_auth_id AND role = 'admin';
  IF caller_id IS NULL THEN
    RETURN jsonb_build_object('status', 'forbidden');
  END IF;
  SELECT * INTO target FROM public.employees WHERE id::text = p_employee_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  IF target.id = caller_id OR target.auth_user_id = p_caller_auth_id THEN
    RETURN jsonb_build_object('status', 'self_delete');
  END IF;
  IF target.auth_user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.employees WHERE auth_user_id = target.auth_user_id AND id <> target.id
  ) THEN
    RETURN jsonb_build_object('status', 'shared_account');
  END IF;

  LOCK TABLE public.survey_responses, public.manual_survey_responses, public.surveys IN SHARE MODE;
  IF EXISTS (SELECT 1 FROM public.survey_responses WHERE employee_id = target.id)
    OR EXISTS (SELECT 1 FROM public.surveys WHERE created_by_id = target.id)
    OR (target.employee_number IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.manual_survey_responses
      WHERE employee_number::text = target.employee_number::text
    ))
    OR EXISTS (
      SELECT 1 FROM public.surveys s
      WHERE jsonb_typeof(to_jsonb(s.target_user_ids)) = 'array'
        AND (to_jsonb(s.target_user_ids) @> jsonb_build_array(target.id::text)
          OR to_jsonb(s.target_user_ids) @> jsonb_build_array(target.id))
    ) THEN
    RETURN jsonb_build_object('status', 'has_history');
  END IF;

  DELETE FROM public.employee_positions WHERE employee_id = target.id;
  DELETE FROM public.employees WHERE id = target.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Employee deletion did not complete';
  END IF;
  IF target.auth_user_id IS NOT NULL THEN
    DELETE FROM auth.users WHERE id = target.auth_user_id;
    IF EXISTS (SELECT 1 FROM auth.users WHERE id = target.auth_user_id) THEN
      RAISE EXCEPTION 'Auth account deletion did not complete';
    END IF;
    -- An already absent Auth account is also a valid final state.
    removed_auth := true;
  END IF;
  RETURN jsonb_build_object('status', 'deleted', 'employee_deleted', true, 'auth_deleted', removed_auth);
  -- Any SQL exception (FK, storage ownership, etc.) rolls back all changes.
END;
$$;
REVOKE ALL ON FUNCTION public.dubral_delete_employee(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dubral_delete_employee(text, uuid) TO service_role;
COMMIT;
