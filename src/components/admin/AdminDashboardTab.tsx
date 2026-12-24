import { useCallback, useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import type { AdminOverviewData, DateRangePreset } from '../../shared/admin';
import { adminFetch, formatBRL, formatInt } from './adminApi';
import { AdminWarningsBanner } from './AdminWarningsBanner';

interface AdminDashboardTabProps {
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  darkMode: boolean;
  refreshSignal: number;
}

const PRESETS: Array<{ id: DateRangePreset; label: string }> = [
  { id: 'today', label: 'Hoje' },
  { id: '7d', label: '7 dias' },
  { id: '30d', label: '30 dias' },
  { id: '90d', label: '90 dias' },
  { id: 'custom', label: 'Personalizado' },
];

export function AdminDashboardTab({ getIdToken, darkMode, refreshSignal }: AdminDashboardTabProps) {
  const [preset, setPreset] = useState<DateRangePreset>('30d');
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date(Date.now() - 14 * 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ range: preset });
      if (preset === 'custom') {
        qs.set('from', customFrom);
        qs.set('to', customTo);
      }
      const res = await adminFetch<AdminOverviewData>(
        getIdToken,
        `/api/admin/overview?${qs.toString()}`,
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar painel.');
    } finally {
      setLoading(false);
    }
  }, [getIdToken, preset, customFrom, customTo]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const axisColor = darkMode ? '#a3a3a3' : '#525252';
  const gridColor = darkMode ? '#262626' : '#e5e5e5';
  const strokeMain = darkMode ? '#fafafa' : '#0a0a0a';
  const strokeMuted = darkMode ? '#737373' : '#737373';
  const tooltipStyle = {
    backgroundColor: darkMode ? '#0a0a0a' : '#ffffff',
    border: `1px solid ${darkMode ? '#262626' : '#e5e5e5'}`,
    borderRadius: '8px',
    fontSize: '12px',
    color: darkMode ? '#fafafa' : '#0a0a0a',
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display font-bold text-2xl tracking-[-0.02em] text-neutral-950 dark:text-neutral-50">
            Visão geral
          </h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Indicadores reais consolidados do Firestore
            {data ? ` · ${data.range.from} até ${data.range.to}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  preset === p.id
                    ? 'bg-white dark:bg-neutral-950 text-neutral-950 dark:text-neutral-50 shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-neutral-50'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg text-xs border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-mono"
              />
              <span className="text-xs text-neutral-500">até</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg text-xs border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-mono"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-900 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-700 dark:text-red-300 flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <AdminWarningsBanner warnings={data?.warnings} permissionDenied={data?.permissionDenied} />

      {loading && !data ? (
        <div className="py-20 flex items-center justify-center text-sm text-neutral-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Carregando indicadores reais...
        </div>
      ) : data ? (
        <>
          {!data.subscriptionsEnabled && (
            <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                <strong>Modo de testes ativo:</strong> o sistema de assinaturas está desativado.
                Usuários sem plano pago aparecem como <strong>Acesso de teste</strong> ({formatInt(data.kpis.trialAccessUsers)}) e não são contabilizados como assinantes pagantes ou MRR.
              </span>
            </div>
          )}

          {/* Primary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-neutral-200 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
            {[
              {
                label: 'Receita total',
                value: formatBRL(data.kpis.totalRevenueBRL),
                sub: `Mês: ${formatBRL(data.kpis.monthlyRevenueBRL)} · Hoje: ${formatBRL(data.kpis.dailyRevenueBRL)}`,
              },
              {
                label: 'MRR recorrente',
                value: formatBRL(data.kpis.mrrBRL),
                sub: `${formatInt(data.kpis.activeSubscribers)} assinantes pagantes`,
              },
              {
                label: 'Lucro líquido estimado',
                value: formatBRL(data.kpis.estimatedProfitBRL),
                sub: `Taxas: ${formatBRL(data.kpis.gatewayFeesBRL)} · IA: ${formatBRL(data.kpis.aiCostBRL)}`,
              },
              {
                label: 'Usuários cadastrados',
                value: formatInt(data.kpis.totalUsers),
                sub: `${formatInt(data.kpis.activeUsers)} ativos · ${formatInt(data.kpis.trialAccessUsers)} em acesso de teste`,
              },
              {
                label: 'Standard / Pro / Enterprise',
                value: `${formatInt(data.kpis.standardSubscribers)} / ${formatInt(data.kpis.proSubscribers)} / ${formatInt(data.kpis.enterpriseSubscribers)}`,
                sub: `${formatInt(data.kpis.newSignups)} novos · ${formatInt(data.kpis.canceledSubscriptions)} cancelamentos`,
              },
              {
                label: 'Pagamentos pendentes / recusados',
                value: `${formatInt(data.kpis.pendingPayments)} / ${formatInt(data.kpis.declinedPayments)}`,
                sub: 'Acompanhamento de cobrança',
              },
              {
                label: 'Projetos / Sites publicados',
                value: `${formatInt(data.kpis.totalProjects)} / ${formatInt(data.kpis.publishedSites)}`,
                sub: 'Clones e páginas hospedadas',
              },
              {
                label: 'Consumo e custo de IA',
                value: formatBRL(data.kpis.aiCostBRL),
                sub: `${formatInt(data.kpis.aiRequests)} req. · ${formatInt(data.kpis.aiTokens)} tokens`,
              },
            ].map((item) => (
              <div key={item.label} className="bg-white dark:bg-neutral-950 p-5 space-y-1.5">
                <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                  {item.label}
                </p>
                <p className="font-mono font-semibold text-2xl tracking-[-0.02em] text-neutral-950 dark:text-neutral-50 tabular-nums">
                  {item.value}
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums truncate">
                  {item.sub}
                </p>
              </div>
            ))}
          </div>

          {/* Interactive Charts */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4">
              <div>
                <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
                  Receita diária
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Pagamentos aprovados no período selecionado
                </p>
              </div>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={52} />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(val: unknown) => [formatBRL(Number(val) || 0), 'Receita']}
                    />
                    <Area
                      type="monotone"
                      dataKey="revenueBRL"
                      stroke={strokeMain}
                      strokeWidth={2}
                      fill={strokeMain}
                      fillOpacity={0.08}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4">
              <div>
                <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
                  Novos cadastros e projetos
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Atividade diária real de aquisição e clonagem
                </p>
              </div>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={36} allowDecimals={false} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Bar dataKey="signups" name="Cadastros" fill={strokeMain} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="projects" name="Projetos" fill={strokeMuted} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Plan breakdown & AI Cost trend */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <div className="xl:col-span-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4">
              <div>
                <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
                  Custo estimado de IA por dia
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Registros em ai_usage no período
                </p>
              </div>
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={52} />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(val: unknown) => [formatBRL(Number(val) || 0), 'Custo IA']}
                    />
                    <Area
                      type="monotone"
                      dataKey="aiCostBRL"
                      stroke="#d97706"
                      strokeWidth={2}
                      fill="#d97706"
                      fillOpacity={0.12}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4">
              <div>
                <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
                  Receita e assinantes por plano
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Distribuição atual de planos pagos
                </p>
              </div>
              <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {data.planBreakdown.length === 0 ? (
                  <p className="py-6 text-xs text-neutral-500">Nenhum plano cadastrado.</p>
                ) : (
                  data.planBreakdown.map((item) => (
                    <div key={item.planId} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-neutral-950 dark:text-neutral-50 truncate">
                          {item.planName}
                        </p>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
                          {formatInt(item.subscribers)} {item.subscribers === 1 ? 'assinante' : 'assinantes'}
                        </p>
                      </div>
                      <span className="font-mono text-sm font-medium text-neutral-900 dark:text-neutral-100 tabular-nums">
                        {formatBRL(item.revenueBRL)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
