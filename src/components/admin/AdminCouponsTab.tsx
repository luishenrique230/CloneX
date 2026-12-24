import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Plus, Trash2, X } from 'lucide-react';
import type { AdminCoupon, AdminPlanRecord } from '../../shared/admin';
import { adminFetch, formatBRL, formatDateOnly, formatInt } from './adminApi';
import { AdminWarningsBanner } from './AdminWarningsBanner';
import { ConfirmModal } from './ConfirmModal';

interface AdminCouponsTabProps {
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  refreshSignal: number;
}

export function AdminCouponsTab({ getIdToken, refreshSignal }: AdminCouponsTabProps) {
  const [coupons, setCoupons] = useState<AdminCoupon[]>([]);
  const [plans, setPlans] = useState<AdminPlanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [permissionDenied, setPermissionDenied] = useState(false);

  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<'percent' | 'fixed'>('percent');
  const [discountValue, setDiscountValue] = useState('20');
  const [expiresAt, setExpiresAt] = useState('');
  const [maxUses, setMaxUses] = useState('-1');
  const [eligiblePlans, setEligiblePlans] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<AdminCoupon | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await adminFetch<{
        coupons: AdminCoupon[];
        plans: AdminPlanRecord[];
        warnings?: string[];
        permissionDenied?: boolean;
      }>(getIdToken, '/api/admin/coupons');
      setCoupons(res.coupons);
      setPlans(res.plans);
      setWarnings(res.warnings || []);
      setPermissionDenied(Boolean(res.permissionDenied));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao listar cupons.');
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const togglePlan = (id: string) => {
    setEligiblePlans((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError('');
    setNotice('');
    try {
      await adminFetch(getIdToken, '/api/admin/coupons', {
        method: 'POST',
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          discountType,
          discountValue: Number(discountValue) || 0,
          expiresAt: expiresAt || null,
          maxUses: Number(maxUses),
          eligiblePlans,
          active: true,
        }),
      });
      setCode('');
      setExpiresAt('');
      setEligiblePlans([]);
      setNotice('Cupom criado com sucesso.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar cupom.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (c: AdminCoupon) => {
    try {
      await adminFetch(getIdToken, `/api/admin/coupons/${encodeURIComponent(c.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !c.active }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar cupom.');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await adminFetch(getIdToken, `/api/admin/coupons/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
      });
      setDeleteTarget(null);
      setNotice('Cupom excluído.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir cupom.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="font-display font-bold text-2xl tracking-[-0.02em] text-neutral-950 dark:text-neutral-50">
          Cupons de desconto
        </h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Crie cupons percentuais ou fixos com validade, limite de uso e planos elegíveis.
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

      <form
        onSubmit={(e) => void handleCreate(e)}
        className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4"
      >
        <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
          Criar cupom
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
            <span>Código</span>
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="EX: BEMVINDO20"
              className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
            <span>Tipo</span>
            <select
              value={discountType}
              onChange={(e) => setDiscountType(e.target.value as 'percent' | 'fixed')}
              className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
            >
              <option value="percent">Percentual (%)</option>
              <option value="fixed">Valor fixo (R$)</option>
            </select>
          </label>
          <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
            <span>Desconto</span>
            <input
              type="number"
              required
              min="0.01"
              max={discountType === 'percent' ? 100 : 100000}
              step="0.01"
              value={discountValue}
              onChange={(e) => setDiscountValue(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
            <span>Validade (opcional)</span>
            <input
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
            <span>Limite usos (-1 ilim.)</span>
            <input
              type="number"
              min={-1}
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-neutral-500">Planos elegíveis (vazio = todos):</span>
            {plans.map((p) => (
              <label key={p.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={eligiblePlans.includes(p.id)}
                  onChange={() => togglePlan(p.id)}
                />
                <span>{p.name}</span>
              </label>
            ))}
          </div>

          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950 whitespace-nowrap"
          >
            {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Criar cupom
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[780px]">
            <thead className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 text-xs text-neutral-500">
              <tr>
                <th className="px-4 py-3">Código</th>
                <th className="px-4 py-3">Desconto</th>
                <th className="px-4 py-3">Validade</th>
                <th className="px-4 py-3">Usos</th>
                <th className="px-4 py-3">Planos</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
              {loading && coupons.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-neutral-500">
                    Carregando cupons...
                  </td>
                </tr>
              ) : coupons.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-neutral-500">
                    Nenhum cupom cadastrado.
                  </td>
                </tr>
              ) : (
                coupons.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-3 font-mono font-semibold text-neutral-950 dark:text-neutral-50">
                      {c.code}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums">
                      {c.discountType === 'percent'
                        ? `${c.discountValue}%`
                        : formatBRL(c.discountValue)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{formatDateOnly(c.expiresAt)}</td>
                    <td className="px-4 py-3 font-mono tabular-nums">
                      {formatInt(c.usedCount)} / {c.maxUses === -1 ? '∞' : formatInt(c.maxUses)}
                    </td>
                    <td className="px-4 py-3 text-neutral-600 dark:text-neutral-400">
                      {c.eligiblePlans.length === 0 ? 'Todos' : c.eligiblePlans.join(', ')}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(c)}
                        className={`font-medium ${
                          c.active
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-neutral-400'
                        }`}
                      >
                        {c.active ? 'Ativo' : 'Inativo'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(c)}
                        className="p-1.5 rounded-lg text-neutral-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                        title="Excluir cupom"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        loading={deleting}
        destructive
        title="Excluir cupom"
        description={`Deseja excluir o cupom ${deleteTarget?.code || ''}?`}
        confirmLabel="Excluir"
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
