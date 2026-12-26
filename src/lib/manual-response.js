import { validateResponse } from './survey-response.js';
import { fetchEmployee } from './auth-flow.js';
import { getEmployeePermissions, hasPermission } from './permissions.js';
import { fetchRecipientEmployees, isSurveyRecipient, includesId } from './survey-targeting.js';

export const normalizeEmployeeNumber = value => String(value ?? '').trim();
const sameId = (a,b) => a != null && b != null && String(a) === String(b);
export function findEmployeeByNumber(employees, number) {
  const key = normalizeEmployeeNumber(number);
  if (!key) return null;
  const matches = employees.filter(e => normalizeEmployeeNumber(e.employee_number) === key);
  return matches.length === 1 ? matches[0] : null;
}
export function positionIds(employee) {
  return (employee?.employee_positions ?? []).map(p => p.position_id ?? p.position?.id).filter(x=>x!=null);
}
export function manualIdentity(employee, positionId) {
  if (!employee?.id || !normalizeEmployeeNumber(employee.employee_number) || !employee.full_name?.trim()) throw new Error('Selecione um funcionário registado com número e nome válidos.');
  const positions = positionIds(employee);
  if (positionId && !includesId(positions,positionId)) throw new Error('Selecione um cargo associado ao funcionário.');
  return { linked_employee_id:employee.id, employee_number:normalizeEmployeeNumber(employee.employee_number), employee_name:employee.full_name, sector_id:employee.sector_id ?? null, position_id:positionId ? positions.find(p=>sameId(p,positionId)) : null };
}
export function normalizeManualResponse(row, sectors, positions) {
  // Do not guess links after migration: a number can be reassigned later.
  const sector = sectors.find(s=>sameId(s.id,row.sector_id));
  const position = positions.find(p=>sameId(p.id,row.position_id));
  return {...row,is_manual:true,employee_id:row.linked_employee_id ?? null,employee:{id:row.linked_employee_id ?? null,employee_number:row.employee_number,full_name:row.employee_name,email:'',sector:sector??null,employee_positions:position?[{position}]:[]}};
}
export function missingRecipients(recipients,responses) {
  const responded = new Set(responses.filter(r=>r.employee_id!=null).map(r=>String(r.employee_id)));
  return recipients.filter(e=>!responded.has(String(e.id)));
}
export async function fetchSurveyResponseRows(client, table, surveyId, columns) {
  const rows=[];
  for(let offset=0;;offset+=200){
    const {data,error}=await client.from(table).select(columns).eq('survey_id',surveyId).order('id').range(offset,offset+199);
    if(error) throw error;
    if(!Array.isArray(data)) throw new Error('Não foi possível consultar os resultados.');
    rows.push(...data);
    if(data.length<200) return rows;
  }
}
export async function fetchOwnResponseStatuses(client) {
  const statuses=[];
  for(let offset=0;;offset+=200){
    const {data,error} = await client.rpc('dubral_my_response_statuses').order('survey_id').range(offset,offset+199);
    if(error) throw error;
    if(!Array.isArray(data)) throw new Error('Não foi possível consultar as respostas.');
    statuses.push(...data);
    if(data.length<200) return statuses;
  }
}
export async function saveManualResponse(client,{surveyId,responseId,employeeNumber,linkedEmployeeId,positionId,answers,authUserId}) {
  const {data:auth,error:authError}=await client.auth.getUser();
  if(authError || !auth?.user?.id || auth.user.id!==authUserId) throw new Error('A sessão mudou ou terminou.');
  const actor=await fetchEmployee(client,auth.user.id);
  if(!actor || !hasPermission(getEmployeePermissions(actor),'view_responses')) throw new Error('Não tem autorização para registar respostas manuais.');
  const {data:survey,error:surveyError}=await client.from('surveys').select('*').eq('id',surveyId).maybeSingle();
  if(surveyError) throw surveyError;
  if(!survey || survey.is_template || !['active','closed','archived'].includes(survey.status)) throw new Error('O questionário não está disponível para registo manual.');
  if(survey.start_date && !(Date.parse(survey.start_date)<=Date.now())) throw new Error('O questionário ainda não começou.');
  const employees=await fetchRecipientEmployees(client);
  const employee=findEmployeeByNumber(employees,employeeNumber);
  if(!employee || (linkedEmployeeId!=null && !sameId(employee.id,linkedEmployeeId))) throw new Error('Número de funcionário inexistente ou ambíguo.');
  let existing=null;
  if(responseId){
    const {data,error}=await client.from('manual_survey_responses').select('*').eq('id',responseId).eq('survey_id',surveyId).maybeSingle();
    if(error) throw error;
    if(!data) throw new Error('A resposta manual já não existe.');
    existing=data;
    if(existing.linked_employee_id!=null && !sameId(existing.linked_employee_id,employee.id)) throw new Error('Não é possível transferir uma resposta para outro funcionário.');
  }
  if(!existing && !isSurveyRecipient(employee,survey)) throw new Error('O funcionário não é destinatário deste questionário.');
  const identity=existing?.linked_employee_id != null ? {} : manualIdentity(employee,positionId);
  const validation=validateResponse(survey.questions,answers);
  if(!validation.valid) throw new Error(validation.message);
  const payload={...identity,answers:validation.answers};
  const query=responseId?client.from('manual_survey_responses').update(payload).eq('id',responseId).eq('survey_id',surveyId):client.from('manual_survey_responses').insert({...payload,survey_id:surveyId});
  const {data,error}=await query.select('id').maybeSingle();
  if(error?.code==='23505') throw new Error('Já existe uma resposta manual ou digital deste funcionário para o questionário.');
  if(error) throw error;
  if(!data?.id || (responseId && !sameId(data.id,responseId))) throw new Error('Não foi possível confirmar a gravação da resposta.');
  return data;
}
