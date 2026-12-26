import { createContext, useContext, useEffect, useState, useMemo, useCallback, useRef, useSyncExternalStore } from 'react';
import { supabase, authStore } from '@/lib/supabaseClient';
import { getEmployeePermissions, hasPermission as checkPermission } from '@/lib/permissions';
import { createRequestGate, fetchEmployee, normalizeEmail, signOutAccount } from '@/lib/auth-flow';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const { session, initialized, accountEpoch, recovery, recoveryError } = useSyncExternalStore(authStore.subscribe, authStore.getSnapshot);
  const authUser = session?.user ?? null;
  const userId = authUser?.id ?? null;
  const gate = useRef(null);
  if (!gate.current) gate.current = createRequestGate();
  const [record, setRecord] = useState({ userId: null, accountEpoch: -1, employee: null, status: 'idle' });
  const canLoad = initialized && !!userId && recovery === 'none';
  const loadEmployee = useCallback(async () => {
    if (!userId || !canLoad) return;
    const ticket = gate.current.next();
    const stillCurrent = () => gate.current.isCurrent(ticket) && authStore.getSnapshot().session?.user?.id === userId && authStore.getSnapshot().recovery === 'none' && authStore.getSnapshot().accountEpoch === accountEpoch;
    setRecord({ userId, accountEpoch, employee: null, status: 'loading' });
    try {
      const employee = await fetchEmployee(supabase, userId);
      if (stillCurrent()) setRecord({ userId, accountEpoch, employee, status: 'ready' });
    } catch {
      if (stillCurrent()) setRecord({ userId, accountEpoch, employee: null, status: 'error' });
    }
  }, [userId, accountEpoch, canLoad]);

  useEffect(() => {
    if (canLoad) void loadEmployee();
    else { gate.current.invalidate(); setRecord({ userId: null, accountEpoch: -1, employee: null, status: 'idle' }); }
    return () => gate.current.invalidate();
  }, [canLoad, loadEmployee]);

  const employee = canLoad && record.userId === userId && record.accountEpoch === accountEpoch && record.status === 'ready' ? record.employee : null;
  const isLoadingAuth = !initialized || (canLoad && (record.userId !== userId || record.accountEpoch !== accountEpoch || ['idle', 'loading'].includes(record.status)));
  const permissions = useMemo(() => getEmployeePermissions(employee), [employee]);
  const hasPermission = useCallback(key => checkPermission(permissions, key), [permissions]);
  const login = async (email, password) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email: normalizeEmail(email), password });
    if (error) throw error;
    return data;
  };
  const logout = async () => { await signOutAccount(supabase.auth); };

  return (
    <AuthContext.Provider value={{
      session, authUser, accountEpoch, user: employee, employee, permissions,
      isAuthenticated: !!authUser, isLoadingAuth, isLoadingPublicSettings: false,
      authError: canLoad && record.userId === userId && record.accountEpoch === accountEpoch && record.status === 'error' ? { type: 'employee_load_failed' } : null,
      recovery, recoveryError, appPublicSettings: null, authChecked: !isLoadingAuth,
      login, logout, hasPermission, refreshUser: loadEmployee, checkUserAuth: loadEmployee, checkAppState: loadEmployee,
      navigateToLogin: () => { window.location.href = '/login'; },
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
