// Shared authorization vocabulary for the browser and authenticated Edge Functions.
// Only trust employee records read from the database, never request payloads.
const aliases = new Map([
  ['answer_surveys', 'respond_surveys'],
  ['view_all_results', 'view_responses'],
  ['view_own_results', 'view_own_responses'],
]);

export function canonicalPermission(key) {
  return aliases.get(key) ?? key;
}

export function getEmployeePermissions(employee) {
  if (!employee) return [];
  const keys = new Set();
  for (const link of employee.employee_positions ?? []) {
    for (const grant of link?.position?.position_permissions ?? []) {
      const key = grant?.permission?.key;
      if (typeof key === 'string' && key) keys.add(canonicalPermission(key));
    }
  }
  if (employee.role === 'admin') keys.add('total');
  return [...keys];
}

export function hasPermission(keys, permission) {
  if (!Array.isArray(keys) || typeof permission !== 'string' || !permission) return false;
  const normalized = keys.map(canonicalPermission);
  if (normalized.includes('total')) return true;
  // Legacy menu capability, not a stored grant. Never infer all-survey access.
  if (permission === 'create_surveys') {
    return normalized.includes('create_own_surveys') || normalized.includes('create_all_surveys');
  }
  return normalized.includes(canonicalPermission(permission));
}

export function isSurveyOwner(employee, survey) {
  return employee?.id != null && survey?.created_by_id != null &&
    String(employee.id) === String(survey.created_by_id);
}

export function canManageSurvey(keys, employee, survey) {
  return !!employee && !!survey && (hasPermission(keys, 'create_all_surveys') ||
    (hasPermission(keys, 'create_own_surveys') && isSurveyOwner(employee, survey)));
}

export function canViewSurveyResults(keys, employee, survey) {
  return !!employee && !!survey && (hasPermission(keys, 'view_responses') ||
    (hasPermission(keys, 'view_own_responses') && isSurveyOwner(employee, survey)));
}
