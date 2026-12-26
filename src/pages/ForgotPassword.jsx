import { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabaseClient';
import { normalizeEmail, validEmail } from '@/lib/auth-flow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const busy = useRef(false);
  const handleReset = async event => {
    event.preventDefault();
    if (busy.current || sent) return;
    if (!validEmail(email)) { toast.error('Introduza um email válido.'); return; }
    busy.current = true; setIsLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizeEmail(email), { redirectTo: `${window.location.origin}/reset-password` });
      if (error && (error.status === 429 || error.status === 0 || error.status >= 500)) {
        toast.error('Não foi possível concluir o pedido. Tente novamente mais tarde.'); return;
      }
      // Same message for existing and unknown accounts; no raw provider errors.
      setSent(true);
      toast.success('Se existir uma conta associada, receberá um email de recuperação.');
    } catch { toast.error('Não foi possível concluir o pedido. Tente novamente mais tarde.'); }
    finally { busy.current = false; setIsLoading(false); }
  };
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <form onSubmit={handleReset} className="w-full max-w-md space-y-4">
        <div className="text-center"><h1 className="text-2xl font-bold">Recuperar palavra-passe</h1><p className="text-muted-foreground mt-1">{sent ? 'Se existir uma conta associada, receberá um email de recuperação. Verifique também a pasta de spam.' : 'Escreva o seu email para receber o link de recuperação.'}</p></div>
        {!sent && <><Label htmlFor="recovery-email">Email</Label><Input id="recovery-email" type="email" autoComplete="email" placeholder="email@empresa.com" required value={email} onChange={event => setEmail(event.target.value)} /><Button type="submit" className="w-full" disabled={isLoading}>{isLoading ? 'A enviar...' : 'Enviar email de recuperação'}</Button></>}
        <Button asChild variant="outline" className="w-full"><Link to="/login">Voltar ao início de sessão</Link></Button>
      </form>
    </div>
  );
}
