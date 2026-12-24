import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FolderKanban,
  LayoutDashboard,
  Layers,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  RefreshCw,
  Settings,
  ShieldAlert,
  Sun,
  Tag,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { AdminDiagnosticsData, AdminSection, AdminSessionInfo } from '../../shared/admin';
import { useAuth } from '../../contexts/AuthContext';
import { BrandLogo } from '../BrandLogo';
import { adminFetch } from './adminApi';
import { AdminDashboardTab } from './AdminDashboardTab';
import { AdminUsersTab } from './AdminUsersTab';
import { AdminFinanceTab } from './AdminFinanceTab';
import { AdminPlansTab } from './AdminPlansTab';
import { AdminProjectsTab } from './AdminProjectsTab';
import { AdminAiTab } from './AdminAiTab';
import { AdminCouponsTab } from './AdminCouponsTab';
import { AdminSupportTab } from './AdminSupportTab';
import { AdminSettingsTab } from './AdminSettingsTab';

interface AdminPanelProps {
  onExitToApp: () => void;
}

const NAV_ITEMS: Array<{
  id: AdminSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'users', label: 'Usuários', icon: Users },
  { id: 'finance', label: 'Financeiro', icon: Wallet },
  { id: 'plans', label: 'Planos', icon: Layers },
  { id: 'projects', label: 'Projetos', icon: FolderKanban },
  { id: 'ai', label: 'Custos de IA', icon: Cpu },
  { id: 'coupons', label: 'Cupons', icon: Tag },
  { id: 'support', label: 'Avisos e Suporte', icon: MessageSquare },
  { id: 'settings', label: 'Configurações', icon: Settings },
];

const THEME_KEY = 'clonerx_admin_theme';

export function AdminPanel({ onExitToApp }: AdminPanelProps) {
  const { user, authReady, getIdToken, signInWithEmail, signInWithGoogle, signOutUser } = useAuth();

  const [section, setSection] = useState<AdminSection>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(THEME_KEY) === 'dark';
  });

  const [verifying, setVerifying] = useState(false);
  const [adminSession, setAdminSession] = useState<AdminSessionInfo | null>(null);
  const [deniedMessage, setDeniedMessage] = useState('');
  const [diagnostics, setDiagnostics] = useState<AdminDiagnosticsData | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);

  // Login form state for /admin gatekeeper
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem(THEME_KEY, darkMode ? 'dark' : 'light');
    return () => {
      root.classList.remove('dark');
    };
  }, [darkMode]);

  const verifyAdminOnServer = useCallback(async () => {
    if (!user) {
      setAdminSession(null);
      setDeniedMessage('');
      return;
    }
    setVerifying(true);
    setDeniedMessage('');
    try {
      const info = await adminFetch<AdminSessionInfo>(getIdToken, '/api/admin/me');
      setAdminSession(info);
    } catch (err) {
      setAdminSession(null);
      setDeniedMessage(
        err instanceof Error
          ? err.message
          : 'Acesso negado. Sua conta não possui permissão de administrador.',
      );
    } finally {
      setVerifying(false);
    }
  }, [user, getIdToken]);

  const loadDiagnostics = useCallback(async () => {
    setDiagnosticsLoading(true);
    try {
      const diag = await adminFetch<AdminDiagnosticsData>(getIdToken, '/api/admin/diagnostics');
      setDiagnostics(diag);
    } catch {
      // Handled inside individual tabs & settings view
    } finally {
      setDiagnosticsLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    if (!authReady) return;
    void verifyAdminOnServer();
  }, [authReady, user?.uid, verifyAdminOnServer]);

  useEffect(() => {
    if (!adminSession) {
      setDiagnostics(null);
      return;
    }
    void loadDiagnostics();
  }, [adminSession, refreshSignal, loadDiagnostics]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginLoading(true);
    setLoginError('');
    const res = await signInWithEmail(loginEmail, loginPassword);
    setLoginLoading(false);
    if (!res.ok) {
      setLoginError(res.error || 'Falha ao entrar.');
    }
  };

  const handleGoogleLogin = async () => {
    setLoginLoading(true);
    setLoginError('');
    const res = await signInWithGoogle();
    setLoginLoading(false);
    if (!res.ok) {
      setLoginError(res.error || 'Falha ao entrar com Google.');
    }
  };

  // Loading auth state
  if (!authReady || verifying) {
    return (
      <div className="min-h-screen bg-white dark:bg-neutral-950 text-neutral-950 dark:text-neutral-50 flex items-center justify-center p-6">
        <div className="inline-flex items-center gap-2.5 text-sm text-neutral-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Validando autorização administrativa no servidor...
        </div>
      </div>
    );
  }

  // Not signed in -> Admin Auth Gate
  if (!user) {
    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 text-neutral-950 dark:text-neutral-50 flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-8 space-y-6">
          <div className="flex items-center justify-between">
            <BrandLogo size="sm" />
            <button
              type="button"
              onClick={onExitToApp}
              className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-950 dark:hover:text-neutral-50"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Voltar
            </button>
          </div>

          <div className="space-y-1">
            <h1 className="font-display font-bold text-2xl tracking-[-0.02em]">
              Acesso administrativo
            </h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              Área exclusiva validada por Firebase Authentication e regras no servidor.
            </p>
          </div>

          {loginError && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
              {loginError}
            </div>
          )}

          <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
            <label className="block space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
              <span>E-mail</span>
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
              <span>Senha</span>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950"
              />
            </label>
            <button
              type="submit"
              disabled={loginLoading}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950 hover:opacity-90"
            >
              {loginLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              Entrar no painel
            </button>
          </form>

          <button
            type="button"
            disabled={loginLoading}
            onClick={() => void handleGoogleLogin()}
            className="w-full px-4 py-2.5 rounded-lg text-sm font-medium border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors"
          >
            Continuar com Google
          </button>
        </div>
      </div>
    );
  }

  // Signed in, but backend denied admin authorization
  if (!adminSession) {
    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 text-neutral-950 dark:text-neutral-50 flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-8 text-center space-y-5">
          <div className="w-12 h-12 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 mx-auto flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display font-bold text-xl">Acesso restrito</h1>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {deniedMessage || 'Sua conta não possui autorização administrativa para acessar /admin.'}
            </p>
            <p className="text-xs font-mono text-neutral-400 pt-1">
              {user.email} · {user.uid}
            </p>
          </div>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onExitToApp}
              className="px-4 py-2 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800"
            >
              Voltar ao app
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950"
            >
              Trocar de conta
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeNav = NAV_ITEMS.find((n) => n.id === section) || NAV_ITEMS[0];

  const renderSidebar = (isMobile = false) => (
    <div
      className={`h-full flex flex-col bg-neutral-50 dark:bg-neutral-950 border-r border-neutral-200 dark:border-neutral-800 transition-all ${
        isMobile ? 'w-[260px]' : sidebarCollapsed ? 'w-[72px]' : 'w-[248px]'
      }`}
    >
      <div className="h-16 px-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 shrink-0">
        {(!sidebarCollapsed || isMobile) && (
          <div className="min-w-0">
            <span className="font-display font-extrabold text-base tracking-[-0.03em] text-neutral-950 dark:text-neutral-50 whitespace-nowrap">
              ClonerX Admin
            </span>
          </div>
        )}
        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/60 dark:hover:bg-neutral-800"
            aria-label="Fechar menu"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 ml-auto"
            aria-label={sidebarCollapsed ? 'Expandir menu' : 'Recolher menu'}
          >
            {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        )}
      </div>

      <nav className="flex-1 p-2.5 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setMobileMenuOpen(false);
              }}
              title={sidebarCollapsed && !isMobile ? item.label : undefined}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/60 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-neutral-50'
              } ${sidebarCollapsed && !isMobile ? 'justify-center px-2' : ''}`}
            >
              <Icon className="w-4 h-4 shrink-0" strokeWidth={1.8} />
              {(!sidebarCollapsed || isMobile) && <span>{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5 shrink-0">
        <button
          type="button"
          onClick={onExitToApp}
          title="Voltar ao app"
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/60 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-neutral-50 whitespace-nowrap ${
            sidebarCollapsed && !isMobile ? 'justify-center px-2' : ''
          }`}
        >
          <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
          {(!sidebarCollapsed || isMobile) && <span>Voltar ao app</span>}
        </button>

        <button
          type="button"
          onClick={() => void signOutUser()}
          title="Sair"
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/60 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-neutral-50 whitespace-nowrap ${
            sidebarCollapsed && !isMobile ? 'justify-center px-2' : ''
          }`}
        >
          <LogOut className="w-3.5 h-3.5 shrink-0" />
          {(!sidebarCollapsed || isMobile) && <span>Sair</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-white dark:bg-[#09090b] text-neutral-950 dark:text-neutral-50">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block sticky top-0 h-screen shrink-0">{renderSidebar(false)}</aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full">{renderSidebar(true)}</aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 border-b border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-[#09090b]/95 backdrop-blur-sm flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300"
              aria-label="Abrir menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-neutral-500 hidden sm:inline">Admin</span>
              <span className="text-neutral-300 dark:text-neutral-700 hidden sm:inline">/</span>
              <span className="font-display font-semibold text-neutral-950 dark:text-neutral-50 truncate">
                {activeNav.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setRefreshSignal((s) => s + 1)}
              className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-900"
              title="Atualizar dados"
              aria-label="Atualizar dados"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-900"
              title={darkMode ? 'Modo claro' : 'Modo escuro'}
              aria-label={darkMode ? 'Modo claro' : 'Modo escuro'}
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {diagnostics?.rulesPublishRequired && (
            <div className="p-4 rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-xs text-red-900 dark:text-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 leading-relaxed">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    Regras do Firestore desatualizadas no projeto <span className="font-mono">{diagnostics.projectId}</span>
                  </p>
                  <p className="text-[11px] text-red-800 dark:text-red-200/90">
                    {diagnostics.deniedCollections.length} coleções retornaram <span className="font-mono font-semibold">PERMISSION_DENIED</span> ({diagnostics.deniedCollections.slice(0, 5).join(', ')}
                    {diagnostics.deniedCollections.length > 5 ? ` +${diagnostics.deniedCollections.length - 5}` : ''}).
                    Por isso o painel não consegue listar usuários nem dados. Publique o arquivo <span className="font-mono font-semibold">firestore.rules</span> atualizado no Firebase Console → Firestore Database → Regras.
                  </p>
                </div>
              </div>
              {section !== 'settings' && (
                <button
                  type="button"
                  onClick={() => setSection('settings')}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-red-600 text-white hover:bg-red-700 whitespace-nowrap self-start sm:self-center shrink-0"
                >
                  Ver diagnóstico
                </button>
              )}
            </div>
          )}

          {!adminSession.hasServiceAccount && (section === 'settings' || section === 'users') && (
            <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
              <strong>Observação sobre Firebase Authentication:</strong> a variável{' '}
              <span className="font-mono font-semibold">FIREBASE_SERVICE_ACCOUNT_JSON</span> não está configurada no servidor. Sem ela, o painel lista apenas contas gravadas na coleção <span className="font-mono">/users</span> do Firestore — contas criadas direto no console do Authentication ou antes da publicação das regras não aparecem automaticamente.
            </div>
          )}

          {section === 'dashboard' && (
            <AdminDashboardTab getIdToken={getIdToken} darkMode={darkMode} refreshSignal={refreshSignal} />
          )}
          {section === 'users' && (
            <AdminUsersTab getIdToken={getIdToken} refreshSignal={refreshSignal} />
          )}
          {section === 'finance' && (
            <AdminFinanceTab getIdToken={getIdToken} darkMode={darkMode} refreshSignal={refreshSignal} />
          )}
          {section === 'plans' && (
            <AdminPlansTab getIdToken={getIdToken} refreshSignal={refreshSignal} />
          )}
          {section === 'projects' && (
            <AdminProjectsTab getIdToken={getIdToken} refreshSignal={refreshSignal} />
          )}
          {section === 'ai' && (
            <AdminAiTab getIdToken={getIdToken} darkMode={darkMode} refreshSignal={refreshSignal} />
          )}
          {section === 'coupons' && (
            <AdminCouponsTab getIdToken={getIdToken} refreshSignal={refreshSignal} />
          )}
          {section === 'support' && (
            <AdminSupportTab getIdToken={getIdToken} refreshSignal={refreshSignal} />
          )}
          {section === 'settings' && (
            <AdminSettingsTab
              getIdToken={getIdToken}
              refreshSignal={refreshSignal}
              diagnostics={diagnostics}
              diagnosticsLoading={diagnosticsLoading}
              onRefreshDiagnostics={() => void loadDiagnostics()}
            />
          )}
        </main>
      </div>
    </div>
  );
}
