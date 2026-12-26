import { canViewSurveyResults, getEmployeePermissions, hasPermission } from './permissions.js';
import { questionStatistics, participation } from './report-statistics.js';
import { fetchEmployee } from './auth-flow.js';

export const META_COLUMNS = [
  { key: 'employee_number', label: 'Nº Funcionário', defaultOn: true },
  { key: 'full_name', label: 'Nome Completo', defaultOn: true },
  { key: 'email', label: 'Email', defaultOn: false },
  { key: 'sector', label: 'Setor', defaultOn: false },
  { key: 'positions', label: 'Cargo(s)', defaultOn: false },
  { key: 'timestamp', label: 'Data/Hora Resposta', defaultOn: false },
  { key: 'source', label: 'Origem da resposta', defaultOn: false },
];
const choiceTypes = new Set(['multiple_choice','checkbox','dropdown','yes_no','scale']);
export const canExportSurvey = (permissions, employee, survey) => !!survey && !survey.is_template &&
  hasPermission(permissions,'export_data') && canViewSurveyResults(permissions,employee,survey);

export async function assertExportAccess(client, employee, survey) {
  const { data: auth, error: authError } = await client.auth.getUser();
  if (authError || !auth?.user?.id || auth.user.id !== employee?.auth_user_id) throw new Error('A sessão mudou ou terminou.');
  const actor = await fetchEmployee(client,auth.user.id);
  const { data: current, error } = await client.from('surveys').select('id,created_by_id,is_template').eq('id',survey.id).maybeSingle();
  if (error) throw error;
  if (!actor || String(actor.id)!==String(employee.id) || !canExportSurvey(getEmployeePermissions(actor),actor,current)) throw new Error('Não tem autorização para exportar estes resultados.');
  const {data: session, error: sessionError} = await client.auth.getSession();
  if (sessionError || session?.session?.user?.id !== auth.user.id) throw new Error('A sessão mudou ou terminou.');
}
export function exportColumns(survey) {
  return [...META_COLUMNS, ...(survey?.questions ?? []).map(q=>({key:`q_${q.id}`,label:q.title,defaultOn:true,questionId:q.id}))];
}
export const defaultExportSelection = survey => Object.fromEntries(exportColumns(survey).map(c=>[c.key,c.defaultOn]));
export function formatResponseTimestamp(response) {
  const date = new Date(response.updated_at || response.created_at || '');
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('pt-PT',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);
  const get = k => parts.find(p=>p.type===k)?.value;
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}
const text = v => v == null ? '' : String(v);
function responseCell(row,column) {
  const e=row.employee ?? {};
  switch(column.key) {
    case 'employee_number': return text(e.employee_number);
    case 'full_name': return e.full_name || 'Anónimo';
    case 'email': return text(e.email);
    case 'sector': return text(e.sector?.name);
    case 'positions': return (e.employee_positions ?? []).map(p=>p.position?.name).filter(Boolean).join('; ');
    case 'timestamp': return formatResponseTimestamp(row);
    case 'source': return row.is_manual ? (row.employee_id == null ? 'Manual · por associar' : 'Manual') : 'Digital';
    default: { const value=row.answers?.[column.questionId]; return Array.isArray(value)?value.join('; '):text(value); }
  }
}
export function buildExportData({survey,responses,recipients,selected}) {
  const columns=exportColumns(survey).filter(c=>selected[c.key]===true);
  if(!columns.length || !responses.length) throw new Error('Selecione pelo menos uma coluna e confirme que existem respostas.');
  const questions=(survey.questions ?? []).filter(q=>columns.some(c=>c.key===`q_${q.id}`));
  const totals=participation(recipients,responses);
  const statistics=[['Indicador','Valor'],['Total de registos',responses.length],['Respostas digitais',responses.filter(r=>!r.is_manual).length],['Respostas manuais',responses.filter(r=>r.is_manual).length],['Destinatários atuais',totals.eligible],['Destinatários que responderam',totals.answered],['Por responder',totals.pending],['Participação (%)',totals.rate===null?'—':Math.round(totals.rate*10)/10],[],['As respostas sem associação ou fora dos destinatários atuais contam apenas para o total de registos.'],[]];
  for(const q of questions) {
    const {answered,data}=questionStatistics(q,responses);
    statistics.push([q.title],['Respostas preenchidas',answered],['Total de registos',responses.length]);
    if(choiceTypes.has(q.type)) {
      statistics.push(['Opção','Nº Respostas','% dos respondentes']);
      for(const row of data) statistics.push([row.name,row.value,row.percent]);
    }
    statistics.push([]);
  }
  return { rows:[columns.map(c=>c.label),...responses.map(r=>columns.map(c=>responseCell(r,c)))], statistics };
}
// CSV quoting alone does not prevent spreadsheet formula interpretation.
// Prefix risky text, including formulas preceded by whitespace or control characters.
export function safeCsvCell(value) {
  let s=text(value);
  if (/^[\s\u0000-\u001f\u007f\ufeff]*[=+\-@＝＋－＠]/u.test(s) || /^[\t\r\n]/.test(s)) s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}
export function buildCsv(rows) {
  return '\ufeff'+rows.map(row=>row.map(safeCsvCell).join(';')).join('\r\n');
}
export function exportFileName(title, format) {
  if(!['xlsx','csv'].includes(format)) throw new Error('Formato inválido.');
  const safe=String(title ?? '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g,'-').trim().replace(/[. ]+$/,'').slice(0,120) || 'questionario';
  return `${safe} - Resultados.${format}`;
}
export function buildWorkbook(XLSX,data) {
  const workbook=XLSX.utils.book_new();
  for(const [name,rows] of [['Respostas',data.rows],['Estatísticas',data.statistics]]) {
    const sheet=XLSX.utils.aoa_to_sheet(rows);
    // Explicit strings remain text (not formulas); numbers in statistics stay numeric.
    const widths=[];
    for(const row of rows) row.forEach((value,i)=>{widths[i]=Math.max(widths[i]??12,Math.min(60,String(value??'').length+2));});
    sheet['!cols']=widths.map(w=>({wch:w}));
    if(name==='Respostas') sheet['!autofilter']={ref:sheet['!ref']};
    XLSX.utils.book_append_sheet(workbook,sheet,name);
  }
  return workbook;
}
export function downloadCsv(rows,fileName) {
  const url=URL.createObjectURL(new Blob([buildCsv(rows)],{type:'text/csv;charset=utf-8;'}));
  const link=document.createElement('a');
  try { link.href=url; link.download=fileName; document.body.appendChild(link); link.click(); }
  finally {link.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);}
}
