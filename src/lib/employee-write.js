// A successful HTTP request is not sufficient to assert that an invitation was sent.
export function invitationAccepted(result) {
  return !result?.error && result?.data?.success === true && result?.data?.email_sent === true;
}

export function canEditEmployeeRecord(actor, target) {
  return !!actor?.id && !!target?.id && (actor.role === 'admin' || target.role !== 'admin');
}

export function canChangeEmployeeRole(actor, target = null) {
  return actor?.role === 'admin' && !!actor?.id && (!target || (String(actor.id) !== String(target.id) && (!actor.auth_user_id || actor.auth_user_id !== target.auth_user_id)));
}

// Creation consists of separate API calls. Report partial completion instead of
// asking the operator to create a duplicate record. Do not silently roll back data.
export async function finishEmployeeCreation(client, employee, positionIds, email) {
  if (positionIds?.length) {
    try {
      const { error } = await client.from('employee_positions').insert(positionIds.map(position_id => ({ employee_id: employee.id, position_id })));
      if (error) return 'positions_unconfirmed';
    } catch { return 'positions_unconfirmed'; }
  }
  try {
    const result = await client.functions.invoke('invite-employee', { body: { email, employee_id: employee.id } });
    return invitationAccepted(result) ? 'invite_accepted' : 'invite_unconfirmed';
  } catch { return 'invite_unconfirmed'; }
}
