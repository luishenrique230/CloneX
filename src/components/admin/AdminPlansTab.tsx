import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import type { AdminPlanRecord } from '../../shared/admin';
import { adminFetch, formatBRL, formatInt } from './adminApi';
import { AdminWarningsBanner } from './AdminWarningsBanner';
import { ConfirmModal } from './ConfirmModal';

interface AdminPlansTabProps {
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  refreshSignal: number;
}

const EMPTY_PLAN: AdminPlanRecord = {
  id: '',
  name: '',
  tagline: '',
  priceMonthlyBRL: 49.9,
  contactOnly: false,
  ctaLabel: '',
  badgeLabel: '',
  maxProjects: 5,
  maxPublishedSites: 0,
  maxClonesPerDay: 25,
  aiCreditsLimit: 0,
  storageLimitMB: 100,
  allowCloning: true,
  allowVisualEditor: true,
  allowCheckoutLinks: true,
  allowHtmlExport: true,
  allowSubdomains: false,
  allowSitePublishing: false,
  allowAiPageCreation: false,
  allowCloudSync: true,
  allowZipExport: true,
  allowCustomCode: true,
  allowPriorityRender: false,
  allowWhiteLabelExport: false,
  allowPrioritySupport: false,
  allowExclusiveSupport: false,
  allowTeamAccess: false,
  active: false,
  highlighted: false,
  features: [],
};

const FEATURE_FLAGS: Array<{ key: keyof AdminPlanRecord; label: string }> = [
  { key: 'active', label: 'Plano ativo para contratação' },
  { key: 'highlighted', label: 'Destacar (Recomendado)' },
  { key: 'contactOnly', label: 'Sob consulta (botão de contato)' },
  { key: 'allowCloning', label: 'Clonar páginas' },
  { key: 'allowVisualEditor', label: 'Edição visual' },
  { key: 'allowCheckoutLinks', label: 'Links de checkout' },
  { key: 'allowHtmlExport', label: 'Exportação HTML' },
  { key: 'allowZipExport', label: 'Exportação ZIP' },
  { key: 'allowAiPageCreation', label: 'Criação de páginas com IA' },
  { key: 'allowSitePublishing', label: 'Publicação de sites' },
  { key: 'allowSubdomains', label: 'Subdomínios inclusos' },
  { key: 'allowPrioritySupport', label: 'Suporte prioritário' },
  { key: 'allowExclusiveSupport', label: 'Atendimento exclusivo' },
  { key: 'allowPriorityRender', label: 'Renderização JS' },
  { key: 'allowWhiteLabelExport', label: 'Exportação white-label' },
  { key: 'allowTeamAccess', label: 'Acesso em equipe' },
];

export function AdminPlansTab({ getIdToken, refreshSignal }: AdminPlansTabProps) {
  const [plans, setPlans] = useState<AdminPlanRecord[]>([]);
  const [storedCount, setStoredCount] = useState(0);
  const [subscriptionsEnabled, setSubscriptionsEnabled] = useState(false);
  const [trialAccessCount, setTrialAccessCount] = useState(0);
  const [togglingMode, setTogglingMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [permissionDenied, setPermissionDenied] = useState(false);

  const [editing, setEditing] = useState<AdminPlanRecord | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [featuresText, setFeaturesText] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminPlanRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await adminFetch<{
        plans: AdminPlanRecord[];
        storedCount: number;
        subscriptionsEnabled?: boolean;
        trialAccessCount?: number;
        warnings?: string[];
        permissionDenied?: boolean;
      }>(getIdToken, '/api/admin/plans');
      setPlans(res.plans);
      setStoredCount(res.storedCount);
      setSubscriptionsEnabled(Boolean(res.subscriptionsEnabled));
      setTrialAccessCount(res.trialAccessCount || 0);
      setWarnings(res.warnings || []);
      setPermissionDenied(Boolean(res.permissionDenied));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar planos.');
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const handleToggleSubscriptions = async () => {
    setTogglingMode(true);
    setError('');
    setNotice('');
    const nextValue = !subscriptionsEnabled;
    try {
      await adminFetch(getIdToken, '/api/admin/settings/general', {
        method: 'PATCH',
        body: JSON.stringify({ subscriptionsEnabled: nextValue }),
      });
      setSubscriptionsEnabled(nextValue);
      setNotice(
        nextValue
          ? 'Sistema de assinaturas ATIVADO. Limites e cobranças agora são validados no backend.'
          : 'Sistema de assinaturas DESATIVADO. Plataforma em modo de testes (webhooks bloqueados).',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao alterar exigência de assinatura.');
    } finally {
      setTogglingMode(false);
    }
  };

  const openNew = () => {
    setIsNew(true);
    setEditing({ ...EMPTY_PLAN });
    setFeaturesText('Clonar páginas\nEdição visual de páginas\nExportação de arquivos HTML');
  };

  const openEdit = (plan: AdminPlanRecord) => {
    setIsNew(false);
    setEditing({ ...plan });
    setFeaturesText((plan.features || []).join('\n'));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setError('');
    setNotice('');
    const payload = {
      ...editing,
      features: featuresText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    };
    try {
      if (isNew) {
        await adminFetch(getIdToken, '/api/admin/plans', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice(`Plano "${editing.name}" criado no Firestore.`);
      } else {
        await adminFetch(getIdToken, `/api/admin/plans/${encodeURIComponent(editing.id)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setNotice(`Plano "${editing.name}" atualizado.`);
      }
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar plano.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    try {
      await adminFetch(getIdToken, `/api/admin/plans/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
      });
      setNotice(`Plano "${deleteTarget.name}" excluído.`);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir plano.');
    } finally {
      setDeleting(false);
    }
  };

  const limitLabel = (v: number, suffix = '') =>
    v === -1 ? 'Personalizado' : suffix ? `${v} ${suffix}` : String(v);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display font-bold text-2xl tracking-[-0.02em] text-neutral-950 dark:text-neutral-50">
            Planos e assinaturas
          </h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Configure Standard, Pro e Enterprise, créditos independentes de IA e exigência de assinatura.
            {storedCount === 0 && !loading
              ? ' Exibindo estrutura padrão (todos desativados) até salvar uma alteração.'
              : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white hover:bg-neutral-800 dark:bg-neutral-50 dark:text-neutral-950 dark:hover:bg-neutral-200 whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5" />
          Novo plano
        </button>
      </div>

      {/* Global Subscription Toggle */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
              Sistema de assinaturas e cobrança
            </h3>
            <span
              className={`text-xs font-medium ${
                subscriptionsEnabled
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {subscriptionsEnabled ? 'Ativo (exigindo plano)' : 'Desativado (modo de testes)'}
            </span>
          </div>
          <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
            {subscriptionsEnabled
              ? 'Limites de projetos, créditos de IA e funcionalidades são validados pelo backend conforme o plano contratado.'
              : 'Nenhum pagamento ou variável PAYMENT_WEBHOOK_SECRET é exigido. Usuários sem plano ficam marcados como Acesso de teste.'}
          </p>
          <p className="text-xs text-neutral-500 inline-flex items-center gap-1.5 pt-1">
            <Users className="w-3.5 h-3.5" />
            <span className="tabular-nums">
              {formatInt(trialAccessCount)} {trialAccessCount === 1 ? 'usuário em acesso de teste' : 'usuários em acesso de teste'}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleToggleSubscriptions()}
          disabled={togglingMode}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            subscriptionsEnabled
              ? 'border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-900'
              : 'bg-neutral-950 text-white hover:bg-neutral-800 dark:bg-neutral-50 dark:text-neutral-950 dark:hover:bg-neutral-200'
          }`}
        >
          {togglingMode && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {subscriptionsEnabled ? 'Desativar exigência' : 'Ativar assinaturas'}
        </button>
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

      {loading && plans.length === 0 ? (
        <div className="py-12 flex items-center justify-center text-sm text-neutral-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Carregando planos...
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {plans.map((p) => (
            <div
              key={p.id}
              className={`rounded-xl border p-5 flex flex-col justify-between gap-5 ${
                p.highlighted
                  ? 'border-neutral-950 dark:border-neutral-200 bg-white dark:bg-neutral-950'
                  : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-display font-bold text-lg text-neutral-950 dark:text-neutral-50">
                        {p.name}
                      </h3>
                      {p.highlighted && p.badgeLabel && (
                        <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950">
                          {p.badgeLabel}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-mono text-neutral-500">
                      {p.id} · {formatInt(p.subscriberCount || 0)}{' '}
                      {(p.subscriberCount || 0) === 1 ? 'assinante' : 'assinantes'}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      p.active ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-400'
                    }`}
                  >
                    {p.active ? 'Ativo' : 'Desativado'}
                  </span>
                </div>

                <p className="font-mono font-bold text-2xl tabular-nums text-neutral-950 dark:text-neutral-50">
                  {p.contactOnly ? 'Sob consulta' : formatBRL(p.priceMonthlyBRL)}
                  {!p.contactOnly && (
                    <span className="text-xs font-sans font-normal text-neutral-500">/mês</span>
                  )}
                </p>

                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  {p.tagline || 'Sem descrição'}
                </p>

                <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5 text-xs text-neutral-700 dark:text-neutral-300 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Projetos</span>
                    <span className="font-mono">{limitLabel(p.maxProjects)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Sites publicados</span>
                    <span className="font-mono">{limitLabel(p.maxPublishedSites)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Créditos de IA / mês</span>
                    <span className="font-mono">{limitLabel(p.aiCreditsLimit)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Armazenamento</span>
                    <span className="font-mono">{limitLabel(p.storageLimitMB, 'MB')}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Criação com IA</span>
                    <span>{p.allowAiPageCreation ? 'Sim' : 'Não'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Subdomínios</span>
                    <span>{p.allowSubdomains ? 'Sim' : 'Não'}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => openEdit(p)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-900"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Editar
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(p)}
                  title="Excluir plano"
                  className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-red-600 hover:border-red-300 dark:hover:border-red-900"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !saving) setEditing(null);
          }}
        >
          <form
            onSubmit={(e) => void handleSave(e)}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-lg text-neutral-950 dark:text-neutral-50">
                {isNew ? 'Criar novo plano' : `Editar plano: ${editing.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg text-neutral-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Nome do plano</span>
                <input
                  type="text"
                  required
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Identificador (slug)</span>
                <input
                  type="text"
                  disabled={!isNew}
                  value={editing.id}
                  onChange={(e) => setEditing({ ...editing, id: e.target.value })}
                  placeholder="ex: custom_plus"
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 disabled:opacity-60"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300 sm:col-span-2">
                <span>Descrição curta</span>
                <input
                  type="text"
                  value={editing.tagline}
                  onChange={(e) => setEditing({ ...editing, tagline: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Preço mensal (R$)</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  disabled={Boolean(editing.contactOnly)}
                  value={editing.contactOnly ? 0 : editing.priceMonthlyBRL}
                  onChange={(e) => setEditing({ ...editing, priceMonthlyBRL: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 disabled:opacity-60"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Texto do botão</span>
                <input
                  type="text"
                  placeholder={editing.contactOnly ? 'Entrar em contato' : `Assinar ${editing.name}`}
                  value={editing.ctaLabel || ''}
                  onChange={(e) => setEditing({ ...editing, ctaLabel: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Selo de destaque (opcional)</span>
                <input
                  type="text"
                  placeholder="Ex: Recomendado"
                  value={editing.badgeLabel || ''}
                  onChange={(e) => setEditing({ ...editing, badgeLabel: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Limite de projetos (-1 = personalizado)</span>
                <input
                  type="number"
                  min={-1}
                  value={editing.maxProjects}
                  onChange={(e) => setEditing({ ...editing, maxProjects: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Sites publicados (-1 = personalizado)</span>
                <input
                  type="number"
                  min={-1}
                  value={editing.maxPublishedSites}
                  onChange={(e) => setEditing({ ...editing, maxPublishedSites: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Créditos de IA/mês (-1 = personalizado)</span>
                <input
                  type="number"
                  min={-1}
                  value={editing.aiCreditsLimit}
                  onChange={(e) => setEditing({ ...editing, aiCreditsLimit: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Armazenamento em MB (-1 = personalizado)</span>
                <input
                  type="number"
                  min={-1}
                  value={editing.storageLimitMB}
                  onChange={(e) => setEditing({ ...editing, storageLimitMB: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Clonagens por dia (-1 = ilimitado)</span>
                <input
                  type="number"
                  min={-1}
                  value={editing.maxClonesPerDay}
                  onChange={(e) => setEditing({ ...editing, maxClonesPerDay: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs pt-2 border-t border-neutral-200 dark:border-neutral-800">
              {FEATURE_FLAGS.map((item) => (
                <label
                  key={item.key}
                  className="inline-flex items-center gap-2 cursor-pointer text-neutral-700 dark:text-neutral-300"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(editing[item.key])}
                    onChange={(e) => setEditing({ ...editing, [item.key]: e.target.checked })}
                    className="rounded border-neutral-300"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>

            <label className="block space-y-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
              <span>Lista de benefícios exibida no card (um por linha)</span>
              <textarea
                rows={5}
                value={featuresText}
                onChange={(e) => setFeaturesText(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
              />
            </label>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Salvar plano
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        loading={deleting}
        destructive
        title="Excluir plano"
        description={`Remover o plano "${deleteTarget?.name || ''}" do banco de dados?`}
        confirmLabel="Excluir"
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
