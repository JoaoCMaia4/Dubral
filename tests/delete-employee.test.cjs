// Local edge-function simulations: no real Supabase calls or employee data.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const source = fs.readFileSync(require('node:path').join(__dirname, '../supabase/functions/delete-employee/index.ts'), 'utf8');
const compiled = ts.transpileModule(source.replace(/^import .*;\s*$/gm, ''), {reportDiagnostics: true, compilerOptions:{target:ts.ScriptTarget.ES2022}});
assert.equal(compiled.diagnostics.length, 0);
let count = 0;
async function test(name, options, expected, rpcExpected = 0) {
  let handler, rpcCalls = 0;
  const client = {auth:{getUser:async token => token === 'valid' ? {data:{user:{id:'verified-caller'}}} : {error:true}},
    rpc:async (name,args)=>{rpcCalls++;assert.equal(name,'dubral_delete_employee'); assert.equal(args.p_caller_auth_id,'verified-caller');assert.equal(args.p_employee_id,String(options.body?.employee_id ?? 'target').trim());if(options.throwRpc) throw Error('internal secret');return options.rpc || {data:{status:'deleted',employee_deleted:true,auth_deleted:true}};}};
  vm.runInNewContext(compiled.outputText,{serve:fn=>handler=fn,createClient:()=>client,Deno:{env:{get:k=>options.noEnv?undefined:'mock'}},Response,console});
  const method=options.method||'POST';const headers={};if(options.token)headers.Authorization=options.token;
  const req=new Request('https://example.test',{method,headers,...(method==='POST'?{body:options.raw??JSON.stringify({employee_id:'target',p_caller_auth_id:'forged',...options.body})}:{})});
  const res=await handler(req);assert.equal(res.status,expected,name);assert.equal(rpcCalls,rpcExpected,name);
  if(method!=='OPTIONS') {const data=await res.json(); if(expected===200){assert.equal(data.success,true);assert.equal(data.employee_deleted,true);assert.equal(data.auth_deleted,options.rpc?.data?.auth_deleted ?? true);}else{assert.equal(typeof data.error,'string');assert.doesNotMatch(data.error,/internal secret/);}}
  count++;console.log('PASS',name);
}
(async()=>{const valid={token:'Bearer valid'};
await test('CORS',{method:'OPTIONS'},200);await test('GET',{method:'GET'},405);await test('sem sessão',{},401);await test('header inválido',{token:'valid'},401);await test('token inválido',{token:'Bearer wrong'},401);await test('configuração em falta',{...valid,noEnv:true},500);await test('JSON inválido',{...valid,raw:'{'},400);await test('ID vazio',{...valid,body:{employee_id:' '}},400);await test('ID objeto',{...valid,body:{employee_id:{}}},400);await test('ID negativo',{...valid,body:{employee_id:-1}},400);await test('ID demasiado longo',{...valid,body:{employee_id:'x'.repeat(129)}},400);
for(const [status,http] of [['forbidden',403],['not_found',404],['self_delete',409],['shared_account',409],['has_history',409]]) await test(status,{...valid,rpc:{data:{status}}},http,1);
await test('eliminação com conta',valid,200,1);await test('eliminação sem conta',{...valid,rpc:{data:{status:'deleted',employee_deleted:true,auth_deleted:false}}},200,1);await test('ID numérico',{...valid,body:{employee_id:123}},200,1);await test('restrição FK',{...valid,rpc:{error:{code:'23503',message:'internal secret'}}},409,1);await test('bloqueio concorrente',{...valid,rpc:{error:{code:'55P03'}}},409,1);await test('falha RPC',{...valid,rpc:{error:{message:'internal secret'}}},500,1);await test('falha de rede',{...valid,throwRpc:true},500,1);await test('resposta inesperada',{...valid,rpc:{data:{status:'deleted'}}},500,1);console.log(`${count}/${count} testes aprovados`);
})().catch(err=>{console.error(err);process.exitCode=1});
