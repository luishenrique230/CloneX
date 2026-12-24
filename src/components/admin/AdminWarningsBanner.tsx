import { AlertTriangle } from 'lucide-react';

interface AdminWarningsBannerProps {
  warnings?: string[];
  permissionDenied?: boolean;
}

export function AdminWarningsBanner({ warnings, permissionDenied }: AdminWarningsBannerProps) {
  if (!warnings || warnings.length === 0) return null;

  const uniqueWarnings = Array.from(new Set(warnings.filter(Boolean)));
  if (uniqueWarnings.length === 0) return null;

  return (
    <div
      className="p-4 rounded-xl border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 space-y-1.5"
      role="alert"
    >
      <div className="flex items-center gap-2 font-semibold">
        <AlertTriangle className="w-4 h-4 shrink-0" />
        <span>
          {permissionDenied
            ? 'Acesso bloqueado pelas regras do Firestore (PERMISSION_DENIED)'
            : 'Avisos ao carregar dados do Firebase'}
        </span>
      </div>
      <ul className="list-disc pl-6 space-y-0.5 text-[11px] leading-relaxed text-amber-800 dark:text-amber-200/90">
        {uniqueWarnings.slice(0, 4).map((w, idx) => (
          <li key={idx}>{w}</li>
        ))}
        {uniqueWarnings.length > 4 && (
          <li>
            +{uniqueWarnings.length - 4} avisos adicionais — abra Configurações → Diagnóstico Firebase para ver todas as coleções.
          </li>
        )}
      </ul>
    </div>
  );
}
