import React from 'react';
import { useAuth } from '@/lib/AuthContext';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { useNavigate } from 'react-router-dom';

const UserNotRegisteredError = ({ loadFailed = false }) => {
  const { logout, refreshUser } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-gradient-to-b from-white to-slate-50">
      <div className="max-w-md w-full p-8 bg-white rounded-lg shadow-lg border border-slate-100">
        <div className="text-center">
          <div className="inline-flex items-center justify-center w-16 h-16 mb-6 rounded-full bg-orange-100">
            <svg className="w-8 h-8 text-orange-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <h1 className="text-3xl font-bold text-slate-900 mb-4">{loadFailed ? "Não foi possível validar o acesso" : "Acesso Restrito"}</h1>
          <p className="text-slate-600 mb-8">
            {loadFailed ? "Ocorreu um erro ao consultar o registo de funcionário. Tente novamente." : "Não tem acesso a esta aplicação. Contacte o administrador para obter as suas credenciais de acesso."}
          </p>
          <div className="p-4 bg-slate-50 rounded-md text-sm text-slate-600">
            <p>Se acredita que isto é um erro:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li>Verifique que está a usar o email correto</li>
              <li>Contacte o administrador para obter acesso</li>
              <li>Tente terminar sessão e entrar novamente</li>
            </ul>
          </div>
          <div className="flex justify-center gap-2 mt-5">
            <Button variant="outline" onClick={() => refreshUser()}>Tentar novamente</Button>
            <Button onClick={async () => { try { await logout(); navigate("/login", { replace: true }); } catch { toast.error("Não foi possível terminar a sessão. Tente novamente."); } }}>Terminar sessão</Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default UserNotRegisteredError;