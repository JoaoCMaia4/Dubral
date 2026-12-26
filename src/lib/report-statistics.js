import { getSurveyRecipients, isValidId } from './survey-targeting.js';

// A response record is not necessarily a distinct eligible participant.
const idKey = id => isValidId(id) ? String(id) : null;
export const responseEmployeeId = row => idKey(row.is_manual ? row.linked_employee_id ?? row.employee_id : row.employee_id);
export function participation(recipients, responses) {
  const ids = new Set(recipients.map(e => idKey(e.id)).filter(Boolean));
  const answered = new Set(responses.map(responseEmployeeId).filter(id => ids.has(id)));
  return { eligible: ids.size, answered: answered.size, pending: ids.size - answered.size,
    rate: ids.size ? 100 * answered.size / ids.size : null };
}
export function reportableSurvey(survey, now = Date.now()) {
  return !survey.is_template && ['active','closed'].includes(survey.status) &&
    (!survey.start_date || Date.parse(survey.start_date) <= now);
}
export function calculateReports({surveys, responses, employees, sectors, positions, now = Date.now()}) {
  const surveysById = new Set(surveys.filter(s => !s.is_template).map(s => idKey(s.id)).filter(Boolean));
  const rows = responses.filter(r => surveysById.has(idKey(r.survey_id)));
  const bySurvey = new Map();
  for (const row of rows) {
    const key = idKey(row.survey_id);
    if (!bySurvey.has(key)) bySurvey.set(key, []);
    bySurvey.get(key).push(row);
  }
  const perSurvey = surveys.filter(s => reportableSurvey(s, now)).map(s => ({
    recipients: getSurveyRecipients(employees,s), responses: bySurvey.get(idKey(s.id)) ?? []
  }));
  const rates = perSurvey.map(s => participation(s.recipients,s.responses).rate).filter(r => r !== null);
  function groupStats(groups, belongs) {
    return groups.map(group => {
      let eligible = 0, answered = 0;
      for (const survey of perSurvey) {
        const stats = participation(survey.recipients.filter(e => belongs(e,group)),survey.responses);
        eligible += stats.eligible; answered += stats.answered;
      }
      return { name: group.name, elegiveis: eligible, respostas: answered, pendentes: eligible-answered,
        taxa: eligible ? Math.round(1000*answered/eligible)/10 : null };
    }).filter(g => g.elegiveis > 0);
  }
  return { totalResponses: rows.length, manualResponses: rows.filter(r => r.is_manual).length,
    unlinkedResponses: rows.filter(r => responseEmployeeId(r) === null).length,
    avgResponseRate: rates.length ? rates.reduce((a,b)=>a+b,0)/rates.length : null,
    sectorParticipation: groupStats(sectors,(e,g)=>idKey(g.id)!==null && idKey(e.sector_id)===idKey(g.id)),
    positionParticipation: groupStats(positions,(e,g)=>idKey(g.id)!==null && Array.isArray(e.employee_positions) && e.employee_positions.some(p=>idKey(p?.position_id??p?.position?.id)===idKey(g.id))) };
}
const monthFormatter = new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Lisbon',year:'numeric',month:'2-digit'});
function monthKey(date) {
  const parts = monthFormatter.formatToParts(date);
  return `${parts.find(p=>p.type==='year').value}-${parts.find(p=>p.type==='month').value}`;
}
export function monthlyHistory(surveys, now = Date.now()) {
  const [year,month] = monthKey(new Date(now)).split('-').map(Number);
  const months = new Map();
  for(let offset=5;offset>=0;offset--) {
    const date = new Date(Date.UTC(year,month-1-offset,15));
    months.set(monthKey(date),{name:new Intl.DateTimeFormat('pt-PT',{timeZone:'Europe/Lisbon',month:'short',year:'numeric'}).format(date),questionarios:0});
  }
  for(const survey of surveys) {
    if(survey.is_template || !survey.created_at || !Number.isFinite(Date.parse(survey.created_at)) || Date.parse(survey.created_at)>now) continue;
    const item=months.get(monthKey(new Date(survey.created_at)));
    if(item) item.questionarios++;
  }
  return [...months.values()];
}
export function questionStatistics(question, responses) {
  const counts = new Map();
  let answered = 0;
  for(const row of responses) {
    const raw = row.answers?.[question.id];
    const values = [...new Set((Array.isArray(raw)?raw:[raw]).filter(v=>['string','number','boolean'].includes(typeof v) && String(v).trim()!=='').map(String))];
    if(!values.length) continue;
    answered++;
    for(const value of values) counts.set(value,(counts.get(value)??0)+1);
  }
  const data = [...counts].map(([name,value])=>({name,value,percent:Math.round(1000*value/answered)/10}));
  if(question.type==='scale') data.sort((a,b)=>Number(a.name)-Number(b.name));
  return {answered,data};
}
export async function fetchReportRows(client, table, columns) {
  const rows=[];
  for(let offset=0;;offset+=200) {
    const {data,error}=await client.from(table).select(columns).order('id',{ascending:true}).range(offset,offset+199);
    if(error) throw error;
    if(!Array.isArray(data)) throw new Error('Não foi possível consultar os relatórios.');
    rows.push(...data);
    if(data.length<200) return rows;
  }
}
export async function fetchReportResponses(client) {
  const [digital,manual] = await Promise.all([
    fetchReportRows(client,'survey_responses','id,survey_id,employee_id'),
    fetchReportRows(client,'manual_survey_responses','id,survey_id,linked_employee_id')
  ]);
  return [...digital.map(r=>({...r,is_manual:false})),...manual.map(r=>({...r,is_manual:true}))];
}
