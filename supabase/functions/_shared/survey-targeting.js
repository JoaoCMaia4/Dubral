// Shared recipient selection for React and Edge Functions. Membership is read
// from the current Supabase employee relation, not from legacy position_ids.
export function isValidId(id) {
  return (typeof id === 'string' && id.trim().length > 0) ||
    (typeof id === 'number' && Number.isSafeInteger(id) && id > 0);
}

export function includesId(ids, id) {
  return isValidId(id) && Array.isArray(ids) &&
    ids.some(value => isValidId(value) && String(value) === String(id));
}

const fields = Object.freeze({ sector: 'target_sector_ids', position: 'target_position_ids', specific: 'target_user_ids' });

export function isSurveyRecipient(employee, survey) {
  if (!isValidId(employee?.id) || !survey || survey.is_template) return false;
  switch (survey.target_type) {
    case 'all': return true;
    case 'sector': return includesId(survey.target_sector_ids, employee.sector_id);
    case 'position': return Array.isArray(employee.employee_positions) && employee.employee_positions.some(link =>
      includesId(survey.target_position_ids, link?.position_id ?? link?.position?.id));
    case 'specific': return includesId(survey.target_user_ids, employee.id);
    default: return false;
  }
}

export function getSurveyRecipients(employees, survey) {
  const seen = new Set();
  return (Array.isArray(employees) ? employees : []).filter(employee => {
    if (!isSurveyRecipient(employee, survey)) return false;
    const id = String(employee.id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function isSurveyOpen(survey, now = Date.now()) {
  if (!survey || survey.is_template || survey.status !== 'active') return false;
  const start = survey.start_date ? Date.parse(survey.start_date) : -Infinity;
  const end = survey.end_date ? Date.parse(survey.end_date) : Infinity;
  return start <= now && now <= end;
}

// Keep only the selected audience fields; do not broaden malformed targets to all.
export function normalizeSurveyTarget(survey) {
  const type = survey?.target_type;
  if (type !== 'all' && !Object.hasOwn(fields, type)) throw new Error('Selecione um tipo de destinatário válido.');
  const result = { target_type: type, target_sector_ids: [], target_position_ids: [], target_user_ids: [] };
  if (type === 'all') return result;
  const field = fields[type];
  const ids = survey[field];
  if (!Array.isArray(ids) || ids.some(id => !isValidId(id))) throw new Error('A seleção de destinatários é inválida.');
  result[field] = [...new Map(ids.map(id => [String(id), id])).values()];
  return result;
}

export function validateSurveyTarget(survey, status) {
  const target = normalizeSurveyTarget(survey);
  if (status === 'active' && target.target_type !== 'all' && target[fields[target.target_type]].length === 0) {
    throw new Error('Selecione pelo menos um destinatário antes de publicar o questionário.');
  }
  return target;
}

export function toggleTargetId(ids, id) {
  if (!isValidId(id)) return Array.isArray(ids) ? ids : [];
  const current = Array.isArray(ids) ? ids : [];
  return includesId(current, id) ? current.filter(value => !includesId([id], value)) : [...current, id];
}

// The result list and notification service use the same fields and pagination.
export async function fetchRecipientEmployees(client) {
  const pageSize = 200;
  const employees = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client.from('employees')
      .select('id, full_name, email, employee_number, sector_id, employee_positions(position_id)')
      .order('id', { ascending: true }).range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Não foi possível consultar os destinatários.');
    employees.push(...data);
    if (data.length < pageSize) return employees;
  }
}
