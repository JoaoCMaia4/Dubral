export const MIN_PASSWORD_LENGTH = 8;
export const normalizeEmail = value => String(value ?? '').trim().toLowerCase();
export const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(value));
export function passwordError(password, confirmation) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) return `A palavra-passe deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`;
  if (password !== confirmation) return 'As palavras-passe não coincidem.';
  return null;
}

// Capture callback metadata before Supabase consumes/removes the URL fragment.
// This project uses the existing implicit recovery flow, not PKCE.
export function readRecoveryCallback(href) {
  const url = new URL(href);
  if (url.pathname !== '/reset-password') return { token: null, error: null };
  const hash = new URLSearchParams(url.hash.slice(1));
  const error = hash.get('error_code') || url.searchParams.get('error_code') || hash.get('error') || url.searchParams.get('error');
  if (error) return { token: null, error: error === 'otp_expired' ? 'otp_expired' : 'invalid_link' };
  return { token: hash.get('type') === 'recovery' && hash.get('refresh_token') ? hash.get('access_token') : null, error: null };
}

// A single early subscription avoids losing PASSWORD_RECOVERY before React mounts.
// An ordinary stored session or a URL parameter alone never authorizes this UI.
export function createAuthStore(auth, callback, { schedule = setTimeout, cancel = clearTimeout } = {}) {
  let expectedToken = callback.token;
  let timer;
  let state = { session: null, initialized: false, accountEpoch: 0, recovery: expectedToken ? 'pending' : 'none', recoveryError: callback.error };
  const listeners = new Set();
  const publish = next => { state = next; for (const listener of listeners) listener(); };
  const expire = () => {
    expectedToken = null;
    if (state.recovery === 'pending') publish({ ...state, recovery: 'none', recoveryError: 'invalid_link' });
  };
  const { data: { subscription } } = auth.onAuthStateChange((event, session) => {
    // Never call Supabase methods or await from inside the auth callback.
    let recovery = state.recovery;
    let recoveryError = state.recoveryError;
    if (event === 'PASSWORD_RECOVERY' && expectedToken && session?.user?.id && session.access_token === expectedToken) {
      recovery = 'verified'; recoveryError = null; expectedToken = null; cancel(timer);
    } else if (event === 'SIGNED_OUT' || (recovery === 'verified' && (!session?.user?.id || session.user.id !== state.session?.user?.id))) {
      recovery = 'none'; expectedToken = null; cancel(timer);
    } else if (recovery === 'verified' && event === 'SIGNED_IN' && session?.access_token !== state.session?.access_token) {
      // A new sign-in must not inherit a recovery grant from a different session.
      recovery = 'none';
    }
    const accountChanged = (state.session?.user?.id ?? null) !== (session?.user?.id ?? null) || (event === 'SIGNED_IN' && state.session?.access_token !== session?.access_token);
    publish({ session: session ?? null, initialized: true, accountEpoch: state.accountEpoch + Number(accountChanged), recovery, recoveryError });
    // Initialization may require a network request. Start the timeout only once
    // the SDK reports its initial session; the recovery event follows asynchronously.
    if (expectedToken && event === 'INITIAL_SESSION' && timer === undefined) timer = schedule(expire, 8000);
  });
  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    finishRecovery() { expectedToken = null; cancel(timer); publish({ ...state, recovery: 'none' }); },
    dispose() { expectedToken = null; cancel(timer); subscription.unsubscribe(); listeners.clear(); },
  };
}

// A late query must never commit a record for an account that has signed out or changed.
export function createRequestGate() {
  let generation = 0;
  return { next: () => ++generation, invalidate: () => { generation++; }, isCurrent: ticket => ticket === generation };
}

export async function fetchEmployee(client, userId) {
  const { data, error } = await client.from('employees').select(`*, sector:sectors(*), employee_positions(position:positions(*, position_permissions(permission:permissions(*))))`).eq('auth_user_id', userId).maybeSingle();
  if (error) throw error;
  return data?.auth_user_id === userId ? data : null;
}

export async function signOutAccount(auth) {
  const { error } = await auth.signOut();
  if (error) throw error;
}

// Do not change the employee contact until Auth confirms the new email.
export async function saveAccountEmail(client, employee, requestedEmail) {
  const email = normalizeEmail(requestedEmail);
  if (!validEmail(email)) throw new Error('invalid_email');
  const readUser = async () => {
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    if (!data?.user || data.user.id !== employee?.auth_user_id) throw new Error('account_mismatch');
    return data.user;
  };
  let user = await readUser();
  if (normalizeEmail(user.email) !== email) {
    const { error } = await client.auth.updateUser({ email });
    if (error) throw error;
    user = await readUser();
  }
  if (normalizeEmail(user.email) !== email) return 'pending';
  if (normalizeEmail(employee.email) !== email) {
    const { data, error } = await client.from('employees').update({ email }).eq('id', employee.id).eq('auth_user_id', user.id).select('id').maybeSingle();
    if (error || !data) return 'sync_failed';
  }
  return 'saved';
}
