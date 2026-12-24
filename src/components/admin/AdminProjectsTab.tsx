import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ExternalLink,
  EyeOff,
  Loader2,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { AdminProjectRow } from '../../shared/admin';
import { adminFetch, formatBytes, formatDateTime, formatInt } from './adminApi';
import { AdminWarningsBanner } from './AdminWarningsBanner';
import { ConfirmModal } from './ConfirmModal';

interface AdminProjectsTabProps {
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  refreshSignal: number;
}

const STATUS_TEXT: Record<AdminProjectRow['status'], string> = {
  active: 'Ativo',
  published: 'Publicado',
  suspended: 'Suspenso',
  unpublished: 'Despublicado',
};

export function AdminProjectsTab({ getIdToken, refreshSignal }: AdminProjectsTabProps) {
  const [projects, setProjects] = useState<AdminProjectRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [confirmState, setConfirmState] = useState<{
    kind: 'suspend' | 'unpublish' | 'activate' | 'delete';
    project: AdminProjectRow;
  } | null>(null);
  const [acting, setActing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await adminFetch<{
        projects: AdminProjectRow[];
        warnings?: string[];
        permissionDenied?: boolean;
      }>(getIdToken, '/api/admin/projects');
      setProjects(res.projects);
      setWarnings(res.warnings || []);
      setPermissionDenied(Boolean(res.permissionDenied));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao listar projetos.');
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (
        q &&
        !p.title.toLowerCase().includes(q) &&
        !p.domain.toLowerCase().includes(q) &&
        !p.ownerEmail.toLowerCase().includes(q) &&
        !p.subdomain.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [projects, search, statusFilter]);

  const pageSize = 12;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const handleConfirm = async () => {
    if (!confirmState) return;
    setActing(true);
    setError('');
    setNotice('');
    const { kind, project } = confirmState;
    const base = `/api/admin/projects/${encodeURIComponent(project.ownerId)}/${encodeURIComponent(project.id)}`;
    try {
      if (kind === 'delete') {
        await adminFetch(getIdToken, base, { method: 'DELETE' });
        setNotice(`Projeto "${project.title}" excluído.`);
      } else {
        const nextStatus =
          kind === 'suspend' ? 'suspended' : kind === 'unpublish' ? 'unpublished' : 'active';
        await adminFetch(getIdToken, base, {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus }),
        });
        setNotice(`Status atualizado para "${STATUS_TEXT[nextStatus]}".`);
      }
      setConfirmState(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar projeto.');
    } finally {
      setActing(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 className="font-display font-bold text-2xl tracking-[-0.02em] text-neutral-950 dark:text-neutral-50">
          Gerenciamento de projetos
        </h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          {formatInt(projects.length)} projetos encontrados na plataforma.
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

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Buscar por nome, domínio, subdomínio ou proprietário..."
            className="w-full pl-9 pr-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-950 dark:text-neutral-50"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 rounded-lg text-sm border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"
        >
          <option value="all">Todos os status</option>
          <option value="active">Ativo</option>
          <option value="published">Publicado</option>
          <option value="unpublished">Despublicado</option>
          <option value="suspended">Suspenso</option>
        </select>
      </div>

      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[980px]">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                <th className="px-4 py-3">Projeto / URL</th>
                <th className="px-4 py-3">Proprietário</th>
                <th className="px-4 py-3">Criado / Atualizado</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Subdomínio</th>
                <th className="px-4 py-3 text-right">Armazenamento</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
              {loading && projects.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-neutral-500">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Carregando projetos...
                    </span>
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-neutral-500">
                    Nenhum projeto encontrado.
                  </td>
                </tr>
              ) : (
                rows.map((p) => {
                  const viewUrl = p.publishedUrl || p.sourceUrl;
                  return (
                    <tr key={`${p.ownerId}_${p.id}`} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40">
                      <td className="px-4 py-3">
                        <p className="font-medium text-neutral-950 dark:text-neutral-50 truncate max-w-[260px]">
                          {p.title}
                        </p>
                        <p className="text-xs font-mono text-neutral-500 truncate max-w-[260px]">
                          {p.publishedUrl || p.domain || p.sourceUrl}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-xs text-neutral-900 dark:text-neutral-100">
                          {p.ownerName || 'Usuário'}
                        </p>
                        <p className="text-[11px] text-neutral-500 truncate max-w-[200px]">
                          {p.ownerEmail || p.ownerId}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-neutral-600 dark:text-neutral-400 tabular-nums whitespace-nowrap">
                        <p>{formatDateTime(p.createdAt)}</p>
                        <p className="text-neutral-400">{formatDateTime(p.updatedAt)}</p>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                        <span
                          className={
                            p.status === 'suspended'
                              ? 'text-red-600 dark:text-red-400'
                              : p.status === 'unpublished'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                          }
                        >
                          {STATUS_TEXT[p.status]}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-neutral-600 dark:text-neutral-400">
                        {p.subdomain || '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-neutral-700 dark:text-neutral-300">
                        {formatBytes(p.storageBytes)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {viewUrl && /^https?:\/\//i.test(viewUrl) && (
                            <a
                              href={viewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Abrir URL"
                              className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                kind: p.status === 'suspended' ? 'activate' : 'suspend',
                                project: p,
                              })
                            }
                            title={p.status === 'suspended' ? 'Reativar projeto' : 'Suspender projeto'}
                            className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 hover:text-amber-700"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmState({ kind: 'unpublish', project: p })}
                            title="Despublicar"
                            className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmState({ kind: 'delete', project: p })}
                            title="Excluir projeto"
                            className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs text-neutral-500">
          <span className="tabular-nums">
            Exibindo {rows.length} de {filtered.length} · Página {currentPage} de {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 disabled:opacity-40"
            >
              Anterior
            </button>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 disabled:opacity-40"
            >
              Próxima
            </button>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(confirmState)}
        loading={acting}
        destructive={confirmState?.kind === 'delete' || confirmState?.kind === 'suspend'}
        title={
          confirmState?.kind === 'delete'
            ? 'Excluir projeto'
            : confirmState?.kind === 'suspend'
              ? 'Suspender projeto'
              : confirmState?.kind === 'unpublish'
                ? 'Despublicar projeto'
                : 'Reativar projeto'
        }
        description={`Confirmar ação para "${confirmState?.project.title || ''}"?`}
        confirmLabel={
          confirmState?.kind === 'delete'
            ? 'Excluir'
            : confirmState?.kind === 'suspend'
              ? 'Suspender'
              : confirmState?.kind === 'unpublish'
                ? 'Despublicar'
                : 'Reativar'
        }
        onClose={() => setConfirmState(null)}
        onConfirm={() => void handleConfirm()}
      />
    </div>
  );
}
