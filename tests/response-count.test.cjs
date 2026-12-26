const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {invalidateResponseViews,deleteSurveyResponse}=require('../src/lib/response-cache.js');
const sql=readFileSync(require('node:path').join(__dirname,'../supabase/migrations/20261214211500_atomic_response_counts.sql'),'utf8');
function fixture(result={data:{id:'r'}}){
  const calls=[];
  const b={delete(){calls.push(['delete']);return b},eq(k,v){calls.push(['eq',k,v]);return b},select(s){calls.push(['select',s]);return b},async maybeSingle(){return result}};
  return {calls,client:{from(t){calls.push(['from',t]);return b}}};
}
test('invalidate all response-dependent views including reports and route checks',async()=>{
 const keys=[]; await invalidateResponseViews({invalidateQueries:async ({queryKey})=>keys.push(queryKey)},'s');
 assert.deepEqual(keys,[['surveys'],['survey','s'],['allSurveys'],['allResponses'],['surveyResponses','s'],['myResponses'],['myResponse','s'],['manualResponse','s'],['route-access']]);
});
test('delete digital response scoped to survey and confirm returned ID',async()=>{const f=fixture();assert.deepEqual(await deleteSurveyResponse(f.client,'s',{id:'r'}),{id:'r'});assert.deepEqual(f.calls,[['from','survey_responses'],['delete'],['eq','id','r'],['eq','survey_id','s'],['select','id']]);});
test('delete manual response from correct table',async()=>{const f=fixture();await deleteSurveyResponse(f.client,'s',{id:'r',is_manual:true});assert.deepEqual(f.calls[0],['from','manual_survey_responses']);});
test('zero rows or wrong ID does not report successful deletion',async()=>{for(const data of [null,{id:'different'}]){const f=fixture({data});await assert.rejects(deleteSurveyResponse(f.client,'s',{id:'r'}),/confirmar/);}});
test('database errors propagate without additional writes',async()=>{const f=fixture({error:new Error('failed')});await assert.rejects(deleteSurveyResponse(f.client,'s',{id:'r'}),/failed/);assert.equal(f.calls.filter(c=>c[0]==='delete').length,1);});
test('invalid deletion IDs rejected before query',async()=>{const f=fixture();await assert.rejects(deleteSurveyResponse(f.client,'s',{}),/inválida/);await assert.rejects(deleteSurveyResponse(f.client,null,{id:'r'}),/inválida/);assert.equal(f.calls.length,0);});
// Static checks only; see response-count.integration.sql for real PostgreSQL checks.
test('migration reconciles both sources, zero counts and locks writes before backfill',()=>{assert.match(sql,/LOCK TABLE public\.survey_responses, public\.manual_survey_responses, public\.surveys/);assert.match(sql,/FROM public\.survey_responses GROUP BY survey_id\s+UNION ALL\s+SELECT survey_id, count\(\*\) AS n FROM public\.manual_survey_responses/);assert.match(sql,/coalesce\(c.total,0\)/);});
test('migration uses atomic deltas, no delta on ordinary edits, triggers on both tables',()=>{assert.match(sql,/response_count=response_count\+1/);assert.match(sql,/response_count=response_count-1/);assert.match(sql,/OLD.survey_id IS NOT DISTINCT FROM NEW.survey_id THEN RETURN NEW/);for(const t of ['survey_responses','manual_survey_responses'])assert.ok(sql.includes('AFTER INSERT OR UPDATE OR DELETE ON public.'+t));});
test('migration protects counter and truncation and rejects orphan or legacy conflicts',()=>{assert.match(sql,/CHECK \(response_count >= 0\)/);assert.match(sql,/SECURITY INVOKER/);assert.match(sql,/pg_catalog\.pg_trigger_depth\(\) < 2/);assert.match(sql,/BEFORE TRUNCATE ON public\.survey_responses/);assert.match(sql,/BEFORE TRUNCATE ON public\.manual_survey_responses/);assert.match(sql,/Orphan responses found/);assert.match(sql,/Existing response_count trigger found/);});
