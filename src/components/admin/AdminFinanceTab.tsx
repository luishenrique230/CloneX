import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, CheckCircle2, Download, Loader2, Plus, Search, X } from 'lucide-react';
import type { AdminPlanRecord, AdminTransaction } from '../../shared/admin';
import { adminFetch, downloadAdminCsv, formatBRL, formatDateTime, formatInt } from './adminApi';
import { AdminWarningsBanner } from './AdminWarningsBanner';

interface FinanceResponse {
  transactions: AdminTransaction[];
  plans: AdminPlanRecord[];
  summary: {
    grossBRL: number;
    feesBRL: number;
    netBRL: number;
    refundedBRL: number;
    pendingCount: number;
    declinedCount: number;
    canceledCount: number;
    revenueByPlan: Array<{ planId: string; planName: string; grossBRL: number; count: number }>;
  };
  subscriptionsEnabled?: boolean;
  webhookConfigured: boolean;
  webhookEndpointUrl: string;
  gatewayName: string;
  warnings?: string[];
  permissionDenied?: boolean;
}

interface AdminFinanceTabProps {
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  darkMode: boolean;
  refreshSignal: number;
}

const STATUS_LABELS: Record<AdminTransaction['status'], string> = {
  approved: 'Aprovado',
  pending: 'Pendente',
  declined: 'Recusado',
  refunded: 'Reembolsado',
  canceled: 'Cancelado',
};

export function AdminFinanceTab({ getIdToken, darkMode, refreshSignal }: AdminFinanceTabProps) {
  const [data, setData] = useState<FinanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [exporting, setExporting] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formEmail, setFormEmail] = useState('');
  const [formName, setFormName] = useState('');
  const [formPlan, setFormPlan] = useState('standard');
  const [formGross, setFormGross] = useState('49.90');
  const [formFee, setFormFee] = useState('2.98');
  const [formStatus, setFormStatus] = useState<AdminTransaction['status']>('approved');
  const [formGateway, setFormGateway] = useState('manual');
  const [formDesc, setFormDesc] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await adminFetch<FinanceResponse>(getIdToken, '/api/admin/finance');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar dados financeiros.');
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.transactions || []).filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (
        q &&
        !t.userEmail.toLowerCase().includes(q) &&
        !t.userName.toLowerCase().includes(q) &&
        !t.id.toLowerCase().includes(q) &&
        !t.gateway.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [data?.transactions, search, statusFilter]);

  const handleExportCsv = async () => {
    setExporting(true);
    setError('');
    try {
      await downloadAdminCsv(
        getIdToken,
        '/api/admin/finance/export.csv',
        `clonerx-financeiro-${new Date().toISOString().slice(0, 10)}.csv`,
      );
      setNotice('Relatório CSV exportado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao exportar CSV.');
    } finally {
      setExporting(false);
    }
  };

  const handleCreateTx = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError('');
    try {
      const planName = data?.plans.find((p) => p.id === formPlan)?.name || formPlan;
      await adminFetch(getIdToken, '/api/admin/finance/transactions', {
        method: 'POST',
        body: JSON.stringify({
          userEmail: formEmail,
          userName: formName,
          planId: formPlan,
          planName,
          grossAmountBRL: Number(formGross) || 0,
          feeAmountBRL: Number(formFee) || 0,
          status: formStatus,
          gateway: formGateway,
          description: formDesc || `Assinatura ${planName}`,
        }),
      });
      setModalOpen(false);
      setFormEmail('');
      setFormName('');
      setFormDesc('');
      setNotice('Transação registrada.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar transação.');
    } finally {
      setCreating(false);
    }
  };

  const handleStatusChange = async (txId: string, nextStatus: AdminTransaction['status']) => {
    setError('');
    try {
      await adminFetch(getIdToken, `/api/admin/finance/transactions/${encodeURIComponent(txId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar transação.');
    }
  };

  const axisColor = darkMode ? '#a3a3a3' : '#525252';
  const gridColor = darkMode ? '#262626' : '#e5e5e5';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display font-bold text-2xl tracking-[-0.02em] text-neutral-950 dark:text-neutral-50">
            Financeiro
          </h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Transações reais, taxas de gateway, reembolsos e exportação CSV.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-900 whitespace-nowrap"
          >
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white hover:bg-neutral-800 dark:bg-neutral-50 dark:text-neutral-950 dark:hover:bg-neutral-200 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Registrar transação
          </button>
        </div>
      </div>

      <AdminWarningsBanner warnings={data?.warnings} permissionDenied={data?.permissionDenied} />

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

      {data && (
        <>
          {!data.subscriptionsEnabled && (
            <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                <strong>Cobranças e webhooks desativados:</strong> o sistema de assinaturas está em
                modo de testes. Nenhuma credencial de gateway ou{' '}
                <span className="font-mono">PAYMENT_WEBHOOK_SECRET</span> é exigida agora.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-px bg-neutral-200 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
            {[
              { label: 'Receita bruta', value: formatBRL(data.summary.grossBRL) },
              { label: 'Taxas do gateway', value: formatBRL(data.summary.feesBRL) },
              { label: 'Receita líquida', value: formatBRL(data.summary.netBRL) },
              { label: 'Reembolsos', value: formatBRL(data.summary.refundedBRL) },
              {
                label: 'Pend. / Rec. / Canc.',
                value: `${formatInt(data.summary.pendingCount)} / ${formatInt(data.summary.declinedCount)} / ${formatInt(data.summary.canceledCount)}`,
              },
            ].map((k) => (
              <div key={k.label} className="bg-white dark:bg-neutral-950 p-4 space-y-1">
                <p className="text-xs text-neutral-500 dark:text-neutral-400">{k.label}</p>
                <p className="font-mono font-semibold text-lg tabular-nums text-neutral-950 dark:text-neutral-50">
                  {k.value}
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <div className="xl:col-span-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-3">
              <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
                Receita por plano
              </h3>
              {data.summary.revenueByPlan.length === 0 ? (
                <p className="py-12 text-center text-xs text-neutral-500">
                  Nenhuma transação aprovada registrada ainda.
                </p>
              ) : (
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.summary.revenueByPlan}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                      <XAxis dataKey="planName" tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={52} />
                      <Tooltip
                        formatter={(val: unknown) => [formatBRL(Number(val) || 0), 'Receita bruta']}
                        contentStyle={{
                          backgroundColor: darkMode ? '#0a0a0a' : '#fff',
                          border: `1px solid ${gridColor}`,
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                      />
                      <Bar
                        dataKey="grossBRL"
                        fill={darkMode ? '#fafafa' : '#0a0a0a'}
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-3">
              <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
                Webhook autenticado
              </h3>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Status:{' '}
                <strong
                  className={
                    !data.subscriptionsEnabled
                      ? 'text-neutral-600 dark:text-neutral-300'
                      : data.webhookConfigured
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                  }
                >
                  {!data.subscriptionsEnabled
                    ? 'Desativado (modo de testes)'
                    : data.webhookConfigured
                      ? 'Segredo configurado (HMAC-SHA256)'
                      : 'Aguardando PAYMENT_WEBHOOK_SECRET'}
                </strong>
              </p>
              <div className="space-y-1">
                <p className="text-[11px] font-medium text-neutral-500">Endpoint</p>
                <p className="font-mono text-[11px] break-all p-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-800 dark:text-neutral-200">
                  {data.webhookEndpointUrl || '/api/webhooks/payments'}
                </p>
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Envie o cabeçalho <span className="font-mono">x-webhook-signature</span> assinado com HMAC-SHA256 para atualizar assinaturas e transações automaticamente.
              </p>
            </div>
          </div>

          {/* Search & Status filter */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por cliente, e-mail, gateway ou ID..."
                className="w-full pl-9 pr-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-950 dark:text-neutral-50"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
            >
              <option value="all">Todos os status</option>
              <option value="approved">Aprovados</option>
              <option value="pending">Pendentes</option>
              <option value="declined">Recusados</option>
              <option value="refunded">Reembolsados</option>
              <option value="canceled">Cancelados</option>
            </select>
          </div>

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[920px]">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                    <th className="px-4 py-3">Data / ID</th>
                    <th className="px-4 py-3">Cliente</th>
                    <th className="px-4 py-3">Plano / Gateway</th>
                    <th className="px-4 py-3 text-right">Bruto</th>
                    <th className="px-4 py-3 text-right">Taxa</th>
                    <th className="px-4 py-3 text-right">Líquido</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
                  {loading && filtered.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-12 text-center text-neutral-500">
                        Carregando transações...
                      </td>
                    </tr>
                  ) : filtered.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-12 text-center text-neutral-500">
                        Nenhuma transação registrada até o momento.
                      </td>
                    </tr>
                  ) : (
                    filtered.map((tx) => (
                      <tr key={tx.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <p className="text-xs text-neutral-800 dark:text-neutral-200 tabular-nums">
                            {formatDateTime(tx.createdAt)}
                          </p>
                          <p className="text-[11px] font-mono text-neutral-400">{tx.id}</p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-xs font-medium text-neutral-950 dark:text-neutral-50">
                            {tx.userName || 'Cliente'}
                          </p>
                          <p className="text-[11px] text-neutral-500">{tx.userEmail || '—'}</p>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <p className="text-neutral-900 dark:text-neutral-100">
                            {tx.planName || tx.planId}
                          </p>
                          <p className="text-neutral-500">{tx.gateway}</p>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                          {formatBRL(tx.grossAmountBRL)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-neutral-500">
                          {formatBRL(tx.feeAmountBRL)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums font-medium text-neutral-950 dark:text-neutral-50">
                          {formatBRL(tx.netAmountBRL)}
                        </td>
                        <td className="px-4 py-3">
                          <select
                            value={tx.status}
                            onChange={(e) =>
                              void handleStatusChange(tx.id, e.target.value as AdminTransaction['status'])
                            }
                            aria-label={`Status da transação ${tx.id}`}
                            className="px-2 py-1 rounded-md text-xs border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
                          >
                            {Object.entries(STATUS_LABELS).map(([k, lbl]) => (
                              <option key={k} value={k}>
                                {lbl}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Manual transaction modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !creating) setModalOpen(false);
          }}
        >
          <form
            onSubmit={(e) => void handleCreateTx(e)}
            className="w-full max-w-lg rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-lg text-neutral-950 dark:text-neutral-50">
                Registrar transação
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1.5 rounded-lg text-neutral-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Nome do cliente</span>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>E-mail</span>
                <input
                  type="email"
                  required
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Plano</span>
                <select
                  value={formPlan}
                  onChange={(e) => setFormPlan(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                >
                  {(data?.plans || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Status</span>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as AdminTransaction['status'])}
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                >
                  {Object.entries(STATUS_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Valor bruto (R$)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={formGross}
                  onChange={(e) => setFormGross(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Taxa gateway (R$)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={formFee}
                  onChange={(e) => setFormFee(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300 sm:col-span-2">
                <span>Gateway</span>
                <input
                  type="text"
                  value={formGateway}
                  onChange={(e) => setFormGateway(e.target.value)}
                  placeholder="stripe, kiwify, pix, manual..."
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300 sm:col-span-2">
                <span>Descrição</span>
                <input
                  type="text"
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950"
              >
                {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Salvar transação
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
