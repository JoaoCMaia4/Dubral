import { useState, useRef } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase, authStore } from '@/lib/supabaseClient';
import { useAuth } from '@/lib/AuthContext';
import { MIN_PASSWORD_LENGTH, passwordError, signOutAccount } from '@/lib/auth-flow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';

export default function ResetPassword() {
  const navigate = useNavigate();
  const { recovery, recoveryError, authUser } = useAuth();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [updated, setUpdated] = useState(false);
  const busy = useRef(false);

  const complete = async () => {
    try {
      await signOutAccount(supabase.auth);
      authStore.finishRecovery();
      navigate('/login', { replace: true });
    } catch {
      toast.error('A palavra-passe foi alterada, mas não foi possível terminar a sessão. Tente novamente.');
    }
  };

  const handleUpdatePassword = async event => {
    event.preventDefault();
    if (busy.current || updated) return;
    const validation = passwordError(password, confirmation);
    if (validation) { toast.error(validation); return; }
    busy.current = true;
    setIsLoading(true);
    try {
      const { data, error } = await supabase.auth.getUser();
      const current = authStore.getSnapshot();
      if (error || !authUser?.id || data?.user?.id !== authUser.id || current.session?.user?.id !== authUser.id || current.recovery !== 'verified') {
        toast.error('O link deixou de ser válido. Solicite uma nova ligação de recuperação.');
        return;
      }
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        toast.error('Não foi possível alterar a palavra-passe. Verifique os requisitos de segurança ou solicite um novo link.');
        return;
      }
      setUpdated(true);
      setPassword('');
      setConfirmation('');
      toast.success('Palavra-passe alterada com sucesso.');
      await complete();
    } catch {
      toast.error('Não foi possível concluir a operação. Tente novamente.');
    } finally { busy.current = false; setIsLoading(false); }
  };

  if (recovery === 'pending') return <div className="min-h-screen flex items-center justify-center"><p className="text-muted-foreground">A validar ligação...</p></div>;

  if (recovery !== 'verified' && !updated) return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="max-w-md text-center space-y-4">
        <h1 className="text-2xl font-bold">Link inválido</h1>
        <p className="text-muted-foreground">{recoveryError === 'otp_expired' ? 'Este link expirou ou já foi utilizado.' : 'Não foi possível validar uma ligação de recuperação.'} Solicite um novo link ou contacte o administrador.</p>
        <div className="flex justify-center gap-2 flex-wrap">
          <Button asChild variant="outline"><Link to="/forgot-password">Pedir novo link</Link></Button>
          <Button asChild><Link to="/login">Iniciar sessão</Link></Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <form onSubmit={handleUpdatePassword} className="w-full max-w-md space-y-4">
        <div className="text-center">
          <h1 className="text-2xl font-bold">{updated ? 'Palavra-passe alterada' : 'Nova palavra-passe'}</h1>
          <p className="text-muted-foreground mt-1">{updated ? 'Termine a sessão para voltar a entrar com a nova palavra-passe.' : `Introduza uma nova palavra-passe com pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`}</p>
        </div>
        {!updated && <>
          <div className="space-y-2">
            <Label htmlFor="new-password">Nova palavra-passe</Label>
            <div className="relative">
              <Input id="new-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} value={password} onChange={event => setPassword(event.target.value)} className="pr-10" />
              <button type="button" aria-label={showPassword ? 'Ocultar palavra-passe' : 'Mostrar palavra-passe'} onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">{showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
            </div>
          </div>
          <div className="space-y-2"><Label htmlFor="confirm-password">Confirmar palavra-passe</Label><Input id="confirm-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} value={confirmation} onChange={event => setConfirmation(event.target.value)} /></div>
          <Button type="submit" className="w-full" disabled={isLoading}>{isLoading ? 'A guardar...' : 'Guardar nova palavra-passe'}</Button>
        </>}
        {updated && <Button type="button" className="w-full" disabled={isLoading} onClick={async () => { if (busy.current) return; busy.current = true; setIsLoading(true); try { await complete(); } finally { busy.current = false; setIsLoading(false); } }}>Terminar sessão</Button>}
      </form>
    </div>
  );
}
