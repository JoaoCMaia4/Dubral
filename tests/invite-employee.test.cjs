// Testes locais com simulações: não acedem ao Supabase nem enviam emails.
// Executar com: node tests/invite-employee.test.cjs (requer TypeScript).
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const sharedPermissions = require('../supabase/functions/_shared/permissions.js');
const source = fs.readFileSync(require('node:path').join(__dirname, '../supabase/functions/invite-employee/index.ts'), 'utf8');
const compiled = ts.transpileModule(source.replace(/^import .*;\s*$/gm, ''), {reportDiagnostics: true, compilerOptions:{target:ts.ScriptTarget.ES2022}});
assert.equal(compiled.diagnostics.length, 0);
const permission = key => ({position:{position_permissions:[{permission:{key}}]}});
async function test(name, options, expected, callsExpected=0) {
  let handler, creates=0, sends=0, redirects=[], deletes=0;
  const target = {id:'target', email:'employee@example.test', full_name:'<Teste>', role:'user', auth_user_id:null, ...options.target};
  const client={auth:{getUser:async token=>token==='valid'?{data:{user:{id:'auth'}}}:{error:true},admin:{createUser:async()=>{creates++;return {data:{user:{id:'new'}}}},deleteUser:async()=>{deletes++;return {}},generateLink:async args=>{redirects.push(args.options.redirectTo);return {data:{properties:{action_link:'https://example.test/?a=1&b=2'}}}}}},from(){let field, updating=false; return {select(){return this},eq(k){if(!field)field=k;return this},is(){return this},update(){updating=true;return this},async maybeSingle(){if(updating)return options.updateError?{error:true}:{data:options.noLink?null:{id:'target'}};if(field==='auth_user_id')return {data:options.caller};return {data:options.missingTarget?null:target}}}}};
  vm.runInNewContext(compiled.outputText,{...sharedPermissions,serve:fn=>handler=fn,createClient:()=>client,Deno:{env:{get:k=>k==='APP_URL'?(Object.hasOwn(options,'appUrl')?options.appUrl:'https://staging.example.test'):'mock'}},Response,URL,crypto:require('node:crypto').webcrypto,console,fetch:async(url,request)=>{sends++;assert.match(JSON.parse(request.body).html,/&lt;Teste&gt;/);return {ok:true,json:async()=>({})}}});
  const headers={};if(options.token)headers.Authorization=`Bearer ${options.token}`;
  const res=await handler(new Request('https://example.test',{method:options.method||'POST',headers,...(!options.method||options.method==='POST'?{body:JSON.stringify({email:'employee@example.test',employee_id:'target',redirect_to:'https://evil.example/reset',...options.body})}:{})}));
  assert.equal(res.status,expected,name);assert.equal(creates,callsExpected,name);
  assert.equal(sends,expected===200&&callsExpected?1:0,name);
  if(sends)assert.deepEqual(redirects,['https://staging.example.test/reset-password']);
  assert.equal(deletes, options.noLink?1:0);
  console.log('PASS',name);
}
(async()=>{const admin={role:'admin'},manager={role:'user',employee_positions:[permission('manage_employees')]};
await test('sem token',{},401);await test('token inválido',{token:'bad'},401);await test('sem funcionário',{token:'valid'},403);await test('sem permissões',{token:'valid',caller:{role:'user'}},403);await test('email diferente',{token:'valid',caller:admin,body:{email:'other@example.test'}},400);await test('funcionário inexistente',{token:'valid',caller:admin,missingTarget:true},404);await test('conta existente',{token:'valid',caller:admin,target:{auth_user_id:'existing'}},409);await test('gestor não convida administrador',{token:'valid',caller:manager,target:{role:'admin'}},403);await test('administrador autorizado',{token:'valid',caller:admin},200,1);await test('gestor autorizado',{token:'valid',caller:manager},200,1);await test('falha de associação confirmada',{token:'valid',caller:admin,noLink:true},409,1);await test('erro de associação incerto',{token:'valid',caller:admin,updateError:true},500,1);await test('APP_URL ausente',{token:'valid',caller:admin,appUrl:undefined},500);await test('APP_URL inseguro',{token:'valid',caller:admin,appUrl:'http://example.test'},500);await test('método GET',{method:'GET'},405);})().catch(err=>{console.error(err);process.exitCode=1});
