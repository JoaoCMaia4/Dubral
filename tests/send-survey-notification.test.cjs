// Testes locais com Supabase e Resend simulados. Não enviam emails reais.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const sharedPermissions = require('../supabase/functions/_shared/permissions.js');
const sharedTargeting = require('../supabase/functions/_shared/survey-targeting.js');
const sharedEmail = require('../supabase/functions/_shared/survey-email.js');
const quotaModule = require('../supabase/functions/_shared/email-quota.js');
const mockQuota = {daily:{used:0,limit:100,reset:new Date(Date.now()+86400000).toISOString()},monthly:{used:0,limit:3000,reset:new Date(Date.now()+86400000*20).toISOString()}};
const source = fs.readFileSync(require('node:path').join(__dirname, '../supabase/functions/send-survey-notification/index.ts'), 'utf8');
const compiled = ts.transpileModule(source.replace(/^import .*;\s*$/gm, ''), {reportDiagnostics:true, compilerOptions:{target:ts.ScriptTarget.ES2022}});
assert.equal(compiled.diagnostics.length,0);
const permission = key => ({position:{position_permissions:[{permission:{key}}]}});
const manager = key => ({id:'owner',role:'user',employee_positions:[permission(key)]});
const admin = {id:'admin',role:'admin'};
const people = [
  {id:'a', email:'a@example.test', full_name:'<Nome>',sector_id:'s1',employee_positions:[{position_id:'p1'}]},
  {id:'b', email:'b@example.test', full_name:'B',sector_id:'s2',employee_positions:[{position_id:'p2'}]},
  {id:'c', email:' ',sector_id:'s1',employee_positions:[]},
];
async function test(name, o, status, expectedRecipients=[]) {
  let handler, surveyReads=0, employeeReads=0;
  const sends=[], messages=[];
  const survey={id:'survey',created_by_id:'owner',title:'<Título>',description:'<img src=x>',status:'active',target_type:'all',email_automation_enabled:true,...o.survey};
  const client={rpc:async(name,args)=>({data:name==='dubral_claim_survey_email_quota'?'claimed':name==='dubral_survey_quota_remaining'?{daily_remaining:80,monthly_remaining:2980}:true}),auth:{getUser:async token=>token==='valid'?{data:{user:{id:'auth'}}}:{error:true}},from(table){let field;return {select(){return this},update(){return this},async is(){return {error:null}},eq(k){field=k;return this},async maybeSingle(){if(table==='surveys'){surveyReads++;return o.surveyError?{error:true}:{data:o.missingSurvey?null:survey};}assert.equal(field,'auth_user_id');return o.permissionError?{error:true}:{data:o.caller};},order(){return this},async range(start,end){employeeReads++;return o.employeeError?{error:true}:{data:(o.people||people).slice(start,end+1)};}}}};
  const fakeFetch=async(url,request)=>{const data=JSON.parse(request.body);sends.push(data.to);messages.push({url,data});if(o.networkFailure&&sends.length===1)throw Error('network');return {ok:!o.resendFailure,status:o.resendFailure?400:200};};
  vm.runInNewContext(compiled.outputText,{...sharedPermissions,...sharedTargeting,...sharedEmail,...quotaModule,fetchSurveyQuota:async()=>o.quotaUnavailable?null:mockQuota,processSurveyEmail:args=>sharedEmail.processSurveyEmail({...args,fetcher:fakeFetch}),serve:fn=>handler=fn,createClient:()=>client,Deno:{env:{get:k=>k==='APP_URL'?(Object.hasOwn(o,'appUrl')?o.appUrl:'https://staging.example.test'):k==='DUBRAL_CRON_SECRET'?o.cronSecret:'mock'}},Response,URL});
  const method=o.method||'POST';const headers={};if(o.cronHeader!==undefined)headers['x-dubral-cron-secret']=o.cronHeader;if(o.token!==null)headers.Authorization=`Bearer ${o.token||'valid'}`;
  const body=o.rawBody??JSON.stringify({survey_id:'survey',app_url:'https://evil.example',...o.body});
  const res=await handler(new Request('https://example.test',{method,headers,...(method==='POST'?{body}:{})}));
  assert.equal(res.status,status,name);assert.deepEqual(sends,expectedRecipients,name);
  for(const {url,data} of messages){
    assert.equal(url,'https://api.resend.com/emails');
    assert.match(data.html,/&lt;Título&gt;/);
    assert.match(data.html,/&lt;img src=x&gt;/);
    assert.doesNotMatch(data.html,/evil\.example|<img src=x>/);
    assert.ok(data.html.includes(`href="${o.appUrl||'https://staging.example.test'}"`));
  }
  if(o.noSurveyRead)assert.equal(surveyReads,0,name);
  if(!expectedRecipients.length && !o.allowRead)assert.equal(employeeReads,0,name);
  if(method!=='OPTIONS'&&status===200){const result=await res.json();if(o.body?.action==='quota')assert.equal(result.available,!o.quotaUnavailable);if(o.quotaUnavailable&&!o.body?.action)assert.equal(result.pending,2);if(expectedRecipients.length&&!o.networkFailure&&!o.resendFailure){assert.equal(result.success,true);assert.equal(result.sent,expectedRecipients.length);}if(o.networkFailure)assert.equal(result.sent,1);if(o.resendFailure)assert.equal(result.sent,0);if(o.networkFailure||o.resendFailure)assert.equal(result.success,false);if(o.survey?.notification_sent_at)assert.equal(result.already_notified,true);}
  console.log('PASS',name);
}
(async()=>{
  await test('sem token',{token:null,noSurveyRead:true},401);
  await test('token inválido',{token:'bad',noSurveyRead:true},401);
  await test('sem funcionário',{noSurveyRead:true},403);
  await test('sem permissão',{caller:manager('respond_surveys'),noSurveyRead:true},403);
  await test('falha na consulta de permissões',{caller:admin,permissionError:true,noSurveyRead:true},500);
  await test('gestor de questionários próprios não notifica terceiros',{caller:manager('create_own_surveys'),survey:{created_by_id:'other'}},403);
  await test('administrador, URL externa ignorada e HTML protegido',{caller:admin},200,['a@example.test','b@example.test']);
  await test('permissão total',{caller:manager('total')},200,['a@example.test','b@example.test']);
  await test('gestor de todos os questionários',{caller:manager('create_all_surveys'),survey:{created_by_id:'other'}},200,['a@example.test','b@example.test']);
  await test('criador autorizado, filtro por setor',{caller:manager('create_own_surveys'),survey:{target_type:'sector',target_sector_ids:['s1']}},200,['a@example.test']);
  await test('filtro por cargo',{caller:admin,survey:{target_type:'position',target_position_ids:['p2']}},200,['b@example.test']);
  await test('filtro por funcionário',{caller:admin,survey:{target_type:'specific',target_user_ids:['a']}},200,['a@example.test']);
  await test('rascunho',{caller:admin,survey:{status:'draft'}},409);
  await test('modelo',{caller:admin,survey:{is_template:true}},409);
  await test('agendado',{caller:admin,survey:{start_date:'2099-01-01'}},409);
  await test('expirado',{caller:admin,survey:{end_date:'2000-01-01'}},409);
  await test('data inválida',{caller:admin,survey:{start_date:'invalid'}},409);
  await test('notificação já registada',{caller:admin,survey:{notification_sent_at:'2026-01-01'}},200);
  await test('questionário inexistente',{caller:admin,missingSurvey:true},404);
  await test('JSON inválido',{caller:admin,rawBody:'{',noSurveyRead:true},400);
  await test('ID inválido',{caller:admin,body:{survey_id:{}},noSurveyRead:true},400);
  await test('APP_URL ausente',{caller:admin,appUrl:undefined},500);
  await test('domínio de servidor inválido',{caller:admin,appUrl:'http://example.test'},500);
  await test('domínio de servidor personalizado',{caller:admin,appUrl:'https://app.example.test'},200,['a@example.test','b@example.test']);
  await test('emails duplicados',{caller:admin,people:[people[0],{...people[0],id:'d',email:' A@EXAMPLE.TEST '}]},200,['A@EXAMPLE.TEST']);
  await test('sem destinatários',{caller:admin,people:[],allowRead:true},200);
  await test('falha de comunicação parcial',{caller:admin,networkFailure:true},200,['a@example.test','b@example.test']);
  await test('falha Resend',{caller:admin,resendFailure:true},200,['a@example.test','b@example.test']);
  await test('preview de quota autorizado',{caller:admin,body:{action:'quota'},noSurveyRead:true},200);
  await test('preview sem quota disponível',{caller:admin,body:{action:'quota'},quotaUnavailable:true,noSurveyRead:true},200);
  await test('preview sem permissão',{caller:manager('respond_surveys'),body:{action:'quota'},noSurveyRead:true},403);
  await test('quota indisponível mantém notificações pendentes',{caller:admin,quotaUnavailable:true,allowRead:true},200);
  await test('histórico bloqueado',{caller:admin,survey:{email_automation_enabled:false}},409);
  await test('cron sem segredo válido',{cronHeader:'invalid',noSurveyRead:true},401);
  await test('método GET',{method:'GET',noSurveyRead:true},405);
  await test('preflight OPTIONS',{method:'OPTIONS',noSurveyRead:true},200);
})().catch(err=>{console.error(err);process.exitCode=1;});
