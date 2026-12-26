import { scaleValues, QUESTION_TYPES } from './survey-builder.js';
import { canAnswerSurvey } from './route-access.js';
import { getEmployeePermissions } from './permissions.js';
import { fetchEmployee } from './auth-flow.js';
import { isValidId } from './survey-targeting.js';

const types = new Set(QUESTION_TYPES.map(q => q.value));
const blank = (q,v) => v == null || (typeof v === 'string' && !v.trim()) || (q.type === 'checkbox' && Array.isArray(v) && !v.length);
const sameId = (a,b) => isValidId(a) && isValidId(b) && String(a) === String(b);
function validDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v.startsWith('0000-')) return false;
  const date = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === v;
}
function normalizeValue(q, v) {
  switch(q.type) {
    case 'short_text': case 'long_text': return typeof v === 'string' ? v.trim() : undefined;
    case 'multiple_choice': case 'dropdown': return typeof v === 'string' && Array.isArray(q.options) && q.options.includes(v) ? v : undefined;
    case 'checkbox': return Array.isArray(v) && Array.isArray(q.options) && v.every(x => typeof x === 'string' && q.options.includes(x)) && new Set(v).size === v.length ? [...v] : undefined;
    case 'scale': return (typeof v === 'number' || typeof v === 'string') && scaleValues(q).some(n => String(n) === String(v)) ? String(v) : undefined;
    case 'yes_no': return ['Sim','Não'].includes(v) ? v : undefined;
    case 'date': return validDate(v) ? v : undefined;
    case 'time': return typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : undefined;
    default: return undefined;
  }
}
export function validateResponse(questions, answers) {
  if (!Array.isArray(questions) || !questions.length || !answers || typeof answers !== 'object' || Array.isArray(answers)) return { valid:false, errors:{}, message:'O formulário é inválido. Contacte o gestor do questionário.' };
  const errors = Object.create(null), entries = [], seen = new Set();
  for (const q of questions) {
    if (!isValidId(q?.id) || seen.has(String(q.id)) || !types.has(q.type)) return { valid:false, errors:{}, message:'O formulário contém perguntas inválidas. Contacte o gestor do questionário.' };
    const key = String(q.id); seen.add(key);
    const v = Object.hasOwn(answers,key) ? answers[key] : undefined;
    if (blank(q,v)) {
      if (q.required) errors[key] = 'Esta pergunta é obrigatória.';
      continue;
    }
    const normalized = normalizeValue(q,v);
    if (normalized === undefined) errors[key] = 'Introduza uma resposta válida para esta pergunta.';
    else entries.push([key,normalized]);
  }
  if (Object.keys(answers).some(key => !seen.has(key))) return { valid:false, errors, message:'As perguntas foram alteradas. Volte a abrir o questionário antes de responder.' };
  const valid = Object.keys(errors).length === 0;
  return { valid, errors, answers:Object.fromEntries(entries), message:valid ? '' : 'Verifique as respostas assinaladas.' };
}

// Re-read identity, permissions, survey and existing response before every write.
// Database RLS remains authoritative; a unique index protects concurrent inserts.
export async function saveDigitalResponse(client, { surveyId, employeeId, authUserId, answers, editing, expectedResponseId, now = Date.now }) {
  const { data: auth, error: authError } = await client.auth.getUser();
  if (authError || !auth?.user?.id || auth.user.id !== authUserId) throw new Error('A sessão mudou ou terminou. Volte a iniciar sessão.');
  const employee = await fetchEmployee(client, auth.user.id);
  if (!sameId(employee?.id,employeeId)) throw new Error('Funcionário não autorizado.');
  const { data: survey, error: surveyError } = await client.from('surveys').select('*').eq('id',surveyId).maybeSingle();
  if (surveyError) throw surveyError;
  if (!sameId(survey?.id,surveyId) || !canAnswerSurvey(getEmployeePermissions(employee),employee,survey,now())) throw new Error('Este questionário não está disponível para responder ou editar.');
  const validation = validateResponse(survey.questions,answers);
  if (!validation.valid) throw new Error(validation.message);
  const { data: existing, error: readError } = await client.from('survey_responses').select('id').eq('survey_id',surveyId).eq('employee_id',employeeId).maybeSingle();
  if (readError) throw readError;
  if (!canAnswerSurvey(getEmployeePermissions(employee),employee,survey,now())) throw new Error('O prazo para responder terminou.');
  if (editing) {
    if (!sameId(existing?.id,expectedResponseId)) throw new Error('A resposta anterior já não está disponível. Volte a abrir o questionário.');
    const { data,error } = await client.from('survey_responses').update({answers:validation.answers,updated_at:new Date(now()).toISOString()}).eq('id',expectedResponseId).eq('survey_id',surveyId).eq('employee_id',employeeId).select('id').maybeSingle();
    if (error) throw error;
    if (!sameId(data?.id,expectedResponseId)) throw new Error('Não foi possível atualizar a resposta.');
    return { updated:true };
  }
  if (existing) throw new Error('Já existe uma resposta para este questionário. Volte a abri-lo para a editar.');
  const { error } = await client.from('survey_responses').insert({survey_id:surveyId,employee_id:employeeId,answers:validation.answers});
  if (error?.code === '23505') throw new Error('Já existe uma resposta ou ocorreu um conflito de submissão. Volte a abrir o questionário.');
  if (error) throw error;
  // The SQL trigger updates the counter in the same transaction as the insert.
  return { updated:false };
}
