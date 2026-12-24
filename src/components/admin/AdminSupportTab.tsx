import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Send, Trash2, X } from 'lucide-react';
import type {
  AdminAnnouncement,
  AdminPlanRecord,
  AdminSupportTicket,
} from '../../shared/admin';
import { adminFetch, formatDateTime } from './adminApi';
import { AdminWarningsBanner } from './AdminWarningsBanner';

interface AdminSupportTabProps {
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  refreshSignal: number;
}

const TICKET_STATUS_LABEL: Record<AdminSupportTicket['status'], string> = {
  open: 'Aberto',
  in_progress: 'Em atendimento',
  resolved: 'Resolvido',
  closed: 'Fechado',
};

export function AdminSupportTab({ getIdToken, refreshSignal }: AdminSupportTabProps) {
  const [announcements, setAnnouncements] = useState<AdminAnnouncement[]>([]);
  const [plans, setPlans] = useState<AdminPlanRecord[]>([]);
  const [tickets, setTickets] = useState<AdminSupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [permissionDenied, setPermissionDenied] = useState(false);

  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annSeverity, setAnnSeverity] = useState<AdminAnnouncement['severity']>('info');
  const [annPlans, setAnnPlans] = useState<string[]>([]);
  const [sendingAnn, setSendingAnn] = useState(false);

  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [annRes, tktRes] = await Promise.all([
        adminFetch<{
          announcements: AdminAnnouncement[];
          plans: AdminPlanRecord[];
          warnings?: string[];
          permissionDenied?: boolean;
        }>(getIdToken, '/api/admin/announcements'),
        adminFetch<{
          tickets: AdminSupportTicket[];
          warnings?: string[];
          permissionDenied?: boolean;
        }>(getIdToken, '/api/admin/tickets'),
      ]);
      setAnnouncements(annRes.announcements);
      setPlans(annRes.plans);
      setTickets(tktRes.tickets);
      setWarnings(Array.from(new Set([...(annRes.warnings || []), ...(tktRes.warnings || [])])));
      setPermissionDenied(Boolean(annRes.permissionDenied || tktRes.permissionDenied));
      setSelectedTicketId((prev) => prev || tktRes.tickets[0]?.id || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar notificações e suporte.');
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const handleSendAnnouncement = async (e: FormEvent) => {
    e.preventDefault();
    setSendingAnn(true);
    setError('');
    setNotice('');
    try {
      await adminFetch(getIdToken, '/api/admin/announcements', {
        method: 'POST',
        body: JSON.stringify({
          title: annTitle,
          message: annMessage,
          severity: annSeverity,
          targetPlans: annPlans,
        }),
      });
      setAnnTitle('');
      setAnnMessage('');
      setAnnPlans([]);
      setNotice('Aviso publicado para os usuários selecionados.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao publicar aviso.');
    } finally {
      setSendingAnn(false);
    }
  };

  const handleDeleteAnn = async (id: string) => {
    try {
      await adminFetch(getIdToken, `/api/admin/announcements/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover aviso.');
    }
  };

  const selectedTicket = tickets.find((t) => t.id === selectedTicketId) || null;

  const handleReplyTicket = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || !replyText.trim()) return;
    setSendingReply(true);
    setError('');
    try {
      await adminFetch(getIdToken, `/api/admin/tickets/${encodeURIComponent(selectedTicket.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ reply: replyText.trim() }),
      });
      setReplyText('');
      setNotice('Resposta enviada no chamado.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar resposta.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleTicketStatus = async (id: string, status: AdminSupportTicket['status']) => {
    try {
      await adminFetch(getIdToken, `/api/admin/tickets/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar status.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="font-display font-bold text-2xl tracking-[-0.02em] text-neutral-950 dark:text-neutral-50">
          Notificações e suporte
        </h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Envie comunicados segmentados por plano e responda aos chamados abertos pelos clientes.
        </p>
      </div>

      <AdminWarningsBanner warnings={warnings} permissionDenied={permissionDenied} />

      {error && (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice('')}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Announcements */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <form
          onSubmit={(e) => void handleSendAnnouncement(e)}
          className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4"
        >
          <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
            Enviar aviso aos usuários
          </h3>
          <label className="block space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
            <span>Título</span>
            <input
              type="text"
              required
              value={annTitle}
              onChange={(e) => setAnnTitle(e.target.value)}
              placeholder="Ex: Nova atualização disponível no editor"
              className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
            <span>Mensagem</span>
            <textarea
              rows={3}
              required
              value={annMessage}
              onChange={(e) => setAnnMessage(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <select
              value={annSeverity}
              onChange={(e) => setAnnSeverity(e.target.value as AdminAnnouncement['severity'])}
              className="px-3 py-2 rounded-lg text-xs border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
            >
              <option value="info">Informativo</option>
              <option value="success">Novidade / Sucesso</option>
              <option value="warning">Aviso importante</option>
            </select>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-neutral-500">Planos:</span>
              {plans.map((p) => (
                <label key={p.id} className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={annPlans.includes(p.id)}
                    onChange={() =>
                      setAnnPlans((prev) =>
                        prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev, p.id],
                      )
                    }
                  />
                  <span>{p.name}</span>
                </label>
              ))}
            </div>
          </div>
          <button
            type="submit"
            disabled={sendingAnn}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950"
          >
            {sendingAnn ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Publicar aviso
          </button>
        </form>

        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-3">
          <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
            Avisos ativos ({announcements.length})
          </h3>
          {loading && announcements.length === 0 ? (
            <p className="text-xs text-neutral-500">Carregando...</p>
          ) : announcements.length === 0 ? (
            <p className="text-xs text-neutral-500 py-8 text-center">Nenhum aviso publicado.</p>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[280px] overflow-y-auto">
              {announcements.map((a) => (
                <div key={a.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium text-neutral-950 dark:text-neutral-50">{a.title}</p>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400">{a.message}</p>
                    <p className="text-[11px] text-neutral-400">
                      {a.targetPlans.length === 0 ? 'Todos os planos' : `Planos: ${a.targetPlans.join(', ')}`} ·{' '}
                      {formatDateTime(a.createdAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteAnn(a.id)}
                    className="p-1.5 rounded-lg text-neutral-500 hover:text-red-600"
                    title="Remover aviso"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Support Tickets */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 overflow-hidden grid grid-cols-1 lg:grid-cols-3 min-h-[420px]">
        <div className="border-b lg:border-b-0 lg:border-r border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[520px] overflow-y-auto">
          <div className="px-4 py-3 bg-neutral-50 dark:bg-neutral-900/60 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
            Chamados ({tickets.length})
          </div>
          {tickets.length === 0 ? (
            <p className="px-4 py-12 text-center text-xs text-neutral-500">
              Nenhum chamado aberto pelos clientes ainda.
            </p>
          ) : (
            tickets.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedTicketId(t.id)}
                className={`w-full text-left px-4 py-3 space-y-1 transition-colors ${
                  selectedTicketId === t.id
                    ? 'bg-neutral-100 dark:bg-neutral-900'
                    : 'hover:bg-neutral-50 dark:hover:bg-neutral-900/50'
                }`}
              >
                <p className="text-sm font-medium text-neutral-950 dark:text-neutral-50 truncate">
                  {t.subject}
                </p>
                <p className="text-xs text-neutral-500 truncate">{t.userEmail || t.userName}</p>
                <p className="text-[11px] text-neutral-400">
                  {TICKET_STATUS_LABEL[t.status]} · {formatDateTime(t.updatedAt)}
                </p>
              </button>
            ))
          )}
        </div>

        <div className="lg:col-span-2 flex flex-col">
          {!selectedTicket ? (
            <div className="flex-1 flex items-center justify-center p-8 text-xs text-neutral-500">
              Selecione um chamado para ver o histórico e responder.
            </div>
          ) : (
            <>
              <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="font-display font-bold text-base text-neutral-950 dark:text-neutral-50">
                    {selectedTicket.subject}
                  </h4>
                  <p className="text-xs text-neutral-500">
                    {selectedTicket.userName} · {selectedTicket.userEmail}
                  </p>
                </div>
                <select
                  value={selectedTicket.status}
                  onChange={(e) =>
                    void handleTicketStatus(
                      selectedTicket.id,
                      e.target.value as AdminSupportTicket['status'],
                    )
                  }
                  className="px-2.5 py-1.5 rounded-lg text-xs border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                >
                  {Object.entries(TICKET_STATUS_LABEL).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex-1 p-5 space-y-3 overflow-y-auto max-h-[340px]">
                {selectedTicket.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-3.5 rounded-lg text-sm border ${
                      m.senderRole === 'admin'
                        ? 'bg-neutral-950 text-white border-neutral-900 dark:bg-neutral-100 dark:text-neutral-950 ml-6'
                        : 'bg-neutral-50 dark:bg-neutral-900 border-neutral-200 dark:border-neutral-800 mr-6'
                    }`}
                  >
                    <p className="text-[11px] opacity-70 mb-1">
                      {m.senderRole === 'admin' ? 'Suporte Admin' : m.senderEmail} ·{' '}
                      {formatDateTime(m.createdAt)}
                    </p>
                    <p className="whitespace-pre-wrap">{m.text}</p>
                  </div>
                ))}
              </div>

              <form
                onSubmit={(e) => void handleReplyTicket(e)}
                className="p-4 border-t border-neutral-200 dark:border-neutral-800 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Escreva uma resposta para o cliente..."
                  className="flex-1 px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
                <button
                  type="submit"
                  disabled={sendingReply || !replyText.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950 disabled:opacity-50"
                >
                  {sendingReply ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Responder
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
