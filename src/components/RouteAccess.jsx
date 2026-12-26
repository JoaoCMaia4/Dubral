import { cloneElement } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ShieldAlert, Loader2 } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { supabase } from '@/lib/supabaseClient';
import { canOpenPage, resolveSurveyRoute } from '@/lib/route-access';
import { Button } from '@/components/ui/button';

export function AccessDenied({ failed = false, onRetry }) {
  return (
    <div role="alert" className="max-w-md mx-auto py-16 text-center space-y-4">
      <ShieldAlert className="w-12 h-12 mx-auto text-muted-foreground" aria-hidden="true" />
      <h1 className="text-2xl font-bold">{failed ? 'Não foi possível verificar o acesso' : 'Acesso restrito'}</h1>
      <p className="text-muted-foreground">{failed ? 'Tente novamente ou contacte o administrador.' : 'Não tem autorização para aceder a esta página ou o registo já não está disponível.'}</p>
      <div className="flex justify-center gap-2">
        {failed && onRetry && <Button variant="outline" onClick={onRetry}>Tentar novamente</Button>}
        <Button asChild><Link to="/">Voltar ao início</Link></Button>
      </div>
    </div>
  );
}

// This wrapper is the route element, not a nested Outlet: children keep AppLayout's context.
export default function RouteAccess({ action, resource = false, children }) {
  const { employee, authUser, permissions } = useAuth();
  const { id, responseId } = useParams();
  const permitted = !!employee && canOpenPage(action, permissions);
  const check = useQuery({
    queryKey: ['route-access', authUser?.id, employee?.id, action, id, responseId, [...permissions].sort(), employee?.sector_id, employee?.employee_positions?.map(link => link?.position?.id ?? link?.position_id)],
    queryFn: () => resolveSurveyRoute(supabase, { action, permissions, employee, id, responseId }),
    enabled: resource && permitted,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
    retry: false,
  });
  if (!permitted) return <AccessDenied />;
  if (!resource) return children;
  // Never mount the page on an unresolved or failed authorization query.
  if (check.isPaused) return <AccessDenied failed onRetry={() => check.refetch()} />;
  if (check.isPending || check.isFetching) return <div role="status" className="flex justify-center py-20"><Loader2 className="w-6 h-6 animate-spin" /><span className="sr-only">A verificar o acesso...</span></div>;
  if (check.isError) return <AccessDenied failed onRetry={() => check.refetch()} />;
  if (check.data !== 'allowed' && check.data !== 'read-only') return <AccessDenied />;
  return action === 'respondSurvey'
    ? cloneElement(children, { historyOnly: check.data === 'read-only', key: id })
    : cloneElement(children, { key: `${id}:${responseId ?? ''}` });
}
