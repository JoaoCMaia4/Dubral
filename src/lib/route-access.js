import { hasPermission, canManageSurvey, canViewSurveyResults } from './permissions.js';
import { includesId, isSurveyRecipient, isSurveyOpen } from './survey-targeting.js';
export { isSurveyRecipient } from './survey-targeting.js';

// Route capabilities use the existing permission vocabulary, not URL parameters.
const pagePermissions = {
  employees: ['manage_employees'],
  sectors: ['manage_sectors'],
  positions: ['manage_positions'],
  templates: ['manage_templates'],
  createSurvey: ['create_surveys'],
  reports: ['view_responses'],
  settings: ['manage_system', 'view_audit_log'],
  editSurvey: ['create_surveys'],
  surveyResults: ['view_responses', 'view_own_responses'],
  manualResponse: ['view_responses'],
};

export function isRegisteredSession(authUser, employee) {
  return authUser?.id != null && employee?.id != null &&
    employee.auth_user_id === authUser.id;
}

export function canOpenPage(action, permissions) {
  if (['dashboard', 'profile', 'surveys', 'respondSurvey'].includes(action)) return true;
  return Object.hasOwn(pagePermissions, action) &&
    pagePermissions[action].some(key => hasPermission(permissions, key));
}

export function canAnswerSurvey(permissions, employee, survey, now = Date.now()) {
  return hasPermission(permissions, 'respond_surveys') &&
    isSurveyOpen(survey, now) && isSurveyRecipient(employee, survey);
}

export function surveyRouteAccess(action, permissions, employee, survey, ownResponse = null, now = Date.now()) {
  if (!employee || !survey || survey.is_template) return 'denied';
  switch (action) {
    case 'editSurvey': return canManageSurvey(permissions, employee, survey) ? 'allowed' : 'denied';
    case 'surveyResults': return canViewSurveyResults(permissions, employee, survey) ? 'allowed' : 'denied';
    case 'manualResponse': return hasPermission(permissions, 'view_responses') ? 'allowed' : 'denied';
    case 'respondSurvey':
      if (canAnswerSurvey(permissions, employee, survey, now)) return 'allowed';
      return ownResponse?.id != null && includesId([ownResponse.employee_id], employee.id) &&
        includesId([ownResponse.survey_id], survey.id) ? 'read-only' : 'denied';
    default: return 'denied';
  }
}

export function manualResponseBelongsToSurvey(response, surveyId) {
  return response?.id != null && includesId([response.survey_id], surveyId);
}

// Query only the minimum fields necessary for authorization; never load another employee's answers.
export async function resolveSurveyRoute(client, { action, permissions, employee, id, responseId }) {
  if (!employee?.id || !id || !canOpenPage(action, permissions)) return 'denied';
  const { data: survey, error } = await client.from('surveys')
    .select('id,created_by_id,is_template,status,start_date,end_date,target_type,target_sector_ids,target_position_ids,target_user_ids')
    .eq('id', id).maybeSingle();
  if (error) throw error;
  if (!survey || survey.is_template) return 'denied';
  let access = surveyRouteAccess(action, permissions, employee, survey);
  if (action === 'respondSurvey' && access === 'denied') {
    const { data: ownResponse, error: responseError } = await client.from('survey_responses')
      .select('id,employee_id,survey_id').eq('survey_id', id).eq('employee_id', employee.id).maybeSingle();
    if (responseError) throw responseError;
    access = surveyRouteAccess(action, permissions, employee, survey, ownResponse);
  }
  if (action === 'manualResponse' && access === 'allowed' && responseId) {
    const { data: response, error: responseError } = await client.from('manual_survey_responses')
      .select('id,survey_id').eq('id', responseId).eq('survey_id', id).maybeSingle();
    if (responseError) throw responseError;
    if (!manualResponseBelongsToSurvey(response, id)) return 'denied';
  }
  return access;
}
