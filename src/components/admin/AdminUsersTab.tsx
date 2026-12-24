import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  KeyRound,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { AdminPlanRecord, AdminUserRow } from '../../shared/admin';
import { adminFetch, formatBRL, formatDateTime, formatInt } from './adminApi';
import { AdminWarningsBanner } from './AdminWarningsBanner';
import { ConfirmModal } from './ConfirmModal';

interface AdminUsersTabProps {
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  refreshSignal: number;
}

const PAGE_SIZE = 12;

export function AdminUsersTab({ getIdToken, refreshSignal }: AdminUsersTabProps) {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [plans, setPlans] = useState<AdminPlanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [authSyncAvailable, setAuthSyncAvailable] = useState(false);
  const [authUsersCount, setAuthUsersCount] = useState(0);
  const [firestoreUsersCount, setFirestoreUsersCount] = useState(0);
  const [syncingAuth, setSyncingAuth] = useState(false);

  const [search, setSearch] = useState('');
  const [planFilter, setPlanFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<AdminUserRow | null>(null);
  const [editPlan, setEditPlan] = useState('trial');
  const [editStatus, setEditStatus] = useState<AdminUserRow['planStatus']>('trial_access');
  const [editGrantDays, setEditGrantDays] = useState('0');
  const [editAddCredits, setEditAddCredits] = useState('0');
  const [editSuspendedReason, setEditSuspendedReason] = useState('');
  const [editCustomPrice, setEditCustomPrice] = useState('');
  const [editCustomProjects, setEditCustomProjects] = useState('');
  const [editCustomPublished, setEditCustomPublished] = useState('');
  const [editCustomStorageMB, setEditCustomStorageMB] = useState('');
  const [editCustomAiCredits, setEditCustomAiCredits] = useState('');
  const [editCustomNotes, setEditCustomNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [confirmState, setConfirmState] = useState<{
    kind: 'suspend' | 'reactivate' | 'revoke' | 'delete';
    user: AdminUserRow;
  } | null>(null);
  const [acting, setActing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await adminFetch<{
        users: AdminUserRow[];
        plans: AdminPlanRecord[];
        warnings?: string[];
        permissionDenied?: boolean;
        authSyncAvailable?: boolean;
        authUsersCount?: number;
        firestoreUsersCount?: number;
      }>(getIdToken, '/api/admin/users');
      setUsers(res.users);
      setPlans(res.plans);
      setWarnings(res.warnings || []);
      setPermissionDenied(Boolean(res.permissionDenied));
      setAuthSyncAvailable(Boolean(res.authSyncAvailable));
      setAuthUsersCount(res.authUsersCount || 0);
      setFirestoreUsersCount(res.firestoreUsersCount ?? res.users.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao listar usuários.');
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  const handleSyncAuth = async () => {
    setSyncingAuth(true);
    setError('');
    setNotice('');
    try {
      const res = await adminFetch<{
        ok: boolean;
        created: number;
        totalAuthUsers: number;
        totalFirestoreUsers: number;
      }>(getIdToken, '/api/admin/users/sync-auth', { method: 'POST' });
      setNotice(
        `Sincronização concluída: ${res.created} perfis importados do Firebase Auth (${res.totalFirestoreUsers} no Firestore / ${res.totalAuthUsers} no Auth).`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao sincronizar usuários do Firebase Auth.');
    } finally {
      setSyncingAuth(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (planFilter === 'trial' && !u.isTrialAccess && u.plan !== 'trial') return false;
      if (planFilter !== 'all' && planFilter !== 'trial' && u.plan !== planFilter) return false;
      if (statusFilter === 'suspended' && !u.suspended) return false;
      if (statusFilter === 'active' && u.suspended) return false;
      if (statusFilter === 'trial_access' && !u.isTrialAccess) return false;
      if (statusFilter === 'canceled' && u.planStatus !== 'canceled') return false;
      if (
        q &&
        !u.displayName.toLowerCase().includes(q) &&
        !u.email.toLowerCase().includes(q) &&
        !u.uid.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [users, search, planFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const rows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const formatStorage = (bytes: number) => {
    if (!bytes || bytes <= 0) return '0 KB';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const openEdit = (u: AdminUserRow) => {
    setEditing(u);
    setEditPlan(u.plan || 'trial');
    setEditStatus(u.planStatus);
    setEditGrantDays('0');
    setEditAddCredits('0');
    setEditSuspendedReason(u.suspendedReason || '');
    setEditCustomPrice(
      u.customLimits?.customPriceBRL !== null && u.customLimits?.customPriceBRL !== undefined
        ? String(u.customLimits.customPriceBRL)
        : '',
    );
    setEditCustomProjects(
      u.customLimits?.maxProjects !== null && u.customLimits?.maxProjects !== undefined
        ? String(u.customLimits.maxProjects)
        : '',
    );
    setEditCustomPublished(
      u.customLimits?.maxPublishedSites !== null && u.customLimits?.maxPublishedSites !== undefined
        ? String(u.customLimits.maxPublishedSites)
        : '',
    );
    setEditCustomStorageMB(
      u.customLimits?.storageLimitMB !== null && u.customLimits?.storageLimitMB !== undefined
        ? String(u.customLimits.storageLimitMB)
        : '',
    );
    setEditCustomAiCredits(
      u.customLimits?.aiCreditsLimit !== null && u.customLimits?.aiCreditsLimit !== undefined
        ? String(u.customLimits.aiCreditsLimit)
        : '',
    );
    setEditCustomNotes(u.customLimits?.notes || '');
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const grantDays = Math.max(0, Number(editGrantDays) || 0);
      const addAiCredits = Number(editAddCredits) || 0;
      const hasCustomLimits =
        editPlan === 'enterprise' ||
        editCustomPrice !== '' ||
        editCustomProjects !== '' ||
        editCustomPublished !== '' ||
        editCustomStorageMB !== '' ||
        editCustomAiCredits !== '' ||
        editCustomNotes.trim() !== '';

      await adminFetch(getIdToken, `/api/admin/users/${encodeURIComponent(editing.uid)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          plan: editPlan,
          planStatus: editPlan === 'trial' ? 'trial_access' : editStatus,
          ...(grantDays > 0 ? { grantDays } : {}),
          ...(addAiCredits !== 0 ? { addAiCredits } : {}),
          suspendedReason: editSuspendedReason,
          ...(hasCustomLimits
            ? {
                customLimits: {
                  customPriceBRL: editCustomPrice === '' ? null : Number(editCustomPrice),
                  maxProjects: editCustomProjects === '' ? null : Number(editCustomProjects),
                  maxPublishedSites: editCustomPublished === '' ? null : Number(editCustomPublished),
                  storageLimitMB: editCustomStorageMB === '' ? null : Number(editCustomStorageMB),
                  aiCreditsLimit: editCustomAiCredits === '' ? null : Number(editCustomAiCredits),
                  notes: editCustomNotes.trim(),
                },
              }
            : {}),
        }),
      });
      setEditing(null);
      setNotice(`Usuário ${editing.email || editing.uid} atualizado.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar usuário.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmedAction = async () => {
    if (!confirmState) return;
    setActing(true);
    setError('');
    setNotice('');
    const { kind, user } = confirmState;
    try {
      if (kind === 'suspend' || kind === 'reactivate') {
        await adminFetch(getIdToken, `/api/admin/users/${encodeURIComponent(user.uid)}`, {
          method: 'PATCH',
          body: JSON.stringify({ suspended: kind === 'suspend' }),
        });
        setNotice(kind === 'suspend' ? 'Conta suspensa com sucesso.' : 'Conta reativada com sucesso.');
      } else if (kind === 'revoke') {
        const res = await adminFetch<{ notice?: string }>(
          getIdToken,
          `/api/admin/users/${encodeURIComponent(user.uid)}/revoke`,
          { method: 'POST' },
        );
        setNotice(res.notice || 'Acessos revogados.');
      } else if (kind === 'delete') {
        const res = await adminFetch<{ notice?: string }>(
          getIdToken,
          `/api/admin/users/${encodeURIComponent(user.uid)}`,
          { method: 'DELETE' },
        );
        setNotice(res.notice || 'Conta removida.');
      }
      setConfirmState(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao executar ação.');
    } finally {
      setActing(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-display font-bold text-2xl tracking-[-0.02em] text-neutral-950 dark:text-neutral-50">
            Gerenciamento de usuários
          </h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            {formatInt(users.length)} contas listadas
            {authSyncAvailable
              ? ` (Firestore: ${formatInt(firestoreUsersCount)} · Auth: ${formatInt(authUsersCount)})`
              : ` (Firestore: ${formatInt(firestoreUsersCount)})`}{' '}
            · Altere planos, créditos de IA, suspenda ou revogue acessos.
          </p>
        </div>

        {authSyncAvailable && (
          <button
            type="button"
            disabled={syncingAuth}
            onClick={() => void handleSyncAuth()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 hover:bg-neutral-50 dark:hover:bg-neutral-900 disabled:opacity-50 whitespace-nowrap self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingAuth ? 'animate-spin' : ''}`} />
            Sincronizar Firebase Auth
          </button>
        )}
      </div>

      <AdminWarningsBanner warnings={warnings} permissionDenied={permissionDenied} />

      {error && (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice('')} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Buscar por nome, e-mail ou Firebase UID..."
            className="w-full pl-9 pr-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-950 dark:text-neutral-50 placeholder:text-neutral-400"
          />
        </div>
        <select
          value={planFilter}
          onChange={(e) => {
            setPlanFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
        >
          <option value="all">Todos os planos</option>
          <option value="trial">Acesso de teste</option>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
        >
          <option value="all">Todos os status</option>
          <option value="trial_access">Acesso de teste</option>
          <option value="active">Ativos</option>
          <option value="suspended">Suspensos</option>
          <option value="canceled">Assinatura cancelada</option>
        </select>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[1040px]">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                <th className="px-4 py-3">Usuário / UID</th>
                <th className="px-4 py-3">Cadastro</th>
                <th className="px-4 py-3">Último acesso</th>
                <th className="px-4 py-3">Plano / Status</th>
                <th className="px-4 py-3 text-right">Projetos / Uso</th>
                <th className="px-4 py-3 text-right">IA (Tokens / Créd.)</th>
                <th className="px-4 py-3 text-right">Total gasto</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-neutral-500">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Carregando usuários...
                    </span>
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-neutral-500">
                    Nenhum usuário encontrado para os filtros aplicados.
                  </td>
                </tr>
              ) : (
                rows.map((u) => (
                  <tr
                    key={u.uid}
                    className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <div className="min-w-0">
                        <p className="font-medium text-neutral-950 dark:text-neutral-50 truncate max-w-[240px]">
                          {u.displayName}
                          {u.isPrimaryAdmin && (
                            <span className="ml-1.5 text-[11px] font-normal text-neutral-500">
                              · Admin principal
                            </span>
                          )}
                          {u.authOnly && (
                            <span className="ml-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                              · Apenas no Auth
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-neutral-600 dark:text-neutral-400 truncate max-w-[240px]">
                          {u.email || '—'}
                        </p>
                        <p className="text-[11px] font-mono text-neutral-400 truncate max-w-[220px]">
                          {u.uid}
                        </p>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-neutral-600 dark:text-neutral-400 tabular-nums whitespace-nowrap">
                      {formatDateTime(u.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-xs text-neutral-600 dark:text-neutral-400 tabular-nums whitespace-nowrap">
                      {formatDateTime(u.lastLoginAt)}
                    </td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">
                      <p className="font-medium text-neutral-900 dark:text-neutral-100">
                        {u.isTrialAccess ? 'Acesso de teste' : u.planName}
                      </p>
                      <p
                        className={
                          u.suspended
                            ? 'text-red-600 dark:text-red-400'
                            : u.planStatus === 'canceled'
                              ? 'text-amber-600 dark:text-amber-400'
                              : u.isTrialAccess || u.planStatus === 'trial_access'
                                ? 'text-neutral-500 dark:text-neutral-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                        }
                      >
                        {u.suspended
                          ? 'Conta suspensa'
                          : u.planStatus === 'trial_access' || u.isTrialAccess
                            ? 'Sem assinatura paga'
                            : u.planStatus === 'active'
                              ? 'Ativo'
                              : u.planStatus === 'trialing'
                                ? 'Cortesia temporária'
                                : u.planStatus === 'past_due'
                                  ? 'Pendente'
                                  : 'Cancelado'}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-neutral-800 dark:text-neutral-200 whitespace-nowrap">
                      <p>{formatInt(u.projectCount)}</p>
                      <p className="text-[11px] text-neutral-500">{formatStorage(u.storageUsedBytes)}</p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-neutral-800 dark:text-neutral-200">
                      {formatInt(u.aiTokensUsed)} / {formatInt(u.aiCredits)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-neutral-950 dark:text-neutral-50 font-medium">
                      {formatBRL(u.totalSpentBRL)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(u)}
                          title="Editar plano e créditos"
                          className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-950 dark:hover:text-neutral-50"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {!u.isPrimaryAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  kind: u.suspended ? 'reactivate' : 'suspend',
                                  user: u,
                                })
                              }
                              title={u.suspended ? 'Reativar conta' : 'Suspender conta'}
                              className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 hover:text-amber-700 dark:hover:text-amber-400"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmState({ kind: 'revoke', user: u })}
                              title="Revogar acessos"
                              className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-950 dark:hover:text-neutral-50"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmState({ kind: 'delete', user: u })}
                              title="Excluir conta"
                              className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs text-neutral-500">
          <span className="tabular-nums">
            Exibindo {rows.length} de {filtered.length} · Página {currentPage} de {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 disabled:opacity-40 hover:bg-neutral-50 dark:hover:bg-neutral-900"
            >
              Anterior
            </button>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 disabled:opacity-40 hover:bg-neutral-50 dark:hover:bg-neutral-900"
            >
              Próxima
            </button>
          </div>
        </div>
      </div>

      {/* Edit User Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !saving) setEditing(null);
          }}
        >
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-display font-bold text-lg text-neutral-950 dark:text-neutral-50">
                  Gerenciar conta e assinatura
                </h3>
                <p className="text-xs text-neutral-500 font-mono truncate max-w-[420px]">
                  {editing.email} · {editing.uid}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Plano atribuído</span>
                <select
                  value={editPlan}
                  onChange={(e) => {
                    const next = e.target.value;
                    setEditPlan(next);
                    if (next === 'trial') setEditStatus('trial_access');
                    else if (editStatus === 'trial_access') setEditStatus('active');
                  }}
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-950 dark:text-neutral-50"
                >
                  <option value="trial">Acesso de teste (sem assinatura)</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Status da assinatura</span>
                <select
                  value={editPlan === 'trial' ? 'trial_access' : editStatus}
                  disabled={editPlan === 'trial'}
                  onChange={(e) => setEditStatus(e.target.value as AdminUserRow['planStatus'])}
                  className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-950 dark:text-neutral-50 disabled:opacity-60"
                >
                  <option value="trial_access">Acesso de teste</option>
                  <option value="active">Ativo (pagante)</option>
                  <option value="trialing">Acesso gratuito temporário</option>
                  <option value="past_due">Pagamento pendente</option>
                  <option value="canceled">Cancelado</option>
                </select>
              </label>

              <label className="space-y-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Liberar acesso temporário por (dias)</span>
                <input
                  type="number"
                  min={0}
                  max={3650}
                  value={editGrantDays}
                  onChange={(e) => setEditGrantDays(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-950 dark:text-neutral-50"
                />
              </label>

              <label className="space-y-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span>Adicionar créditos avulsos de IA</span>
                <input
                  type="number"
                  value={editAddCredits}
                  onChange={(e) => setEditAddCredits(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-950 dark:text-neutral-50"
                />
              </label>
            </div>

            {/* Custom Enterprise overrides */}
            <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 space-y-3">
              <div>
                <h4 className="text-xs font-semibold text-neutral-950 dark:text-neutral-50">
                  Assinatura Enterprise / Limites personalizados
                </h4>
                <p className="text-[11px] text-neutral-500">
                  Opcional. Deixe em branco para seguir o padrão do plano selecionado (-1 = personalizado/ilimitado).
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1 text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                  <span>Preço negociado (R$/mês)</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Ex: 299.90"
                    value={editCustomPrice}
                    onChange={(e) => setEditCustomPrice(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950"
                  />
                </label>
                <label className="space-y-1 text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                  <span>Limite de projetos</span>
                  <input
                    type="number"
                    min={-1}
                    placeholder="Ex: 15"
                    value={editCustomProjects}
                    onChange={(e) => setEditCustomProjects(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950"
                  />
                </label>
                <label className="space-y-1 text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                  <span>Sites publicados</span>
                  <input
                    type="number"
                    min={-1}
                    placeholder="Ex: 30"
                    value={editCustomPublished}
                    onChange={(e) => setEditCustomPublished(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950"
                  />
                </label>
                <label className="space-y-1 text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                  <span>Armazenamento (MB)</span>
                  <input
                    type="number"
                    min={-1}
                    placeholder="Ex: 2048"
                    value={editCustomStorageMB}
                    onChange={(e) => setEditCustomStorageMB(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950"
                  />
                </label>
                <label className="space-y-1 text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                  <span>Créditos de IA / mês</span>
                  <input
                    type="number"
                    min={-1}
                    placeholder="Ex: 2000"
                    value={editCustomAiCredits}
                    onChange={(e) => setEditCustomAiCredits(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950"
                  />
                </label>
                <label className="space-y-1 text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                  <span>Observação comercial</span>
                  <input
                    type="text"
                    placeholder="Contrato anual..."
                    value={editCustomNotes}
                    onChange={(e) => setEditCustomNotes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950"
                  />
                </label>
              </div>
            </div>

            <label className="block space-y-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
              <span>Observação interna / motivo de suspensão</span>
              <input
                type="text"
                value={editSuspendedReason}
                onChange={(e) => setEditSuspendedReason(e.target.value)}
                placeholder="Opcional"
                className="w-full px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-950 dark:text-neutral-50"
              />
            </label>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveEdit()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-950 text-white hover:bg-neutral-800 dark:bg-neutral-50 dark:text-neutral-950 dark:hover:bg-neutral-200"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Salvar alterações
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmState)}
        loading={acting}
        destructive={confirmState?.kind === 'delete' || confirmState?.kind === 'suspend'}
        title={
          confirmState?.kind === 'delete'
            ? 'Excluir conta permanentemente'
            : confirmState?.kind === 'suspend'
              ? 'Suspender conta'
              : confirmState?.kind === 'reactivate'
                ? 'Reativar conta'
                : 'Revogar acessos ativos'
        }
        description={
          confirmState
            ? confirmState.kind === 'delete'
              ? `Todos os projetos e registros de ${confirmState.user.email || confirmState.user.uid} serão removidos permanentemente.`
              : confirmState.kind === 'suspend'
                ? `O usuário ${confirmState.user.email || confirmState.user.uid} será impedido de clonar e acessar recursos protegidos.`
                : confirmState.kind === 'reactivate'
                  ? `A conta de ${confirmState.user.email || confirmState.user.uid} voltará a ter acesso normal.`
                  : `Os tokens de sessão de ${confirmState.user.email || confirmState.user.uid} serão revogados.`
            : ''
        }
        confirmLabel={
          confirmState?.kind === 'delete'
            ? 'Excluir conta'
            : confirmState?.kind === 'suspend'
              ? 'Suspender'
              : confirmState?.kind === 'reactivate'
                ? 'Reativar'
                : 'Revogar sessões'
        }
        onClose={() => setConfirmState(null)}
        onConfirm={() => void handleConfirmedAction()}
      />
    </div>
  );
}
