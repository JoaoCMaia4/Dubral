import { getSurveyRecipients, isSurveyOpen } from './survey-targeting.js';
import { quotaArgs, retryAfterLimit } from './email-quota.js';

export const REMINDER_WINDOW = 24 * 60 * 60 * 1000;
export const MAX_SENDS = 20;
const entities = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' };
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => entities[c]);
export function cronAuthorized(provided, expected) {
  if (typeof expected !== 'string' || expected.length < 32 || typeof provided !== 'string' || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i=0; i<expected.length; i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
export function emailKind(survey, now=Date.now()) {
  if (!survey?.email_automation_enabled || !isSurveyOpen(survey, now) || (survey.end_date && Date.parse(survey.end_date)<=now)) return null;
  if (!survey.notification_sent_at) return 'publication';
  const end = Date.parse(survey.end_date);
  return !survey.email_reminder_completed_at && Number.isFinite(end) && end>now && end-now<=REMINDER_WINDOW ? 'reminder' : null;
}
export function emailRecipients(employees,survey,kind,answered=new Set()) {
  const recipients = getSurveyRecipients(employees,survey).filter(e=>typeof e.email==='string' && e.email.trim() && (kind!=='reminder'||!answered.has(String(e.id))));
  return [...new Map(recipients.map(e=>[e.email.trim().toLowerCase(),e])).values()];
}
async function hash(value) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export const recipientKey = email => hash(email.trim().toLowerCase());
export async function deliveryKey(surveyId,kind,key) {
  return hash(JSON.stringify([String(surveyId),kind,key]));
}
export function emailMessage(survey,employee,kind,link) {
  const reminder=kind==='reminder';
  const title=String(survey.title??'').replace(/[\r\n]+/g,' ');
  const end=survey.end_date?new Date(survey.end_date):null;
  const deadline=end&&Number.isFinite(end.getTime())?end.toLocaleString('pt-PT',{timeZone:'Europe/Lisbon'}):'';
  return {from:'DUBRAL <noreply@dubral.dedyn.io>',to:employee.email.trim(),subject:`${reminder?'Lembrete':'Novo questionário'}: ${title}`,
    html:`<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto"><h2>${reminder?'Questionário por responder':'Novo questionário disponível'}</h2><p>Olá ${escapeHtml(employee.full_name)},</p><p>${reminder?'Ainda não registámos a sua resposta ao questionário:':'Foi publicado um novo questionário na plataforma DUBRAL:'}</p><h3>${escapeHtml(survey.title)}</h3>${survey.description?`<p>${escapeHtml(survey.description)}</p>`:''}${deadline?`<p>Prazo: ${escapeHtml(deadline)} (hora de Portugal continental).</p>`:''}<p><a href="${escapeHtml(link)}" style="background:#2563eb;color:white;padding:12px 18px;border-radius:8px;display:inline-block;text-decoration:none">Abrir plataforma</a></p><p>${escapeHtml(link)}</p><hr/><p>Email automático enviado pela plataforma DUBRAL.</p></div>`};
}
export function classifyDelivery(response) {
  if (response.ok) return 'sent';
  if (response.status===429) return 'retry';
  // 408, 409 and 5xx may be ambiguous. Do not retry automatically.
  return response.status>=400 && response.status<500 && ![408,409].includes(response.status)?'failed':'uncertain';
}
async function rpc(client,name,args) {
  const {data,error}=await client.rpc(name,args);
  if(error) throw Error(`Falha na operação ${name}.`);
  return data;
}
async function answeredIds(client,survey) {
  const answered=new Set();
  for(let offset=0;;offset+=200){
    const {data,error}=await client.from('dubral_response_identity').select('employee_key').eq('survey_key',String(survey.id)).order('employee_key').range(offset,offset+199);
    if(error||!Array.isArray(data)) throw Error('Não foi possível verificar respostas anteriores.');
    data.forEach(row=>answered.add(String(row.employee_key)));
    if(data.length<200)return answered;
  }
}
export async function processSurveyEmail({client,survey,employees,kind,link,apiKey,fetcher=fetch,deadline=Date.now()+40000,maxSends=MAX_SENDS,quota=null}) {
  const answered=kind==='reminder'?await answeredIds(client,survey):new Set();
  const recipients=emailRecipients(employees,survey,kind,answered);
  const result={success:true,sent:0,total:recipients.length,already_sent:0,pending:0,errors:[]};
  if (!quota) return {...result,pending:recipients.length,quota_unavailable:true};
  let attempts=0, completed=0, rateLimited=false;
  for(const employee of recipients){
    if(Date.now()>=deadline || rateLimited){result.pending++;continue;}
    const key=await recipientKey(employee.email);
    // Do not claim a row we cannot process in this run.
    if(attempts>=maxSends){result.pending++;continue;}
    const args={p_survey:String(survey.id),p_kind:kind,p_recipient:key};
    const claim=await rpc(client,'dubral_claim_survey_email_quota',{...args,p_employee:String(employee.id),...quotaArgs(quota)});
    if(claim==='quota_wait'){result.pending++;rateLimited=true;continue;}
    if(claim==='sent'){result.already_sent++;completed++;continue;}
    if(claim==='answered'){completed++;continue;}
    if(claim==='ineligible'||claim==='retry'||claim==='sending'){result.pending++;continue;}
    if(claim!=='claimed'){result.errors.push('Envio anterior requer revisão.');continue;}
    attempts++;
    let state='uncertain', nextAttempt=null;
    try{
      const response=await fetcher('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json','Idempotency-Key':`dubral-${await deliveryKey(survey.id,kind,key)}`},body:JSON.stringify(emailMessage(survey,employee,kind,link)),signal:AbortSignal.timeout(8000)});
      state=classifyDelivery(response);
      if(state==='retry') nextAttempt=await retryAfterLimit(response,quota);
    }catch{ /* Ambiguous: never automatically resend. */ }
    const recorded=nextAttempt?await rpc(client,'dubral_defer_survey_email',{...args,p_next_attempt_at:nextAttempt}):await rpc(client,'dubral_finish_survey_email',{...args,p_state:state});
    if(recorded!==true)throw Error('Não foi possível confirmar o estado do envio.');
    if(state==='sent'){result.sent++;completed++;}
    else if(state==='retry'){result.pending++;rateLimited=true;}
    else result.errors.push('Falha no envio de uma notificação; rever no servidor.');
  }
  if(completed===recipients.length && (recipients.length>0 || kind==='reminder')){
    const field=kind==='publication'?'notification_sent_at':'email_reminder_completed_at';
    const {error}=await client.from('surveys').update({[field]:new Date().toISOString()}).eq('id',survey.id).is(field,null);
    if(error)throw Error('Não foi possível registar a conclusão dos envios.');
  }
  result.success=result.errors.length===0;
  return result;
}
