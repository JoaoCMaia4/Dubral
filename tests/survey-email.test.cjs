const {test}=require('node:test');
const assert=require('node:assert/strict');
const {cronAuthorized,emailKind,emailRecipients,recipientKey,deliveryKey,emailMessage,classifyDelivery,processSurveyEmail,REMINDER_WINDOW}=require('../supabase/functions/_shared/survey-email.js');
const now=Date.parse('2026-12-14T12:00:00Z');
const base={id:'q',status:'active',email_automation_enabled:true,is_template:false,target_type:'all',title:'<Título>',description:'<img src=x>'};
const a={id:'a',email:'a@example.test',full_name:'<Nome>',sector_id:'s1'},b={id:'b',email:'b@example.test',sector_id:'s2'},c={id:'c',email:' A@EXAMPLE.TEST ',sector_id:'s1'};
const iso=n=>new Date(n).toISOString();
const opened={...base,notification_sent_at:iso(now-100000),end_date:iso(now+REMINDER_WINDOW)};
test('cron requires long matching secret',()=>{const s='a'.repeat(32);assert.equal(cronAuthorized(s,s),true);for(const v of [null,'','a'.repeat(31),'b'+s.slice(1)])assert.equal(cronAuthorized(v,s),false);assert.equal(cronAuthorized('short','short'),false)});
test('legacy publication not opted in is excluded',()=>assert.equal(emailKind({...base,email_automation_enabled:false},now),null));
test('publication is selected only when open',()=>{assert.equal(emailKind(base,now),'publication');for(const s of [{status:'draft'},{status:'archived'},{is_template:true},{start_date:iso(now+1)},{end_date:iso(now)},{end_date:'bad'}])assert.equal(emailKind({...base,...s},now),null)});
test('reminder begins at 24h and never after deadline',()=>{assert.equal(emailKind(opened,now),'reminder');assert.equal(emailKind({...opened,end_date:iso(now+REMINDER_WINDOW+1)},now),null);assert.equal(emailKind(opened,now+REMINDER_WINDOW),null)});
test('no reminder without deadline, or after completion',()=>{assert.equal(emailKind({...opened,end_date:null},now),null);assert.equal(emailKind({...opened,email_reminder_completed_at:iso(now)},now),null)});
test('publication takes priority over reminder',()=>assert.equal(emailKind({...opened,notification_sent_at:null},now),'publication'));
test('recipient targeting and case-insensitive email deduplication',()=>assert.deepEqual(emailRecipients([a,b,c],{...base,target_type:'sector',target_sector_ids:['s1']},'publication').map(x=>x.id),['c']));
test('reminder excludes digital and linked manual respondents',()=>assert.deepEqual(emailRecipients([a,b,c],base,'reminder',new Set(['a','c'])).map(x=>x.id),['b']));
test('publication includes already answered recipients per existing distribution rule',()=>assert.equal(emailRecipients([a,b],base,'publication',new Set(['a'])).length,2));
test('email hash stable across whitespace and case, no raw email in key',async()=>{const k=await recipientKey(a.email);assert.equal(k,await recipientKey(c.email));assert.match(k,/^[a-f0-9]{64}$/);assert.notEqual(k,await recipientKey(b.email))});
test('idempotency key distinguishes survey, case and kind',async()=>{const k=await recipientKey(a.email);const keys=await Promise.all([deliveryKey('q','publication',k),deliveryKey('Q','publication',k),deliveryKey('q','reminder',k)]);assert.equal(new Set(keys).size,3)});
test('email body escapes HTML and uses trusted URL, displays Lisbon deadline',()=>{const m=emailMessage({...opened,title:'<Título>\nTeste'},a,'reminder','https://app.example.test');assert.match(m.html,/&lt;Título&gt;/);assert.match(m.html,/&lt;Nome&gt;/);assert.match(m.html,/&lt;img src=x&gt;/);assert.match(m.html,/href="https:\/\/app.example.test"/);assert.match(m.html,/hora de Portugal continental/);assert.doesNotMatch(m.subject,/\n/);assert.match(m.subject,/Lembrete/)});
test('classify accepted, rate-limit, rejected and ambiguous responses',()=>{assert.equal(classifyDelivery({ok:true,status:200}),'sent');assert.equal(classifyDelivery({status:429}),'retry');assert.equal(classifyDelivery({status:400}),'failed');for(const status of [408,409,500,503])assert.equal(classifyDelivery({status}),'uncertain')});
function fakeDb({answered=[],claimOverride={},finishError=false,queryError=false}={}){
 const states=new Map(),updates=[],calls=[];
 const key=x=>[x.p_survey,x.p_kind,x.p_recipient].join('|');
 const client={states,updates,calls,async rpc(name,args){calls.push([name,args]);const k=key(args);if(name==='dubral_claim_survey_email_quota'){
   if(claimOverride[args.p_employee])return {data:claimOverride[args.p_employee]};
   if(states.has(k))return {data:states.get(k)};
   states.set(k,'sending');return {data:'claimed'};
 }if(finishError)return {error:true};states.set(k,name==='dubral_defer_survey_email'?'retry':args.p_state);return {data:true}},from(table){return {select(){return this},eq(){return this},order(){return this},async range(start,end){return queryError?{error:true}:{data:answered.slice(start,end+1).map(employee_key=>({employee_key}))}},update(values){updates.push(values);return this},async is(){return {error:null}}}}};return client;
}
function run(client,opts={}){const calls=[];const fetcher=opts.fetcher|| (async(url,request)=>{calls.push(request);return {ok:true,status:200}});return {calls,result:processSurveyEmail({client,survey:base,employees:[a,b],kind:'publication',link:'https://app.example.test',apiKey:'mock',fetcher,quota:{daily:{used:0,limit:100,reset:new Date(Date.now()+86400000).toISOString()},monthly:{used:0,limit:3000,reset:new Date(Date.now()+86400000*20).toISOString()}},...opts})};}
test('successful publication writes marker only after all accepted',async()=>{const db=fakeDb();const {result,calls}=run(db);const r=await result;assert.equal(r.sent,2);assert.equal(r.success,true);assert.equal(calls.length,2);assert.ok(calls.every(c=>/^dubral-[a-f0-9]{64}$/.test(c.headers['Idempotency-Key'])));assert.ok(db.updates[0].notification_sent_at)});
test('second invocation skips accepted recipients',async()=>{const db=fakeDb();await run(db).result;const second=run(db);const r=await second.result;assert.equal(second.calls.length,0);assert.equal(r.already_sent,2)});
test('overlapping invocations share a single claim per recipient in mock DB',async()=>{const db=fakeDb();let sends=0;const fetcher=async()=>{sends++;await new Promise(r=>setImmediate(r));return {ok:true,status:200}};await Promise.all([run(db,{fetcher}).result,run(db,{fetcher}).result]);assert.equal(sends,2)});
test('network failure is uncertain and not resent',async()=>{const db=fakeDb();await run(db,{employees:[a],fetcher:async()=>{throw Error('timeout')}}).result;const second=run(db,{employees:[a]});assert.equal((await second.result).success,false);assert.equal(second.calls.length,0);assert.equal(db.updates.length,0)});
test('rate limit pauses batch and leaves later recipients unclaimed',async()=>{const db=fakeDb();let sends=0;const r=await run(db,{fetcher:async()=>{sends++;return {status:429}}}).result;assert.equal(sends,1);assert.equal(r.pending,2);assert.equal(db.states.size,1);assert.equal(db.updates.length,0)});
test('failed provider request is not retried automatically',async()=>{const db=fakeDb();const r=await run(db,{fetcher:async()=>({status:400})}).result;assert.equal(r.errors.length,2);const second=run(db);assert.equal((await second.result).success,false);assert.equal(second.calls.length,0)});
test('bounded batch resumes without duplicate deliveries',async()=>{const db=fakeDb();const r=await run(db,{maxSends:1}).result;assert.equal(r.sent,1);assert.equal(r.pending,1);assert.equal(db.updates.length,0);const second=run(db,{maxSends:1});const r2=await second.result;assert.equal(r2.sent,1);assert.equal(r2.already_sent,1);assert.ok(db.updates[0].notification_sent_at)});
test('expired processing budget does not claim delivery',async()=>{const db=fakeDb();const r=await run(db,{deadline:0}).result;assert.equal(r.pending,2);assert.equal(db.calls.length,0)});
test('a response registered just before claim is skipped',async()=>{const db=fakeDb({claimOverride:{a:'answered'}});const {result,calls}=run(db,{kind:'reminder'});const r=await result;assert.equal(r.sent,1);assert.equal(calls.length,1);assert.equal(JSON.parse(calls[0].body).to,b.email);assert.ok(db.updates[0].email_reminder_completed_at)});
test('manual and digital respondent registry is consulted before reminder',async()=>{const db=fakeDb({answered:['a','b']});const {result,calls}=run(db,{kind:'reminder'});assert.equal((await result).total,0);assert.equal(calls.length,0);assert.ok(db.updates[0].email_reminder_completed_at)});
test('reminder read error fails closed',async()=>{const db=fakeDb({queryError:true});await assert.rejects(run(db,{kind:'reminder'}).result,/verificar respostas/);assert.equal(db.calls.length,0)});
test('uncertain confirmation leaves claim blocked instead of resending',async()=>{const db=fakeDb({finishError:true});await assert.rejects(run(db,{employees:[a]}).result,/Falha na operação/);assert.equal(db.states.values().next().value,'sending');assert.equal((await run(db,{employees:[a]}).result).pending,1)});
test('ineligible survey is not sent even if browser data was stale',async()=>{const db=fakeDb({claimOverride:{a:'ineligible',b:'ineligible'}});const {result,calls}=run(db);assert.equal((await result).pending,2);assert.equal(calls.length,0);assert.equal(db.updates.length,0)});
test('no email recipients does not mark publication complete',async()=>{const db=fakeDb();assert.equal((await run(db,{employees:[]}).result).total,0);assert.equal(db.updates.length,0)});
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const source=fs.readFileSync(require('node:path').join(__dirname,'../supabase/functions/send-survey-notification/index.ts'),'utf8');
const compiled=ts.transpileModule(source.replace(/^import .*;\s*$/gm,''),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const {fetchRecipientEmployees,isSurveyOpen}=require('../supabase/functions/_shared/survey-targeting.js');
const perms=require('../supabase/functions/_shared/permissions.js');
function cronHandler(){
 const processed=[],updates=[],queries=[];let handler,authReads=0;
 const surveys=[{...base,id:'publication'},{...base,id:'reminder',notification_sent_at:iso(Date.now()-1000),end_date:iso(Date.now()+3600000)},{...base,id:'future',start_date:iso(Date.now()+3600000)}];
 const client={auth:{getUser:async()=>{authReads++;return {error:true}}},from(table){return {select(){return this},eq(k,v){queries.push([k,v]);return this},or(){return this},order(){return this},async limit(){return {data:surveys}},async range(){return {data:[a,b]}},update(v){updates.push(v);return this}}}};
 const secret='x'.repeat(48);
 vm.runInNewContext(compiled,{...perms,fetchRecipientEmployees,isSurveyOpen,cronAuthorized,emailKind,fetchSurveyQuota:async()=>({}),processSurveyEmail:async o=>{processed.push([o.survey.id,o.kind]);return {sent:1,pending:0,errors:[]}},serve:fn=>handler=fn,createClient:()=>client,Deno:{env:{get:k=>k==='DUBRAL_CRON_SECRET'?secret:k==='APP_URL'?'https://app.example.test':'mock'}},Response,URL});
 return {handler,secret,processed,updates,queries,get authReads(){return authReads}};
}
test('valid Cron secret processes eligible publication and reminder without a user JWT',async()=>{const c=cronHandler();const r=await c.handler(new Request('https://example.test',{method:'POST',headers:{'x-dubral-cron-secret':c.secret}}));assert.equal(r.status,200);assert.deepEqual(c.processed,[['publication','publication'],['reminder','reminder']]);assert.equal(c.authReads,0);assert.equal(c.updates.length,3);assert.ok(c.queries.some(([k,v])=>k==='email_automation_enabled'&&v===true));const body=await r.json();assert.equal(body.sent,2);assert.equal(body.processed,3)});
test('invalid Cron secret cannot fall back to user or process any survey',async()=>{const c=cronHandler();const r=await c.handler(new Request('https://example.test',{method:'POST',headers:{'x-dubral-cron-secret':'bad','Authorization':'Bearer valid'}}));assert.equal(r.status,401);assert.equal(c.authReads,0);assert.equal(c.processed.length,0);assert.equal(c.queries.length,0)});
