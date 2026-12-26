const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseQuota,fetchSurveyQuota,quotaArgs,quotaPreview,retryAfterLimit}=require('../supabase/functions/_shared/email-quota.js');
const {countNotificationRecipients,publicationEstimate}=require('../src/lib/email-publication.js');
const {processSurveyEmail}=require('../supabase/functions/_shared/survey-email.js');
const now=Date.parse('2026-12-26T12:00:00Z');
const daily='2026-12-27T00:00:00.000Z', monthly='2027-01-01T00:00:00.000Z';
const raw=(day=0,month=0)=>({emails:{daily:{used:day,limit:100,resets_at:daily},monthly:{used:month,limit:3000,resets_at:monthly}}});
const quota=parseQuota(raw(),now);
const preview=(d=80,m=2980)=>quotaPreview(quota,{daily_remaining:d,monthly_remaining:m});
const estimate=(q,count=96,extra={})=>publicationEstimate(q,count,{now,...extra});
test('provider snapshot includes daily and monthly usage and actual reset dates',()=>{
 const q=parseQuota(raw(20,1200),now);assert.deepEqual(quotaArgs(q),{p_daily_used:20,p_daily_limit:100,p_daily_reset:daily,p_monthly_used:1200,p_monthly_limit:3000,p_monthly_reset:monthly});
});
test('do not assume free capacity on missing, stale or malformed provider usage',()=>{
 for(const val of [null,{},raw(-1),{emails:{...raw().emails,daily:{used:0,limit:100,resets_at:'2020-01-01'}}}])assert.throws(()=>parseQuota(val,now));
});
test('quota query fails closed for restricted key or network failure',async()=>{
 assert.equal(await fetchSurveyQuota('mock',async()=>({ok:false,status:401})),null);
 assert.equal(await fetchSurveyQuota('mock',async()=>{throw Error('network')}),null);
});
test('paid plan still uses conservative DUBRAL caps',()=>{
 const v=raw();v.emails.daily.limit=null;v.emails.monthly.limit=50000;const q=parseQuota(v,now);assert.equal(q.daily.limit,100);assert.equal(q.monthly.limit,3000);
});
test('96 recipients: 80 this period, 16 next, suggested 30 minutes before reset',()=>{
 const result=estimate(preview());assert.equal(result.today,80);assert.equal(result.pending,16);assert.equal(result.next,Date.parse(daily));assert.equal(result.suggested,Date.parse('2026-12-26T23:30:00Z'));
});
test('20 already consumed: 60 available, 36 queued; smaller groups publish now',()=>{
 assert.equal(estimate(preview(60)).today,60);assert.equal(estimate(preview(60)).pending,36);assert.equal(estimate(preview(60),20).suggested,now);
});
test('monthly capacity exhausted waits for billing renewal, not tomorrow',()=>{
 const result=estimate(preview(80,0));assert.equal(result.today,0);assert.equal(result.pending,96);assert.equal(result.next,Date.parse(monthly));assert.equal(result.suggested,Date.parse(monthly)+300000);
});
test('both exhausted waits for later renewal',()=>assert.equal(estimate(preview(0,0)).next,Date.parse(monthly)));
test('early deadline warns; future publication avoids presenting today as guaranteed',()=>{
 assert.equal(estimate(preview(),96,{endDate:'2026-12-26T22:00:00Z'}).expiresBeforeNext,true);
 assert.equal(estimate(preview(),96,{startDate:'2026-12-28T12:00:00Z'}).future,true);
});
test('missing or stale capacity does not show false estimates',()=>{
 assert.equal(estimate(quotaPreview(null,null)),null);assert.equal(publicationEstimate(preview(),96,{now:Date.parse(daily)}),null);
});
test('preview counts unique nonblank emails in selected audience',()=>{
 const people=[{id:'a',email:'A@x.test',sector_id:'s'},{id:'b',email:' a@x.test ',sector_id:'s'},{id:'c',email:'',sector_id:'s'},{id:'d',email:'d@x.test',sector_id:'other'}];
 assert.equal(countNotificationRecipients(people,{target_type:'sector',target_sector_ids:['s']}),1);
});
test('429 daily/monthly quota uses provider reset; rate limit uses short retry',async()=>{
 for(const [name,expected] of [['daily_quota_exceeded',daily],['monthly_quota_exceeded',monthly],['rate_limit_exceeded','2026-12-26T12:05:00.000Z']])assert.equal(await retryAfterLimit({json:async()=>({name})},quota,now),expected);
});
// Model the persistent RPC ledger across repeated Cron runs. The real SQL must
// also be exercised in staging (the original ZIP lacks the base DB schema).
function mockDb(){
 const states=new Map(), updates=[], calls=[];let capacity=80;
 const key=a=>[a.p_survey,a.p_kind,a.p_recipient].join('|');
 return {states,updates,calls,renew(n=80){capacity=n},async rpc(name,args){calls.push([name,args]);const k=key(args);
  if(name==='dubral_claim_survey_email_quota'){
    if(states.has(k))return {data:states.get(k)};
    if(capacity<=0)return {data:'quota_wait'};
    capacity--;states.set(k,'sending');return {data:'claimed'};
  }
  if(name==='dubral_defer_survey_email'){states.delete(k);return {data:true};}
  states.set(k,args.p_state);return {data:true};
 },from(){return {update(v){updates.push(v);return this},eq(){return this},async is(){return {error:null}}}}};
}
const employees=Array.from({length:96},(_,i)=>({id:String(i+1),email:`person${i+1}@example.test`}));
const survey={id:'q',target_type:'all',status:'active',email_automation_enabled:true};
const run=(client,fetcher,extra={})=>processSurveyEmail({client,survey,employees,kind:'publication',link:'https://example.test',apiKey:'mock',quota,fetcher,...extra});
test('96-person notification resumes automatically over two quota periods without duplicate sends',async()=>{
 const db=mockDb(), sent=new Set();const fetcher=async(_,r)=>{const to=JSON.parse(r.body).to;assert.ok(!sent.has(to));sent.add(to);return {ok:true,status:200}};
 for(let i=0;i<5;i++)await run(db,fetcher);
 assert.equal(sent.size,80);assert.equal(db.updates.length,0);
 db.renew();const result=await run(db,fetcher);assert.equal(result.sent,16);assert.equal(sent.size,96);assert.equal(result.pending,0);assert.equal(db.updates.length,1);
});
test('no usage snapshot means no send and no claim',async()=>{
 const db=mockDb();const result=await run(db,async()=>assert.fail('unexpected send'),{quota:null});assert.equal(result.pending,96);assert.equal(db.calls.length,0);
});
test('explicit 429 persists retry timestamp instead of recording a failed attempt',async()=>{
 const q={daily:{...quota.daily,reset:new Date(Date.now()+86400000).toISOString()},monthly:{...quota.monthly,reset:new Date(Date.now()+86400000*5).toISOString()}};
 const db=mockDb();const result=await run(db,async()=>({ok:false,status:429,json:async()=>({name:'daily_quota_exceeded'})}),{quota:q});
 assert.equal(result.pending,96);assert.equal(result.errors.length,0);assert.equal(db.calls[1][0],'dubral_defer_survey_email');assert.equal(db.calls[1][1].p_next_attempt_at,q.daily.reset);
});
