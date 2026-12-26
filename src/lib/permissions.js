// The same rules are used by React and the Supabase Edge Functions.
export {
  canonicalPermission,
  getEmployeePermissions,
  hasPermission,
  isSurveyOwner,
  canManageSurvey,
  canViewSurveyResults,
} from '../../supabase/functions/_shared/permissions.js';
