import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, CheckCircle2, Loader2, Save, X } from 'lucide-react';
import type { AdminAiLimits, AdminAiUsageLog, AdminPlanRecord } from '../../shared/admin';
import { adminFetch, formatBRL, formatDateTime, formatInt } from './adminApi';
import { AdminWarningsBanner } from './AdminWarningsBanner';

interface AiResponse {
  summary: {
    requests: number;
    totalTokens: number;
    totalCostBRL: number;
    dailyCostBRL: number;
    monthlyCostBRL: number;
    errorCount: number;
    alertExceeded: boolean;
  };
  byUser: Array<{ userId: string; userEmail: string; requests: number; tokens: number; costBRL: number }>;
  byProject: Array<{ projectId: string; projectTitle: string; requests: number; tokens: number; costBRL: number }>;
  byModel: Array<{ model: string; requests: number; tokens: number; costBRL: number; errors: number }>;
  dailySeries: Array<{ date: string; tokens: number; costBRL: number; requests: number }>;
  recentLogs: AdminAiUsageLog[];
  limits: AdminAiLimits;
  plans: AdminPlanRecord[];
  warnings?: string[];
  permissionDenied?: boolean;
}

interface AdminAiTabProps {
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  darkMode: boolean;
  refreshSignal: number;
}

export function AdminAiTab({ getIdToken, darkMode, refreshSignal }: AdminAiTabProps) {
  const [data, setData] = useState<AiResponse | null>(null);
  const [limitsDraft, setLimitsDraft] = useState<AdminAiLimits | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await adminFetch<AiResponse>(getIdToken, '/api/admin/ai');
      setData(res);
      setLimitsDraft(res.limits);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar uso de IA.');
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const handleSaveLimits = async (e: FormEvent) => {
    e.preventDefault();
    if (!limitsDraft) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await adminFetch(getIdToken, '/api/admin/ai/limits', {
        method: 'POST',
        body: JSON.stringify(limitsDraft),
      });
      setNotice('Limites e alertas de consumo de IA salvos.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar limites.');
    } finally {
      setSaving(false);
    }
  };

  const axisColor = darkMode ? '#a3a3a3' : '#525252';
  const gridColor = darkMode ? '#262626' : '#e5e5e5';

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="font-display font-bold text-2xl tracking-[-0.02em] text-neutral-950 dark:text-neutral-50">
          Custos de inteligência artificial
        </h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Monitoramento real de requisições, tokens, custos por usuário/projeto, modelos e erros de API.
        </p>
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

      {loading && !data ? (
        <div className="py-12 flex items-center justify-center text-sm text-neutral-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Carregando registros de IA...
        </div>
      ) : data ? (
        <>
          {data.summary.alertExceeded && (
            <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-sm text-amber-800 dark:text-amber-200 flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>
                O gasto mensal de IA ({formatBRL(data.summary.monthlyCostBRL)}) atingiu o alerta configurado de{' '}
                {formatBRL(data.limits.globalMonthlyAlertBRL)}.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-px bg-neutral-200 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
            {[
              { label: 'Requisições', value: formatInt(data.summary.requests) },
              { label: 'Tokens totais', value: formatInt(data.summary.totalTokens) },
              { label: 'Custo diário', value: formatBRL(data.summary.dailyCostBRL) },
              { label: 'Custo mensal', value: formatBRL(data.summary.monthlyCostBRL) },
              { label: 'Erros de API', value: formatInt(data.summary.errorCount) },
            ].map((k) => (
              <div key={k.label} className="bg-white dark:bg-neutral-950 p-4 space-y-1">
                <p className="text-xs text-neutral-500 dark:text-neutral-400">{k.label}</p>
                <p className="font-mono font-semibold text-xl tabular-nums text-neutral-950 dark:text-neutral-50">
                  {k.value}
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <div className="xl:col-span-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-3">
              <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
                Consumo diário de tokens
              </h3>
              {data.dailySeries.length === 0 ? (
                <p className="py-12 text-center text-xs text-neutral-500">
                  Nenhuma chamada de IA registrada em ai_usage ainda.
                </p>
              ) : (
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.dailySeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                      <XAxis dataKey="date" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} width={52} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: darkMode ? '#0a0a0a' : '#fff',
                          border: `1px solid ${gridColor}`,
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="tokens"
                        stroke={darkMode ? '#fafafa' : '#0a0a0a'}
                        fill={darkMode ? '#fafafa' : '#0a0a0a'}
                        fillOpacity={0.08}
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-3">
              <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
                Modelos utilizados
              </h3>
              {data.byModel.length === 0 ? (
                <p className="py-8 text-xs text-neutral-500">Sem consumo por modelo ainda.</p>
              ) : (
                <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {data.byModel.map((m) => (
                    <div key={m.model} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-mono font-medium text-neutral-950 dark:text-neutral-50 truncate">
                          {m.model}
                        </p>
                        <p className="text-neutral-500 tabular-nums">
                          {formatInt(m.requests)} req. · {formatInt(m.errors)} erros
                        </p>
                      </div>
                      <span className="font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                        {formatBRL(m.costBRL)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Breakdown tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 overflow-hidden">
              <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
                <h3 className="font-display font-semibold text-sm text-neutral-950 dark:text-neutral-50">
                  Custo estimado por usuário
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500">
                    <tr>
                      <th className="px-4 py-2.5">Usuário</th>
                      <th className="px-4 py-2.5 text-right">Tokens</th>
                      <th className="px-4 py-2.5 text-right">Custo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {data.byUser.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-4 py-6 text-center text-neutral-500">
                          Sem registros.
                        </td>
                      </tr>
                    ) : (
                      data.byUser.map((u) => (
                        <tr key={u.userId}>
                          <td className="px-4 py-2.5 truncate max-w-[200px]">{u.userEmail}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatInt(u.tokens)}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatBRL(u.costBRL)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 overflow-hidden">
              <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
                <h3 className="font-display font-semibold text-sm text-neutral-950 dark:text-neutral-50">
                  Custo estimado por projeto
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500">
                    <tr>
                      <th className="px-4 py-2.5">Projeto</th>
                      <th className="px-4 py-2.5 text-right">Tokens</th>
                      <th className="px-4 py-2.5 text-right">Custo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                    {data.byProject.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-4 py-6 text-center text-neutral-500">
                          Sem registros.
                        </td>
                      </tr>
                    ) : (
                      data.byProject.map((p) => (
                        <tr key={p.projectId}>
                          <td className="px-4 py-2.5 truncate max-w-[200px]">{p.projectTitle}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatInt(p.tokens)}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatBRL(p.costBRL)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Limits & Alerts Form */}
          {limitsDraft && (
            <form
              onSubmit={(e) => void handleSaveLimits(e)}
              className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
                    Limites por plano e alertas de gastos
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Configure o teto mensal de tokens e o alerta de gasto em reais.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950 whitespace-nowrap"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  Salvar limites
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  <span>Alerta global mensal (R$)</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={limitsDraft.globalMonthlyAlertBRL}
                    onChange={(e) =>
                      setLimitsDraft({ ...limitsDraft, globalMonthlyAlertBRL: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 pt-5">
                  <input
                    type="checkbox"
                    checked={limitsDraft.autoBlockOnLimit}
                    onChange={(e) =>
                      setLimitsDraft({ ...limitsDraft, autoBlockOnLimit: e.target.checked })
                    }
                  />
                  <span>Bloquear automaticamente ao atingir o limite mensal do plano</span>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data.plans.map((p) => {
                  const cur = limitsDraft.planLimits[p.id] || {
                    monthlyTokens: 100000,
                    monthlyCostAlertBRL: 20,
                  };
                  return (
                    <div
                      key={p.id}
                      className="p-3.5 rounded-lg border border-neutral-200 dark:border-neutral-800 grid grid-cols-2 gap-3 items-end"
                    >
                      <div className="col-span-2 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                        Plano {p.name}
                      </div>
                      <label className="space-y-1 text-[11px] text-neutral-500">
                        <span>Tokens / mês (-1 ilim.)</span>
                        <input
                          type="number"
                          value={cur.monthlyTokens}
                          onChange={(e) =>
                            setLimitsDraft({
                              ...limitsDraft,
                              planLimits: {
                                ...limitsDraft.planLimits,
                                [p.id]: { ...cur, monthlyTokens: Number(e.target.value) },
                              },
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-md text-xs font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
                        />
                      </label>
                      <label className="space-y-1 text-[11px] text-neutral-500">
                        <span>Alerta / mês (R$)</span>
                        <input
                          type="number"
                          step="0.01"
                          value={cur.monthlyCostAlertBRL}
                          onChange={(e) =>
                            setLimitsDraft({
                              ...limitsDraft,
                              planLimits: {
                                ...limitsDraft.planLimits,
                                [p.id]: { ...cur, monthlyCostAlertBRL: Number(e.target.value) },
                              },
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-md text-xs font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100"
                        />
                      </label>
                    </div>
                  );
                })}
              </div>
            </form>
          )}

          {/* Recent Logs */}
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 overflow-hidden">
            <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
              <h3 className="font-display font-semibold text-sm text-neutral-950 dark:text-neutral-50">
                Requisições recentes e erros de API
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[780px]">
                <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500">
                  <tr>
                    <th className="px-4 py-2.5">Data</th>
                    <th className="px-4 py-2.5">Usuário</th>
                    <th className="px-4 py-2.5">Modelo</th>
                    <th className="px-4 py-2.5 text-right">Tokens</th>
                    <th className="px-4 py-2.5 text-right">Custo</th>
                    <th className="px-4 py-2.5">Status / Erro</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {data.recentLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-neutral-500">
                        Nenhum evento de IA registrado.
                      </td>
                    </tr>
                  ) : (
                    data.recentLogs.map((l) => (
                      <tr key={l.id}>
                        <td className="px-4 py-2.5 tabular-nums whitespace-nowrap">{formatDateTime(l.createdAt)}</td>
                        <td className="px-4 py-2.5">{l.userEmail || l.userId}</td>
                        <td className="px-4 py-2.5 font-mono">{l.model}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatInt(l.totalTokens)}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatBRL(l.estimatedCostBRL)}</td>
                        <td className="px-4 py-2.5">
                          {l.status === 'error' ? (
                            <span className="text-red-600 dark:text-red-400">
                              Erro: {l.errorMessage || 'Falha na API'}
                            </span>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400">OK</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
