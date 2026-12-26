const {test}=require('node:test');
const assert=require('node:assert/strict');
const {hasPermission,getEmployeePermissions}=require('../supabase/functions/_shared/permissions.js');
test('step 19: existing answer_surveys grant authorizes responding, not administration',()=>{
 const employee={role:'user',employee_positions:[{position:{position_permissions:[{permission:{key:'answer_surveys'}}]}}]};
 const permissions=getEmployeePermissions(employee);
 assert.equal(hasPermission(permissions,'respond_surveys'),true);
 assert.equal(hasPermission(permissions,'answer_surveys'),true);
 assert.equal(hasPermission(permissions,'manage_employees'),false);
 assert.equal(hasPermission(permissions,'total'),false);
});
