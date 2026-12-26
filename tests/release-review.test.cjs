const {test}=require('node:test');
const assert=require('node:assert/strict');
const {invitationAccepted,canEditEmployeeRecord,canChangeEmployeeRole,finishEmployeeCreation}=require('../src/lib/employee-write.js');
const admin={id:'a',role:'admin',auth_user_id:'auth-a'}, manager={id:'m',role:'user'}, employee={id:'e',role:'user'};
test('invite acceptance requires explicit success and email_sent',()=>{
  assert.equal(invitationAccepted({data:{success:true,email_sent:true}}),true);
  for(const result of [null,{}, {data:{success:true}},{data:{success:false,email_sent:true}},{error:true,data:{success:true,email_sent:true}}])assert.equal(invitationAccepted(result),false);
});
test('ordinary managers cannot edit administrators or grant administrator role in the UI',()=>{
  assert.equal(canEditEmployeeRecord(manager,admin),false);
  assert.equal(canEditEmployeeRecord(manager,employee),true);
  assert.equal(canChangeEmployeeRole(manager),false);
  assert.equal(canChangeEmployeeRole(manager,employee),false);
  assert.equal(canEditEmployeeRecord(null,employee),false);
});
test('administrator may manage roles except their own',()=>{
  assert.equal(canChangeEmployeeRole(admin),true);
  assert.equal(canChangeEmployeeRole(admin,employee),true);
  assert.equal(canChangeEmployeeRole(admin,admin),false);
  assert.equal(canChangeEmployeeRole(admin,{id:'different',auth_user_id:'auth-a'}),false);
});
function fake({positionsError,positionsThrows,invitation,inviteThrows}={}){
  const calls=[];
  return {calls,from(table){assert.equal(table,'employee_positions');return {async insert(rows){calls.push(rows);if(positionsThrows)throw Error('network');return {error:positionsError};}};},functions:{async invoke(name,options){calls.push({name,options});if(inviteThrows)throw Error('network');return invitation;}}};
}
test('successful creation assigns cargos and sends only identifiers and email',async()=>{
  const c=fake({invitation:{data:{success:true,email_sent:true}}});
  assert.equal(await finishEmployeeCreation(c,employee,['p'],'test@example.test'),'invite_accepted');
  assert.deepEqual(c.calls,[[{employee_id:'e',position_id:'p'}],{name:'invite-employee',options:{body:{email:'test@example.test',employee_id:'e'}}}]);
});
test('failed cargo assignment stops invitation without deleting the employee',async()=>{
  for(const opts of [{positionsError:true},{positionsThrows:true}]){const c=fake(opts);assert.equal(await finishEmployeeCreation(c,employee,['p'],'a@example.test'),'positions_unconfirmed');assert.equal(c.calls.length,1);}
});
test('failed or uncertain invitation is not reported as success',async()=>{
  for(const opts of [{invitation:{error:true}},{invitation:{data:{success:true}}},{inviteThrows:true}]){const c=fake(opts);assert.equal(await finishEmployeeCreation(c,employee,[],'a@example.test'),'invite_unconfirmed');assert.equal(c.calls.length,1);}
});
