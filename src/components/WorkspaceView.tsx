import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  HelpCircle,
  Loader2,
  LogOut,
  Menu,
  Search,
  Send,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { ClonedPage, PAGE_TYPE_LABELS, PageType, WorkspaceSection } from '../types';
import { formatRelativeDate } from '../utils/url';
import { downloadZipPackage } from '../utils/htmlExporter';
import { BrandLogo } from './BrandLogo';
import { UserProfileRecord } from '../lib/firestoreService';
import { getPlanDisplayName, TRIAL_ACCESS_LABEL } from '../shared/plans';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';

interface WorkspaceViewProps {
  pages: ClonedPage[];
  activeSection: WorkspaceSection;
  profile: UserProfileRecord | null;
  userEmail: string;
  subscriptionsEnabled?: boolean;
  legacyLocalCount?: number;
  importingLegacy?: boolean;
  onImportLegacyPages?: () => Promise<void>;
  onOpenAccount: () => void;
  onOpenAdmin?: () => void;
  onSignOut: () => void;
  onSectionChange: (section: WorkspaceSection) => void;
  onClonePage: (url: string, pageType: PageType) => Promise<{ ok: boolean; error?: string }>;
  onUseDemoTemplate: (url: string, pageType: PageType) => void;
  onOpenEditor: (pageId: string) => void;
  onDeletePage: (pageId: string) => void;
  onExit: () => void;
}

export function WorkspaceView({
  pages,
  activeSection,
  profile,
  userEmail,
  subscriptionsEnabled = false,
  legacyLocalCount = 0,
  importingLegacy = false,
  onImportLegacyPages,
  onOpenAccount,
  onOpenAdmin,
  onSignOut,
  onSectionChange,
  onClonePage,
  onUseDemoTemplate,
  onOpenEditor,
  onDeletePage,
  onExit,
}: WorkspaceViewProps) {
  const { user, getIdToken } = useAuth();
  const [urlInput, setUrlInput] = useState('');
  const [pageType, setPageType] = useState<PageType>('sales');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | PageType>('all');
  const [isCloning, setIsCloning] = useState(false);
  const [cloneError, setCloneError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [announcements, setAnnouncements] = useState<
    Array<{ id: string; title: string; message: string; severity: string }>
  >([]);
  const [myTickets, setMyTickets] = useState<
    Array<{
      id: string;
      subject: string;
      status: string;
      updatedAt: string;
      messages: Array<{ id: string; senderRole: string; text: string; createdAt: string }>;
    }>
  >([]);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketSubmitting, setTicketSubmitting] = useState(false);
  const [ticketFeedback, setTicketFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      const token = await getIdToken();
      if (!token || cancelled) return;
      try {
        const res = await fetch('/api/notifications', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok && !cancelled) {
          const body = (await res.json()) as {
            announcements?: Array<{ id: string; title: string; message: string; severity: string }>;
          };
          setAnnouncements(body.announcements || []);
        }
      } catch {
        // Optional announcements
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.uid, getIdToken]);

  useEffect(() => {
    if (!user || activeSection !== 'support') return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getIdToken();
        if (token) {
          const res = await fetch('/api/support/tickets', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) {
            const body = (await res.json()) as {
              tickets?: typeof myTickets;
              useClientSdk?: boolean;
            };
            if (!body.useClientSdk && Array.isArray(body.tickets)) {
              if (!cancelled) setMyTickets(body.tickets);
              return;
            }
          }
        }
        const snap = await getDocs(
          query(collection(db, 'support_tickets'), where('userId', '==', user.uid), limit(30)),
        );
        if (cancelled) return;
        const rows = snap.docs
          .map((d) => {
            const x = d.data() as Record<string, unknown>;
            const upd = x.updatedAt as { toDate?: () => Date } | string | undefined;
            const updIso =
              typeof upd === 'string'
                ? upd
                : upd && typeof upd.toDate === 'function'
                  ? upd.toDate().toISOString()
                  : new Date().toISOString();
            return {
              id: d.id,
              subject: String(x.subject || ''),
              status: String(x.status || 'open'),
              updatedAt: updIso,
              messages: Array.isArray(x.messages)
                ? (x.messages as Array<{ id: string; senderRole: string; text: string; createdAt: string }>)
                : [],
            };
          })
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        setMyTickets(rows);
      } catch {
        // Ignore if rules not yet published
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.uid, activeSection, getIdToken]);

  const handleSubmitTicket = async (e: FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim() || !ticketMessage.trim()) return;
    setTicketSubmitting(true);
    setTicketFeedback(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Sessão expirada.');
      const res = await fetch('/api/support/tickets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          subject: ticketSubject.trim(),
          message: ticketMessage.trim(),
        }),
      });
      const body = (await res.json()) as {
        ticket?: (typeof myTickets)[number];
        error?: string;
      };
      if (!res.ok || !body.ticket) {
        setTicketFeedback({ ok: false, text: body.error || 'Não foi possível enviar o chamado.' });
      } else {
        setMyTickets((prev) => [body.ticket!, ...prev]);
        setTicketSubject('');
        setTicketMessage('');
        setTicketFeedback({ ok: true, text: 'Chamado enviado! Nossa equipe responderá por aqui.' });
      }
    } catch {
      setTicketFeedback({ ok: false, text: 'Erro ao conectar com o suporte.' });
    } finally {
      setTicketSubmitting(false);
    }
  };

  const filteredPages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return pages.filter((p) => {
      const matchesType = typeFilter === 'all' || p.pageType === typeFilter;
      const matchesQuery =
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.domain.toLowerCase().includes(q) ||
        p.sourceUrl.toLowerCase().includes(q);
      return matchesType && matchesQuery;
    });
  }, [pages, searchQuery, typeFilter]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = urlInput.trim();
    if (!cleaned) {
      setCloneError('Cole uma URL pública para iniciar a clonagem.');
      return;
    }
    if (!cleaned.includes('.')) {
      setCloneError('Informe um domínio válido (ex: https://exemplo.com/oferta).');
      return;
    }
    setCloneError('');
    setIsCloning(true);
    const result = await onClonePage(cleaned, pageType);
    setIsCloning(false);
    if (result.ok) {
      setUrlInput('');
    } else {
      setCloneError(result.error || 'Não foi possível capturar este site agora.');
    }
  };

  const renderSidebarContent = () => (
    <div className="h-full flex flex-col bg-[#FAFAFA] border-r border-[#E5E5E5]">
      <div className="p-5 border-b border-[#E5E5E5] flex items-start justify-between">
        <div>
          <BrandLogo size="sm" />
          <p className="mt-2 text-[10px] font-semibold tracking-[0.16em] uppercase text-[#525252]">
            Workspace
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden p-1.5 rounded-md text-[#525252] hover:bg-[#E5E5E5]/60 hover:text-[#0A0A0A]"
          aria-label="Fechar menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 p-3 space-y-6 overflow-y-auto">
        <div className="space-y-1">
          <p className="px-3 pb-1 text-[10px] font-semibold tracking-[0.14em] uppercase text-[#737373]">
            Principal
          </p>
          <button
            type="button"
            onClick={() => {
              onSectionChange('clone');
              setSidebarOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
              activeSection === 'clone'
                ? 'bg-[#0A0A0A] text-white'
                : 'text-[#525252] hover:bg-[#F0F0F0] hover:text-[#0A0A0A]'
            }`}
          >
            <Globe className="w-4 h-4 shrink-0" strokeWidth={1.8} />
            <span>Clonar Páginas</span>
          </button>
        </div>

        <div className="space-y-1">
          <p className="px-3 pb-1 text-[10px] font-semibold tracking-[0.14em] uppercase text-[#737373]">
            Biblioteca
          </p>
          <button
            type="button"
            onClick={() => {
              onSectionChange('saved');
              setSidebarOpen(false);
            }}
            className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
              activeSection === 'saved'
                ? 'bg-[#0A0A0A] text-white'
                : 'text-[#525252] hover:bg-[#F0F0F0] hover:text-[#0A0A0A]'
            }`}
          >
            <span className="inline-flex items-center gap-2.5">
              <FolderOpen className="w-4 h-4 shrink-0" strokeWidth={1.8} />
              <span>Páginas Salvas</span>
            </span>
            <span
              className={`text-xs font-mono tabular-nums ${
                activeSection === 'saved' ? 'text-neutral-300' : 'text-[#737373]'
              }`}
            >
              {pages.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSectionChange('support');
              setSidebarOpen(false);
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
              activeSection === 'support'
                ? 'bg-[#0A0A0A] text-white'
                : 'text-[#525252] hover:bg-[#F0F0F0] hover:text-[#0A0A0A]'
            }`}
          >
            <HelpCircle className="w-4 h-4 shrink-0" strokeWidth={1.8} />
            <span>Suporte</span>
          </button>
        </div>
      </nav>

      <div className="p-3 border-t border-[#E5E5E5] space-y-2">
        <button
          type="button"
          onClick={() => {
            onOpenAccount();
            setSidebarOpen(false);
          }}
          className="w-full text-left px-3 py-2.5 rounded-lg border border-[#E5E5E5] bg-white hover:border-[#0A0A0A] transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-semibold tracking-[0.12em] uppercase text-[#737373]">
              Conta e plano
            </p>
            <span className="text-[10px] font-semibold text-[#0A0A0A]">
              {!profile?.plan || profile.plan === 'trial'
                ? TRIAL_ACCESS_LABEL
                : subscriptionsEnabled
                  ? getPlanDisplayName(profile.plan)
                  : `${getPlanDisplayName(profile.plan)} · Teste`}
            </span>
          </div>
          <p className="text-xs font-medium text-[#0A0A0A] truncate mt-0.5">
            {profile?.displayName || userEmail || 'Minha conta'}
          </p>
          {userEmail && profile?.displayName && (
            <p className="text-[11px] text-[#737373] truncate">{userEmail}</p>
          )}
        </button>
        {profile?.isAdmin && onOpenAdmin && (
          <button
            type="button"
            onClick={() => {
              onOpenAdmin();
              setSidebarOpen(false);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-[#262626] transition-colors"
          >
            <Shield className="w-3.5 h-3.5" strokeWidth={1.8} />
            <span>Painel Admin</span>
          </button>
        )}
        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-[#525252] hover:text-[#0A0A0A] hover:bg-[#F0F0F0] transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" strokeWidth={1.8} />
          <span>Sair da conta</span>
        </button>
      </div>
    </div>
  );

  const renderPagesList = (list: ClonedPage[]) => {
    if (list.length === 0) {
      return (
        <div className="border border-dashed border-[#D4D4D4] bg-[#FAFAFA] rounded-xl px-6 py-14 text-center">
          <p className="text-sm text-[#525252]">
            {pages.length === 0
              ? 'Nenhuma landing page capturada ainda. Cole uma URL pública acima para começar.'
              : 'Nenhuma página corresponde à sua busca atual.'}
          </p>
        </div>
      );
    }

    return (
      <div className="border border-[#E5E5E5] rounded-xl overflow-hidden bg-white divide-y divide-[#E5E5E5]">
        {list.map((page) => {
          const checkoutCount =
            page.mode === 'live'
              ? (page.buttons || []).filter((b) => b.isCheckout).length
              : page.elements.filter((el) => el.isCheckout && !el.hidden).length;

          return (
            <div
              key={page.id}
              className="p-4 md:px-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-[#FAFAFA] transition-colors"
            >
              <div className="min-w-0 space-y-1">
                <button
                  type="button"
                  onClick={() => onOpenEditor(page.id)}
                  className="text-left font-display font-bold text-sm md:text-base text-[#0A0A0A] hover:underline truncate block max-w-full"
                >
                  {page.title}
                </button>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#525252]">
                  <span className="font-mono truncate max-w-[260px]">{page.domain}</span>
                  <span aria-hidden="true">·</span>
                  <span>{page.mode === 'live' ? 'HTML original' : 'Modelo demo'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{PAGE_TYPE_LABELS[page.pageType]}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {checkoutCount} {checkoutCount === 1 ? 'checkout' : 'checkouts'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatRelativeDate(page.updatedAt)}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenEditor(page.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-[#171717] transition-colors whitespace-nowrap"
                >
                  Editar página
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void downloadZipPackage(page)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-[#E5E5E5] bg-white text-[#0A0A0A] hover:bg-[#F5F5F5] transition-colors whitespace-nowrap"
                  title="Exportar ZIP"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">ZIP</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeletePage(page.id)}
                  className="p-2 rounded-lg border border-[#E5E5E5] bg-white text-[#525252] hover:text-[#0A0A0A] hover:border-[#0A0A0A] transition-colors"
                  aria-label={`Excluir ${page.title}`}
                  title="Excluir página"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-white text-[#0A0A0A] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/30 backdrop-blur-[1px]"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[82vw] h-full z-10">{renderSidebarContent()}</aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 border-b border-[#E5E5E5] bg-white px-5 md:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 rounded-md text-[#525252] hover:text-[#0A0A0A] hover:bg-[#F5F5F5]"
              aria-label="Abrir menu lateral"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-xs text-[#525252] truncate">
              <span className="font-medium text-[#0A0A0A]">ClonerX</span>
              <span className="mx-2 text-[#D4D4D4]">/</span>
              <span>
                {activeSection === 'clone'
                  ? 'Clonar Páginas'
                  : activeSection === 'saved'
                    ? 'Páginas Salvas'
                    : 'Suporte'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onExit}
            className="text-xs font-medium text-[#525252] hover:text-[#0A0A0A] transition-colors whitespace-nowrap shrink-0"
          >
            Voltar ao início
          </button>
        </header>

        <main className="flex-1 p-5 md:p-8 lg:p-10 max-w-5xl w-full mx-auto space-y-8">
          {legacyLocalCount > 0 && onImportLegacyPages && (
            <div className="p-4 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-[#0A0A0A]">
                Encontramos <strong>{legacyLocalCount}</strong>{' '}
                {legacyLocalCount === 1 ? 'página salva' : 'páginas salvas'} neste navegador antes
                do login. Deseja importar para a sua conta na nuvem?
              </p>
              <button
                type="button"
                onClick={() => void onImportLegacyPages()}
                disabled={importingLegacy}
                className="px-3.5 py-2 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {importingLegacy
                  ? 'Importando...'
                  : `Importar ${legacyLocalCount} ${legacyLocalCount === 1 ? 'página' : 'páginas'}`}
              </button>
            </div>
          )}

          {activeSection === 'clone' && (
            <>
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[#525252]">
                  Workspace / ClonerX
                </p>
                <h1 className="font-display font-extrabold text-3xl md:text-4xl tracking-[-0.03em] text-[#0A0A0A]">
                  ClonerX
                </h1>
                <p className="text-sm md:text-base text-[#525252]">
                  Cole a URL pública para capturar o index original, editar botões, checkouts e
                  imagens, e baixar em ZIP pronto para o seu domínio.
                </p>
              </div>

              {/* Card de Clonagem Principal */}
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className="p-5 md:p-6 rounded-2xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-5"
              >
                <div className="text-xs text-[#525252]">
                  A captura lê o HTML real do site informado, mapeia links/botões/imagens e preserva
                  os estilos originais para edição visual.
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end">
                  <div className="md:col-span-6 space-y-1.5">
                    <label
                      htmlFor="clone-url"
                      className="block text-xs font-semibold text-[#0A0A0A]"
                    >
                      URL da página que deseja clonar
                    </label>
                    <input
                      id="clone-url"
                      type="text"
                      value={urlInput}
                      onChange={(e) => {
                        setUrlInput(e.target.value);
                        if (cloneError) setCloneError('');
                      }}
                      placeholder="https://exemplo.com/oferta"
                      className="w-full h-11 px-3.5 rounded-lg border border-[#D4D4D4] bg-white text-sm text-[#0A0A0A] placeholder:text-[#A3A3A3] focus:border-[#0A0A0A] transition-colors font-mono"
                    />
                  </div>

                  <div className="md:col-span-3 space-y-1.5">
                    <label
                      htmlFor="page-type"
                      className="block text-xs font-semibold text-[#0A0A0A]"
                    >
                      Tipo de página
                    </label>
                    <select
                      id="page-type"
                      value={pageType}
                      onChange={(e) => setPageType(e.target.value as PageType)}
                      className="w-full h-11 px-3 rounded-lg border border-[#D4D4D4] bg-white text-sm text-[#0A0A0A] focus:border-[#0A0A0A] transition-colors"
                    >
                      <option value="sales">Página de vendas</option>
                      <option value="vsl">VSL</option>
                      <option value="capture">Página de captura</option>
                      <option value="checkout">Checkout</option>
                    </select>
                  </div>

                  <div className="md:col-span-3">
                    <button
                      type="submit"
                      disabled={isCloning}
                      className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 rounded-lg bg-[#0A0A0A] text-white text-sm font-semibold hover:bg-[#171717] disabled:opacity-70 transition-colors whitespace-nowrap"
                    >
                      {isCloning ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Capturando...</span>
                        </>
                      ) : (
                        <>
                          <Download className="w-4 h-4" strokeWidth={2} />
                          <span>Clonar página</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {cloneError && (
                  <div className="p-3.5 rounded-xl border border-[#0A0A0A]/20 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-xs text-[#0A0A0A]">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{cloneError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUseDemoTemplate(urlInput.trim() || 'https://exemplo.com/oferta', pageType)
                      }
                      className="px-3 py-1.5 rounded-lg border border-[#0A0A0A] text-xs font-semibold text-[#0A0A0A] hover:bg-[#0A0A0A] hover:text-white transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
                    >
                      Testar modelo demo
                    </button>
                  </div>
                )}

                <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-[#525252]">
                  <span>
                    Dica: cole o endereço completo com <code className="font-mono">https://</code>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onUseDemoTemplate(urlInput.trim() || 'https://oferta-demo.com.br', pageType)
                    }
                    className="text-[#0A0A0A] underline underline-offset-4 decoration-[#D4D4D4] hover:decoration-[#0A0A0A] transition-colors whitespace-nowrap"
                  >
                    Abrir modelo de demonstração
                  </button>
                </div>
              </form>

              {/* Busca */}
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative max-w-sm w-full">
                    <Search className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar por domínio ou título..."
                      className="w-full h-10 pl-10 pr-3.5 rounded-lg border border-[#E5E5E5] bg-white text-sm text-[#0A0A0A] placeholder:text-[#737373] focus:border-[#0A0A0A] transition-colors"
                    />
                  </div>
                  {pages.length > 0 && (
                    <p className="text-xs text-[#525252] tabular-nums">
                      {filteredPages.length} de {pages.length}{' '}
                      {pages.length === 1 ? 'página' : 'páginas'}
                    </p>
                  )}
                </div>

                {renderPagesList(filteredPages)}
              </div>
            </>
          )}

          {activeSection === 'saved' && (
            <>
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[#525252]">
                    Biblioteca
                  </p>
                  <h1 className="font-display font-extrabold text-3xl tracking-[-0.03em] text-[#0A0A0A]">
                    Páginas Salvas
                  </h1>
                  <p className="text-sm text-[#525252]">
                    Gerencie suas páginas clonadas e exporte em ZIP para publicar no seu domínio.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onSectionChange('clone')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] transition-colors whitespace-nowrap self-start sm:self-auto"
                >
                  <Download className="w-3.5 h-3.5" />
                  Nova clonagem
                </button>
              </div>

              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative max-w-sm w-full">
                  <Search className="w-4 h-4 text-[#737373] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar por domínio ou título..."
                    className="w-full h-10 pl-10 pr-3.5 rounded-lg border border-[#E5E5E5] bg-white text-sm text-[#0A0A0A] placeholder:text-[#737373] focus:border-[#0A0A0A] transition-colors"
                  />
                </div>

                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#F5F5F5] overflow-x-auto">
                  {(['all', 'sales', 'vsl', 'capture', 'checkout'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setTypeFilter(tab)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        typeFilter === tab
                          ? 'bg-white text-[#0A0A0A] shadow-sm'
                          : 'text-[#525252] hover:text-[#0A0A0A]'
                      }`}
                    >
                      {tab === 'all' ? 'Todas' : PAGE_TYPE_LABELS[tab]}
                    </button>
                  ))}
                </div>
              </div>

              {renderPagesList(filteredPages)}
            </>
          )}

          {activeSection === 'support' && (
            <div className="space-y-8">
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[#525252]">
                  Central de Ajuda
                </p>
                <h1 className="font-display font-extrabold text-3xl tracking-[-0.03em] text-[#0A0A0A]">
                  Suporte
                </h1>
                <p className="text-sm text-[#525252]">
                  Como capturar o index original, editar botões/imagens e publicar o ZIP no seu
                  domínio.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-6 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-2">
                  <h2 className="font-display font-bold text-base text-[#0A0A0A]">
                    Captura real do index.html
                  </h2>
                  <p className="text-sm text-[#525252] leading-relaxed">
                    Ao colar a URL, nosso servidor busca o HTML original do site, converte links
                    relativos de CSS e imagens para URLs absolutas e prepara cada botão, texto e
                    imagem para edição visual no painel.
                  </p>
                </div>

                <div className="p-6 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-2">
                  <h2 className="font-display font-bold text-base text-[#0A0A0A]">
                    Sites protegidos ou com muito JS
                  </h2>
                  <p className="text-sm text-[#525252] leading-relaxed">
                    Alguns sites usam bloqueio automático (Cloudflare/403) ou renderizam tudo via
                    JavaScript no navegador. Quando ocorrer bloqueio, o ClonerX avisa com clareza.
                  </p>
                </div>

                <div className="p-6 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-2">
                  <h2 className="font-display font-bold text-base text-[#0A0A0A]">
                    Troca de checkouts, textos e imagens
                  </h2>
                  <p className="text-sm text-[#525252] leading-relaxed">
                    Use a aba Checkouts para trocar todos os links de pagamento de uma vez ou
                    individualmente. Na aba Visual, clique em qualquer elemento ou troque imagens
                    por URL ou upload do computador.
                  </p>
                </div>

                <div className="p-6 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-2">
                  <h2 className="font-display font-bold text-base text-[#0A0A0A]">
                    Publicando o ZIP no seu domínio
                  </h2>
                  <p className="text-sm text-[#525252] leading-relaxed">
                    Ao clicar em Baixar ZIP no editor, o ClonerX limpa os marcadores internos,
                    empacota imagens na pasta assets/ quando disponível e gera o index.html pronto
                    para subir em Hostinger, cPanel, Vercel ou Netlify.
                  </p>
                </div>
              </div>

              {announcements.length > 0 && (
                <div className="space-y-2.5">
                  {announcements.map((a) => (
                    <div
                      key={a.id}
                      className={`p-4 rounded-xl border text-sm space-y-1 ${
                        a.severity === 'warning'
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : a.severity === 'success'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-[#FAFAFA] border-[#E5E5E5] text-[#0A0A0A]'
                      }`}
                    >
                      <p className="font-semibold">{a.title}</p>
                      <p className="text-xs opacity-90">{a.message}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={(e) => void handleSubmitTicket(e)}
                  className="p-6 rounded-xl border border-[#E5E5E5] bg-white space-y-4"
                >
                  <div className="space-y-1">
                    <h2 className="font-display font-bold text-base text-[#0A0A0A]">
                      Abrir chamado de suporte
                    </h2>
                    <p className="text-xs text-[#525252]">
                      Descreva sua dúvida ou problema e acompanhe a resposta aqui.
                    </p>
                  </div>

                  {ticketFeedback && (
                    <div
                      className={`p-3 rounded-lg text-xs flex items-center gap-2 border ${
                        ticketFeedback.ok
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-700'
                      }`}
                    >
                      {ticketFeedback.ok ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{ticketFeedback.text}</span>
                    </div>
                  )}

                  <label className="block space-y-1 text-xs font-medium text-[#0A0A0A]">
                    <span>Assunto</span>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={ticketSubject}
                      onChange={(e) => setTicketSubject(e.target.value)}
                      placeholder="Ex: Dúvida sobre exportação ZIP"
                      className="w-full px-3 py-2 rounded-lg text-sm border border-[#E5E5E5] bg-[#FAFAFA]"
                    />
                  </label>
                  <label className="block space-y-1 text-xs font-medium text-[#0A0A0A]">
                    <span>Mensagem</span>
                    <textarea
                      rows={3}
                      required
                      minLength={5}
                      value={ticketMessage}
                      onChange={(e) => setTicketMessage(e.target.value)}
                      placeholder="Explique com detalhes o que você precisa..."
                      className="w-full px-3 py-2 rounded-lg text-sm border border-[#E5E5E5] bg-[#FAFAFA]"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={ticketSubmitting}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#262626] disabled:opacity-50"
                  >
                    {ticketSubmitting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    Enviar chamado
                  </button>
                </form>

                <div className="p-6 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] space-y-3">
                  <h2 className="font-display font-bold text-base text-[#0A0A0A]">
                    Meus chamados ({myTickets.length})
                  </h2>
                  {myTickets.length === 0 ? (
                    <p className="text-xs text-[#525252] py-6">
                      Você ainda não abriu nenhum chamado de suporte.
                    </p>
                  ) : (
                    <div className="space-y-3 max-h-[300px] overflow-y-auto pr-1">
                      {myTickets.map((t) => (
                        <div key={t.id} className="p-3.5 rounded-lg bg-white border border-[#E5E5E5] space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-[#0A0A0A] truncate">
                              {t.subject}
                            </p>
                            <span className="text-[11px] text-[#525252] shrink-0">
                              {t.status === 'resolved'
                                ? 'Resolvido'
                                : t.status === 'closed'
                                  ? 'Fechado'
                                  : t.status === 'in_progress'
                                    ? 'Em atendimento'
                                    : 'Aberto'}
                            </span>
                          </div>
                          {t.messages?.slice(-2).map((m) => (
                            <p key={m.id} className="text-xs text-[#525252]">
                              <strong className="text-[#0A0A0A]">
                                {m.senderRole === 'admin' ? 'Suporte: ' : 'Você: '}
                              </strong>
                              {m.text}
                            </p>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="p-6 rounded-xl border border-[#E5E5E5] bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h3 className="font-display font-bold text-base text-[#0A0A0A]">
                    Pronto para clonar uma página?
                  </h3>
                  <p className="text-sm text-[#525252]">
                    Volte para Clonar Páginas e cole o endereço público desejado.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSectionChange('clone')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] transition-colors whitespace-nowrap self-start sm:self-auto"
                >
                  Ir para Clonar Páginas
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
