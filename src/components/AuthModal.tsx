import { FormEvent, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { BrandLogo } from './BrandLogo';

type AuthMode = 'login' | 'signup' | 'reset';

interface AuthModalProps {
  open: boolean;
  initialMode?: AuthMode;
  signupsDisabled?: boolean;
  onClose: () => void;
  onAuthenticated?: () => void;
}

export function AuthModal({
  open,
  initialMode = 'login',
  signupsDisabled = false,
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const { signInWithEmail, signUpWithEmail, signInWithGoogle, sendResetPassword, clearAuthError } =
    useAuth();

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [localError, setLocalError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setLocalError('');
      setSuccessMessage('');
      clearAuthError();
    }
  }, [open, initialMode, clearAuthError]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setLocalError('');
    setSuccessMessage('');
    clearAuthError();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError('');
    setSuccessMessage('');

    if (!email.trim() || !email.includes('@')) {
      setLocalError('Informe um endereço de e-mail válido.');
      return;
    }

    if (mode === 'reset') {
      setSubmitting(true);
      const res = await sendResetPassword(email);
      setSubmitting(false);
      if (res.ok) {
        setSuccessMessage('Enviamos um link de recuperação para o seu e-mail.');
      } else {
        setLocalError(res.error || 'Não foi possível enviar o e-mail de recuperação.');
      }
      return;
    }

    if (password.length < 6) {
      setLocalError('A senha precisa ter pelo menos 6 caracteres.');
      return;
    }

    if (mode === 'signup' && signupsDisabled) {
      setLocalError('Novos cadastros estão temporariamente desabilitados pela administração.');
      return;
    }

    if (mode === 'signup' && !name.trim()) {
      setLocalError('Informe seu nome para criar a conta.');
      return;
    }

    setSubmitting(true);
    const res =
      mode === 'login'
        ? await signInWithEmail(email, password)
        : await signUpWithEmail(name, email, password);
    setSubmitting(false);

    if (res.ok) {
      onAuthenticated?.();
      onClose();
    } else {
      setLocalError(res.error || 'Não foi possível concluir o acesso.');
    }
  };

  const handleGoogleLogin = async () => {
    setLocalError('');
    setSuccessMessage('');
    setGoogleSubmitting(true);
    const res = await signInWithGoogle();
    setGoogleSubmitting(false);
    if (res.ok) {
      onAuthenticated?.();
      onClose();
    } else {
      setLocalError(res.error || 'Não foi possível entrar com o Google.');
    }
  };

  const title =
    mode === 'login'
      ? 'Entrar no ClonerX'
      : mode === 'signup'
        ? 'Criar sua conta'
        : 'Recuperar senha';

  const subtitle =
    mode === 'login'
      ? 'Acesse seus projetos salvos na nuvem e continue editando.'
      : mode === 'signup'
        ? 'Salve suas páginas clonadas na nuvem e sincronize em qualquer dispositivo.'
        : 'Informe o e-mail da sua conta para receber o link de redefinição.';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md bg-white border border-[#E5E5E5] rounded-2xl shadow-[0_24px_80px_-24px_rgba(10,10,10,0.28)] overflow-hidden">
        <div className="px-6 pt-6 pb-4 flex items-start justify-between gap-4 border-b border-[#E5E5E5]">
          <div className="space-y-3">
            <BrandLogo size="sm" />
            <div>
              <h2
                id="auth-modal-title"
                className="font-display font-extrabold text-xl tracking-[-0.025em] text-[#0A0A0A]"
              >
                {title}
              </h2>
              <p className="text-xs text-[#525252] mt-1 leading-relaxed">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#525252] hover:text-[#0A0A0A] hover:bg-[#F5F5F5] transition-colors"
            aria-label="Fechar janela de acesso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {mode !== 'reset' && (
            <div className="grid grid-cols-2 p-1 rounded-lg bg-[#F5F5F5]">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                  mode === 'login'
                    ? 'bg-white text-[#0A0A0A] shadow-sm'
                    : 'text-[#525252] hover:text-[#0A0A0A]'
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                  mode === 'signup'
                    ? 'bg-white text-[#0A0A0A] shadow-sm'
                    : 'text-[#525252] hover:text-[#0A0A0A]'
                }`}
              >
                Criar conta
              </button>
            </div>
          )}

          {mode !== 'reset' && (
            <>
              <button
                type="button"
                onClick={() => void handleGoogleLogin()}
                disabled={submitting || googleSubmitting}
                className="w-full h-11 px-4 rounded-lg border border-[#D4D4D4] bg-white hover:bg-[#FAFAFA] hover:border-[#0A0A0A] text-sm font-medium text-[#0A0A0A] flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
              >
                {googleSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                )}
                <span>Continuar com Google</span>
              </button>

              <div className="relative flex items-center">
                <div className="flex-1 border-t border-[#E5E5E5]" />
                <span className="px-3 text-[11px] font-medium uppercase tracking-wider text-[#737373]">
                  ou com e-mail
                </span>
                <div className="flex-1 border-t border-[#E5E5E5]" />
              </div>
            </>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
            {mode === 'signup' && (
              <div className="space-y-1.5">
                <label htmlFor="auth-name" className="block text-xs font-semibold text-[#0A0A0A]">
                  Seu nome
                </label>
                <input
                  id="auth-name"
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: Lucas Almeida"
                  className="w-full h-10 px-3.5 rounded-lg border border-[#D4D4D4] bg-white text-sm text-[#0A0A0A] placeholder:text-[#A3A3A3] focus:border-[#0A0A0A] transition-colors"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="block text-xs font-semibold text-[#0A0A0A]">
                E-mail
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@exemplo.com"
                className="w-full h-10 px-3.5 rounded-lg border border-[#D4D4D4] bg-white text-sm text-[#0A0A0A] placeholder:text-[#A3A3A3] focus:border-[#0A0A0A] transition-colors"
              />
            </div>

            {mode !== 'reset' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-semibold text-[#0A0A0A]"
                  >
                    Senha
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      className="text-[11px] font-medium text-[#525252] hover:text-[#0A0A0A] underline underline-offset-2"
                    >
                      Esqueci minha senha
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'Mínimo de 6 caracteres' : 'Sua senha'}
                    className="w-full h-10 pl-3.5 pr-10 rounded-lg border border-[#D4D4D4] bg-white text-sm text-[#0A0A0A] placeholder:text-[#A3A3A3] focus:border-[#0A0A0A] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#737373] hover:text-[#0A0A0A]"
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {localError && (
              <div className="p-3 rounded-lg border border-[#0A0A0A]/20 bg-[#FAFAFA] flex items-start gap-2 text-xs text-[#0A0A0A]">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{localError}</span>
              </div>
            )}

            {successMessage && (
              <div className="p-3 rounded-lg border border-[#0A0A0A]/20 bg-[#FAFAFA] flex items-start gap-2 text-xs text-[#0A0A0A]">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{successMessage}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || googleSubmitting}
              className="w-full h-11 rounded-lg bg-[#0A0A0A] text-white text-sm font-semibold hover:bg-[#171717] transition-colors flex items-center justify-center gap-2 disabled:opacity-70"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {mode === 'login'
                  ? 'Entrar no workspace'
                  : mode === 'signup'
                    ? 'Criar conta gratuita'
                    : 'Enviar link de recuperação'}
              </span>
            </button>
          </form>

          {mode === 'reset' && (
            <button
              type="button"
              onClick={() => switchMode('login')}
              className="w-full text-center text-xs font-medium text-[#525252] hover:text-[#0A0A0A]"
            >
              Voltar para entrar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
