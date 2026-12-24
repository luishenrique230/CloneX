import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AdminAuditLog,
  AdminAuthorizedRecord,
  AdminDiagnosticsData,
  AdminErrorLog,
  AdminGeneralSettings,
  AdminIntegrationsSettings,
} from '../../shared/admin';
import { adminFetch, formatDateTime } from './adminApi';
import { AdminWarningsBanner } from './AdminWarningsBanner';
import { ConfirmModal } from './ConfirmModal';

interface AdminSettingsTabProps {
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  refreshSignal: number;
  diagnostics?: AdminDiagnosticsData | null;
  diagnosticsLoading?: boolean;
  onRefreshDiagnostics?: () => void;
}

export function AdminSettingsTab({
  getIdToken,
  refreshSignal,
  diagnostics,
  diagnosticsLoading,
  onRefreshDiagnostics,
}: AdminSettingsTabProps) {
  const [general, setGeneral] = useState<AdminGeneralSettings | null>(null);
  const [integrations, setIntegrations] = useState<AdminIntegrationsSettings | null>(null);
  const [admins, setAdmins] = useState<AdminAuthorizedRecord[]>([]);
  const [errorLogs, setErrorLogs] = useState<AdminErrorLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingGeneral, setSavingGeneral] = useState(false);
  const [savingInt, setSavingInt] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [permissionDenied, setPermissionDenied] = useState(false);

  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [addingAdmin, setAddingAdmin] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<AdminAuthorizedRecord | null>(null);
  const [removingAdmin, setRemovingAdmin] = useState(false);

  const [logTab, setLogTab] = useState<'audit' | 'errors'>('audit');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [settingsRes, logsRes] = await Promise.all([
        adminFetch<{
          general: AdminGeneralSettings;
          integrations: AdminIntegrationsSettings;
          admins: AdminAuthorizedRecord[];
          warnings?: string[];
          permissionDenied?: boolean;
        }>(getIdToken, '/api/admin/settings'),
        adminFetch<{
          errorLogs: AdminErrorLog[];
          auditLogs: AdminAuditLog[];
          warnings?: string[];
          permissionDenied?: boolean;
        }>(getIdToken, '/api/admin/logs'),
      ]);
      setGeneral(settingsRes.general);
      setIntegrations(settingsRes.integrations);
      setAdmins(settingsRes.admins);
      setErrorLogs(logsRes.errorLogs);
      setAuditLogs(logsRes.auditLogs);
      setWarnings(Array.from(new Set([...(settingsRes.warnings || []), ...(logsRes.warnings || [])])));
      setPermissionDenied(Boolean(settingsRes.permissionDenied || logsRes.permissionDenied));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar configurações.');
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const handleSaveGeneral = async (e: FormEvent) => {
    e.preventDefault();
    if (!general) return;
    setSavingGeneral(true);
    setError('');
    setNotice('');
    try {
      await adminFetch(getIdToken, '/api/admin/settings/general', {
        method: 'PATCH',
        body: JSON.stringify(general),
      });
      setNotice('Configurações gerais salvas.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configurações gerais.');
    } finally {
      setSavingGeneral(false);
    }
  };

  const handleSaveIntegrations = async (e: FormEvent) => {
    e.preventDefault();
    if (!integrations) return;
    setSavingInt(true);
    setError('');
    setNotice('');
    try {
      await adminFetch(getIdToken, '/api/admin/settings/integrations', {
        method: 'PATCH',
        body: JSON.stringify(integrations),
      });
      setNotice('Integrações atualizadas.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar integrações.');
    } finally {
      setSavingInt(false);
    }
  };

  const handleAddAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setAddingAdmin(true);
    setError('');
    setNotice('');
    try {
      const res = await adminFetch<{ notice?: string }>(getIdToken, '/api/admin/admins', {
        method: 'POST',
        body: JSON.stringify({
          uid: newAdminUid.trim(),
          email: newAdminEmail.trim(),
          displayName: newAdminName.trim(),
        }),
      });
      setNewAdminUid('');
      setNewAdminEmail('');
      setNewAdminName('');
      setNotice(res.notice || 'Administrador adicionado.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao adicionar administrador.');
    } finally {
      setAddingAdmin(false);
    }
  };

  const handleRemoveAdmin = async () => {
    if (!removeTarget) return;
    setRemovingAdmin(true);
    try {
      await adminFetch(getIdToken, `/api/admin/admins/${encodeURIComponent(removeTarget.uid)}`, {
        method: 'DELETE',
      });
      setRemoveTarget(null);
      setNotice('Permissão administrativa revogada.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover administrador.');
    } finally {
      setRemovingAdmin(false);
    }
  };

  if (loading && !general) {
    return (
      <div className="py-12 flex items-center justify-center text-sm text-neutral-500 gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        Carregando configurações...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="font-display font-bold text-2xl tracking-[-0.02em] text-neutral-950 dark:text-neutral-50">
          Configurações gerais
        </h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Modo de manutenção, cadastros, recursos, integrações, administradores e auditoria.
        </p>
      </div>

      <AdminWarningsBanner warnings={warnings} permissionDenied={permissionDenied} />

      {/* Real-time Firebase Integration Diagnostics */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
              Diagnóstico de integrações Firebase
            </h3>
            <p className="text-xs text-neutral-500">
              Status real de leitura nas coleções do Firestore ({diagnostics?.projectId || 'clonex-45988'}) e credenciais do servidor.
            </p>
          </div>
          {onRefreshDiagnostics && (
            <button
              type="button"
              disabled={diagnosticsLoading}
              onClick={onRefreshDiagnostics}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-900 disabled:opacity-50 self-start sm:self-auto whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${diagnosticsLoading ? 'animate-spin' : ''}`} />
              Testar novamente
            </button>
          )}
        </div>

        {diagnostics ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 space-y-0.5">
                <p className="text-neutral-500">Firestore Admin Rules</p>
                <p className={diagnostics.rulesPublishRequired ? 'font-semibold text-red-600 dark:text-red-400' : 'font-semibold text-emerald-600 dark:text-emerald-400'}>
                  {diagnostics.rulesPublishRequired
                    ? `${diagnostics.deniedCollections.length} bloqueadas (publicar regras)`
                    : 'Todas acessíveis'}
                </p>
              </div>
              <div className="p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 space-y-0.5">
                <p className="text-neutral-500">Firebase Auth Admin SDK</p>
                {(() => {
                  const status = diagnostics.serviceAccountStatus;
                  if (diagnostics.hasServiceAccount) {
                    const baseLabel =
                      status === 'google_adc'
                        ? `Ativo via ADC (${diagnostics.authUsersCount} contas)`
                        : `Ativo (${diagnostics.authUsersCount} contas)`;
                    return (
                      <>
                        <p className="font-semibold text-emerald-600 dark:text-emerald-400">
                          {baseLabel}
                        </p>
                        {diagnostics.serviceAccountProjectMatch === false && (
                          <p className="text-[11px] text-amber-600 dark:text-amber-400">
                            Atenção: project_id da credencial difere de {diagnostics.projectId}.
                          </p>
                        )}
                      </>
                    );
                  }
                  const statusLabel =
                    status === 'invalid_json'
                      ? 'JSON inválido em FIREBASE_SERVICE_ACCOUNT_JSON'
                      : status === 'missing_fields'
                        ? 'Faltando client_email ou private_key'
                        : status === 'init_error'
                          ? 'Falha ao inicializar credencial Admin'
                          : 'Variável não encontrada no servidor';
                  return (
                    <p className="font-semibold text-amber-600 dark:text-amber-400">
                      {statusLabel}
                    </p>
                  );
                })()}
              </div>
              <div className="p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 space-y-0.5">
                <p className="text-neutral-500">Usuários no Firestore</p>
                <p className="font-mono font-semibold text-neutral-950 dark:text-neutral-50">
                  {diagnostics.firestoreUsersCount} documentos em /users
                </p>
              </div>
            </div>

            <div className="overflow-x-auto border border-neutral-200 dark:border-neutral-800 rounded-lg">
              <table className="w-full text-left text-xs min-w-[560px]">
                <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500">
                  <tr>
                    <th className="px-3 py-2">Coleção / Documento</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Itens lidos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {diagnostics.checks.map((c) => (
                    <tr key={c.name}>
                      <td className="px-3 py-2">
                        <p className="font-medium text-neutral-900 dark:text-neutral-100">{c.label}</p>
                        {c.message && (
                          <p className="text-[11px] text-neutral-500 mt-0.5">{c.message}</p>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {c.status === 'ok' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            OK
                          </span>
                        ) : c.status === 'permission_denied' ? (
                          <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            PERMISSION_DENIED
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                            <AlertCircle className="w-3.5 h-3.5" />
                            Erro
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-neutral-700 dark:text-neutral-300">
                        {c.status === 'ok' ? c.count : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <p className="text-xs text-neutral-500">
            {diagnosticsLoading ? 'Verificando acesso ao Firebase...' : 'Diagnóstico ainda não carregado.'}
          </p>
        )}
      </div>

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

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* General */}
        {general && (
          <form
            onSubmit={(e) => void handleSaveGeneral(e)}
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4"
          >
            <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
              Operação e funcionalidades
            </h3>

            <label className="flex items-start justify-between gap-4 py-2 border-b border-neutral-200 dark:border-neutral-800 text-sm cursor-pointer">
              <div>
                <p className="font-medium text-neutral-950 dark:text-neutral-50">
                  Ativar sistema de assinaturas e cobrança
                </p>
                <p className="text-xs text-neutral-500">
                  Enquanto desativado, nenhum pagamento ou limite de plano é exigido.
                </p>
              </div>
              <input
                type="checkbox"
                checked={general.subscriptionsEnabled}
                onChange={(e) =>
                  setGeneral({ ...general, subscriptionsEnabled: e.target.checked })
                }
                className="mt-1"
              />
            </label>

            <label className="flex items-center justify-between gap-4 py-1 text-sm cursor-pointer">
              <span>Modo de manutenção</span>
              <input
                type="checkbox"
                checked={general.maintenanceMode}
                onChange={(e) => setGeneral({ ...general, maintenanceMode: e.target.checked })}
              />
            </label>

            <label className="block space-y-1 text-xs font-medium text-neutral-600 dark:text-neutral-400">
              <span>Mensagem de manutenção</span>
              <input
                type="text"
                value={general.maintenanceMessage}
                onChange={(e) => setGeneral({ ...general, maintenanceMessage: e.target.value })}
                className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-950 dark:text-neutral-50"
              />
            </label>

            <label className="flex items-center justify-between gap-4 py-1 text-sm cursor-pointer">
              <span>Desabilitar novos cadastros</span>
              <input
                type="checkbox"
                checked={general.signupsDisabled}
                onChange={(e) => setGeneral({ ...general, signupsDisabled: e.target.checked })}
              />
            </label>

            <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-sm">
              {[
                { key: 'allowCloning', label: 'Clonagem de páginas' },
                { key: 'allowExports', label: 'Exportação HTML/ZIP' },
                { key: 'allowAiTools', label: 'Recursos de IA' },
                { key: 'allowSupportTickets', label: 'Abertura de chamados de suporte' },
                { key: 'allowSubdomains', label: 'Subdomínios publicados' },
              ].map((item) => (
                <label key={item.key} className="flex items-center justify-between gap-4 cursor-pointer">
                  <span className="text-neutral-700 dark:text-neutral-300">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={general.features[item.key as keyof AdminGeneralSettings['features']]}
                    onChange={(e) =>
                      setGeneral({
                        ...general,
                        features: { ...general.features, [item.key]: e.target.checked },
                      })
                    }
                  />
                </label>
              ))}
            </div>

            <button
              type="submit"
              disabled={savingGeneral}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950"
            >
              {savingGeneral ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Salvar alterações
            </button>
          </form>
        )}

        {/* Integrations */}
        {integrations && (
          <form
            onSubmit={(e) => void handleSaveIntegrations(e)}
            className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4"
          >
            <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
              Integrações e gateway
            </h3>

            <label className="block space-y-1 text-xs font-medium text-neutral-600 dark:text-neutral-400">
              <span>Nome do gateway de pagamento</span>
              <input
                type="text"
                value={integrations.paymentGatewayName}
                onChange={(e) => setIntegrations({ ...integrations, paymentGatewayName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-950 dark:text-neutral-50"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-xs font-medium text-neutral-600 dark:text-neutral-400">
                <span>Taxa percentual (%)</span>
                <input
                  type="number"
                  step="0.01"
                  value={integrations.gatewayFeePercent}
                  onChange={(e) =>
                    setIntegrations({ ...integrations, gatewayFeePercent: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-neutral-600 dark:text-neutral-400">
                <span>Taxa fixa (R$)</span>
                <input
                  type="number"
                  step="0.01"
                  value={integrations.gatewayFixedFeeBRL}
                  onChange={(e) =>
                    setIntegrations({ ...integrations, gatewayFixedFeeBRL: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs font-medium text-neutral-600 dark:text-neutral-400">
              <span>E-mail de suporte</span>
              <input
                type="email"
                value={integrations.supportEmail}
                onChange={(e) => setIntegrations({ ...integrations, supportEmail: e.target.value })}
                className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
              />
            </label>

            <label className="block space-y-1 text-xs font-medium text-neutral-600 dark:text-neutral-400">
              <span>Modelo de IA padrão</span>
              <input
                type="text"
                value={integrations.aiDefaultModel}
                onChange={(e) => setIntegrations({ ...integrations, aiDefaultModel: e.target.value })}
                className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
              />
            </label>

            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <span>Aceitar webhooks de pagamento</span>
              <input
                type="checkbox"
                checked={integrations.webhookEnabled}
                onChange={(e) => setIntegrations({ ...integrations, webhookEnabled: e.target.checked })}
              />
            </label>

            <p className="text-xs text-neutral-500">
              Segredo do webhook (server-side):{' '}
              <strong
                className={
                  !general?.subscriptionsEnabled
                    ? 'text-neutral-600 dark:text-neutral-400'
                    : integrations.webhookConfigured
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                }
              >
                {!general?.subscriptionsEnabled
                  ? 'Opcional enquanto assinaturas estiverem desativadas'
                  : integrations.webhookConfigured
                    ? 'Configurado via PAYMENT_WEBHOOK_SECRET'
                    : 'Não configurado'}
              </strong>
            </p>

            <button
              type="submit"
              disabled={savingInt}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950"
            >
              {savingInt ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Salvar integrações
            </button>
          </form>
        )}
      </div>

      {/* Authorized Admins */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4">
        <div>
          <h3 className="font-display font-semibold text-base text-neutral-950 dark:text-neutral-50">
            Administradores autorizados
          </h3>
          <p className="text-xs text-neutral-500">
            Validados no backend via Custom Claims, UID principal ou coleção /admins.
          </p>
        </div>

        <form onSubmit={(e) => void handleAddAdmin(e)} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input
            type="text"
            required
            value={newAdminUid}
            onChange={(e) => setNewAdminUid(e.target.value)}
            placeholder="Firebase UID"
            className="px-3 py-2 rounded-lg text-xs font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
          />
          <input
            type="email"
            value={newAdminEmail}
            onChange={(e) => setNewAdminEmail(e.target.value)}
            placeholder="E-mail"
            className="px-3 py-2 rounded-lg text-xs border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
          />
          <input
            type="text"
            value={newAdminName}
            onChange={(e) => setNewAdminName(e.target.value)}
            placeholder="Nome"
            className="px-3 py-2 rounded-lg text-xs border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
          />
          <button
            type="submit"
            disabled={addingAdmin}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950"
          >
            {addingAdmin ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Autorizar admin
          </button>
        </form>

        <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {admins.map((a) => (
            <div key={a.uid} className="py-3 flex items-center justify-between gap-4 text-xs">
              <div className="min-w-0">
                <p className="font-medium text-neutral-950 dark:text-neutral-50">
                  {a.displayName} {a.isPrimary ? '· Principal' : ''}
                </p>
                <p className="text-neutral-500 font-mono truncate">
                  {a.uid} {a.email ? `· ${a.email}` : ''}
                </p>
              </div>
              {!a.isPrimary && (
                <button
                  type="button"
                  onClick={() => setRemoveTarget(a)}
                  className="p-1.5 rounded-lg text-neutral-500 hover:text-red-600"
                  title="Remover administrador"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Audit & Error Logs */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 overflow-hidden">
        <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLogTab('audit')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
              logTab === 'audit'
                ? 'bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900'
            }`}
          >
            Auditoria administrativa ({auditLogs.length})
          </button>
          <button
            type="button"
            onClick={() => setLogTab('errors')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
              logTab === 'errors'
                ? 'bg-neutral-950 text-white dark:bg-neutral-50 dark:text-neutral-950'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900'
            }`}
          >
            Registros de erros ({errorLogs.length})
          </button>
        </div>

        <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
          {logTab === 'audit' ? (
            <table className="w-full text-left text-xs min-w-[740px]">
              <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500">
                <tr>
                  <th className="px-4 py-2.5">Data</th>
                  <th className="px-4 py-2.5">Admin</th>
                  <th className="px-4 py-2.5">Ação</th>
                  <th className="px-4 py-2.5">Alvo</th>
                  <th className="px-4 py-2.5">Resumo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-neutral-500">
                      Nenhuma ação registrada ainda.
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5 tabular-nums whitespace-nowrap">{formatDateTime(l.createdAt)}</td>
                      <td className="px-4 py-2.5">{l.actorEmail || l.actorUid}</td>
                      <td className="px-4 py-2.5 font-mono">{l.action}</td>
                      <td className="px-4 py-2.5 font-mono text-neutral-500">{l.targetId}</td>
                      <td className="px-4 py-2.5">{l.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs min-w-[700px]">
              <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500">
                <tr>
                  <th className="px-4 py-2.5">Data</th>
                  <th className="px-4 py-2.5">Origem</th>
                  <th className="px-4 py-2.5">Nível</th>
                  <th className="px-4 py-2.5">Mensagem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {errorLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-neutral-500">
                      Nenhum erro registrado.
                    </td>
                  </tr>
                ) : (
                  errorLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5 tabular-nums whitespace-nowrap">{formatDateTime(l.createdAt)}</td>
                      <td className="px-4 py-2.5 font-mono">{l.source}</td>
                      <td className={`px-4 py-2.5 ${l.level === 'error' ? 'text-red-600' : 'text-amber-600'}`}>
                        {l.level}
                      </td>
                      <td className="px-4 py-2.5">{l.message}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(removeTarget)}
        loading={removingAdmin}
        destructive
        title="Revogar administrador"
        description={`Remover permissões administrativas de ${removeTarget?.email || removeTarget?.uid || ''}?`}
        confirmLabel="Revogar"
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => void handleRemoveAdmin()}
      />
    </div>
  );
}
