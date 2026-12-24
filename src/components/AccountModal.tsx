import { FormEvent, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Loader2,
  LogOut,
  Mail,
  MessageSquare,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { AdminPlanRecord } from '../shared/admin';
import {
  formatPlanLimit,
  formatPlanPrice,
  getPlanDefinition,
  getPlanDisplayName,
  PLAN_ORDER,
  PLANS,
  TRIAL_ACCESS_LABEL,
} from '../shared/plans';

interface AccountModalProps {
  open: boolean;
  projectCount: number;
  upgradeNotice?: string | null;
  subscriptionsEnabled?: boolean;
  plans?: AdminPlanRecord[];
  onContactEnterprise?: () => void;
  onClose: () => void;
  onSignOut: () => void;
}

export function AccountModal({
  open,
  projectCount,
  upgradeNotice,
  subscriptionsEnabled = false,
  plans = [],
  onContactEnterprise,
  onClose,
  onSignOut,
}: AccountModalProps) {
  const { user, profile, resendVerificationEmail, saveDisplayName, refreshProfile } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [nameFeedback, setNameFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [verifySending, setVerifySending] = useState(false);
  const [verifyFeedback, setVerifyFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (open) {
      setDisplayName(profile?.displayName || user?.displayName || '');
      setNameFeedback(null);
      setVerifyFeedback(null);
      void refreshProfile();
    }
  }, [open, profile?.displayName, user?.displayName, refreshProfile]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open || !user) return null;

  const currentPlanId = profile?.plan || 'trial';
  const currentPlanDef = getPlanDefinition(currentPlanId);
  const isTrialAccess = currentPlanId === 'trial' || !currentPlanDef;

  const displayPlans: Array<{
    id: string;
    name: string;
    tagline: string;
    priceMonthlyBRL: number;
    contactOnly: boolean;
    ctaLabel: string;
    badgeLabel?: string;
    highlighted: boolean;
    active: boolean;
    highlights: string[];
  }> =
    plans.length > 0
      ? plans.map((p) => ({
          id: p.id,
          name: p.name,
          tagline: p.tagline,
          priceMonthlyBRL: p.priceMonthlyBRL,
          contactOnly: Boolean(p.contactOnly),
          ctaLabel: p.ctaLabel || (p.contactOnly ? 'Entrar em contato' : `Assinar ${p.name}`),
          badgeLabel: p.badgeLabel || (p.highlighted ? 'Recomendado' : undefined),
          highlighted: Boolean(p.highlighted),
          active: Boolean(p.active),
          highlights: p.features || [],
        }))
      : PLAN_ORDER.map((id) => {
          const p = PLANS[id];
          return {
            id: p.id,
            name: p.name,
            tagline: p.tagline,
            priceMonthlyBRL: p.priceMonthlyBRL,
            contactOnly: Boolean(p.contactOnly),
            ctaLabel: p.ctaLabel || (p.contactOnly ? 'Entrar em contato' : `Assinar ${p.name}`),
            badgeLabel: p.badgeLabel,
            highlighted: Boolean(p.highlighted),
            active: p.active,
            highlights: p.highlights,
          };
        });

  const activeCustomPlan = displayPlans.find((p) => p.id === currentPlanId);
  const maxProjects = !subscriptionsEnabled
    ? -1
    : typeof profile?.customMaxProjects === 'number'
      ? profile.customMaxProjects
      : (currentPlanDef?.permissions.maxProjects ?? 0);

  const usagePercent =
    maxProjects === -1 ? 10 : Math.min(100, Math.round((projectCount / Math.max(maxProjects, 1)) * 100));

  const currentPriceText = isTrialAccess
    ? 'Sem cobrança'
    : activeCustomPlan
      ? formatPlanPrice(activeCustomPlan.priceMonthlyBRL, activeCustomPlan.contactOnly)
      : currentPlanDef
        ? formatPlanPrice(currentPlanDef.priceMonthlyBRL, currentPlanDef.contactOnly)
        : 'Sob consulta';

  const initials = (profile?.displayName || user.email || 'U')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  const handleSaveName = async (e: FormEvent) => {
    e.preventDefault();
    setSavingName(true);
    setNameFeedback(null);
    const res = await saveDisplayName(displayName);
    setSavingName(false);
    if (res.ok) {
      setNameFeedback({ ok: true, text: 'Nome atualizado.' });
    } else {
      setNameFeedback({ ok: false, text: res.error || 'Erro ao atualizar nome.' });
    }
  };

  const handleResendVerify = async () => {
    setVerifySending(true);
    setVerifyFeedback(null);
    const res = await resendVerificationEmail();
    setVerifySending(false);
    if (res.ok) {
      setVerifyFeedback({ ok: true, text: 'E-mail de verificação enviado.' });
    } else {
      setVerifyFeedback({ ok: false, text: res.error || 'Não foi possível enviar agora.' });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
    >
      <div className="w-full max-w-4xl max-h-[90vh] bg-white border border-[#E5E5E5] rounded-2xl shadow-[0_24px_80px_-24px_rgba(10,10,10,0.28)] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5E5E5] flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2
              id="account-modal-title"
              className="font-display font-extrabold text-lg tracking-[-0.02em] text-[#0A0A0A]"
            >
              Conta e planos
            </h2>
            <p className="text-xs text-[#525252]">
              Gerencie seu perfil e confira os planos da plataforma.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#525252] hover:text-[#0A0A0A] hover:bg-[#F5F5F5] transition-colors"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {upgradeNotice && (
            <div className="p-4 rounded-xl border border-[#0A0A0A] bg-[#FAFAFA] flex items-start gap-2.5 text-xs text-[#0A0A0A]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{upgradeNotice}</span>
            </div>
          )}

          {!subscriptionsEnabled && (
            <div className="p-4 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA] flex items-start gap-2.5 text-xs text-[#525252]">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#0A0A0A]" />
              <span>
                <strong className="text-[#0A0A0A]">Acesso de teste liberado.</strong> As
                assinaturas estão temporariamente desativadas enquanto a plataforma está em fase de
                testes — nenhuma cobrança é exigida neste momento.
              </span>
            </div>
          )}

          {/* Perfil */}
          <section className="grid grid-cols-1 md:grid-cols-12 gap-5 p-5 rounded-xl border border-[#E5E5E5] bg-[#FAFAFA]">
            <div className="md:col-span-7 space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-[#0A0A0A] text-white flex items-center justify-center font-display font-bold text-sm shrink-0">
                  {initials || 'U'}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#0A0A0A] truncate">
                    {profile?.displayName || user.displayName || 'Usuário'}
                  </p>
                  <p className="text-xs text-[#525252] truncate">{user.email}</p>
                </div>
              </div>

              {!user.emailVerified && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border border-[#E5E5E5] bg-white text-xs">
                  <span className="inline-flex items-center gap-1.5 text-[#525252]">
                    <Mail className="w-3.5 h-3.5 text-[#0A0A0A]" />
                    E-mail ainda não verificado
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleResendVerify()}
                    disabled={verifySending}
                    className="font-semibold text-[#0A0A0A] underline underline-offset-2 disabled:opacity-60"
                  >
                    {verifySending ? 'Enviando...' : 'Reenviar verificação'}
                  </button>
                </div>
              )}

              {verifyFeedback && (
                <p className="text-xs text-[#0A0A0A] flex items-center gap-1.5">
                  {verifyFeedback.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5" />
                  )}
                  <span>{verifyFeedback.text}</span>
                </p>
              )}

              <form onSubmit={(e) => void handleSaveName(e)} className="flex gap-2">
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Seu nome"
                  className="flex-1 h-9 px-3 rounded-lg border border-[#D4D4D4] bg-white text-xs text-[#0A0A0A] focus:border-[#0A0A0A]"
                />
                <button
                  type="submit"
                  disabled={savingName}
                  className="h-9 px-4 rounded-lg bg-[#0A0A0A] text-white text-xs font-semibold hover:bg-[#171717] disabled:opacity-60 whitespace-nowrap"
                >
                  {savingName ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Salvar nome'}
                </button>
              </form>
              {nameFeedback && <p className="text-xs text-[#525252]">{nameFeedback.text}</p>}
            </div>

            <div className="md:col-span-5 flex flex-col justify-between p-4 rounded-xl border border-[#E5E5E5] bg-white space-y-3">
              <div>
                <p className="text-[10px] font-semibold tracking-[0.14em] uppercase text-[#737373]">
                  Situação da conta
                </p>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <p className="font-display font-extrabold text-xl text-[#0A0A0A]">
                    {isTrialAccess ? TRIAL_ACCESS_LABEL : getPlanDisplayName(currentPlanId)}
                  </p>
                  <span className="text-xs font-medium text-[#525252]">{currentPriceText}</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#525252]">Projetos salvos</span>
                  <span className="font-mono font-semibold text-[#0A0A0A] tabular-nums">
                    {projectCount} / {!subscriptionsEnabled ? 'Teste livre' : formatPlanLimit(maxProjects)}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[#F0F0F0] overflow-hidden">
                  <div
                    className="h-full bg-[#0A0A0A] rounded-full transition-all"
                    style={{ width: `${usagePercent}%` }}
                  />
                </div>
                <p className="text-[11px] text-[#737373]">
                  {!subscriptionsEnabled
                    ? 'Limites serão ativados quando o sistema de assinaturas for ligado.'
                    : currentPlanDef
                      ? `Limite de ${formatPlanLimit(currentPlanDef.permissions.maxClonesPerDay)} clonagens por dia.`
                      : 'Nenhuma assinatura paga ativa no momento.'}
                </p>
              </div>
            </div>
          </section>

          {/* Comparativo de Planos */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display font-bold text-sm text-[#0A0A0A]">
                Estrutura de planos
              </h3>
              <p className="text-[11px] text-[#737373]">
                {subscriptionsEnabled
                  ? 'Permissões e limites validados no servidor.'
                  : 'Planos desativados temporariamente durante a fase de testes.'}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {displayPlans.map((plan) => {
                const isCurrent = !isTrialAccess && plan.id === currentPlanId;
                const isRecommended = plan.highlighted;
                const isDeactivated = !plan.active || !subscriptionsEnabled;

                return (
                  <div
                    key={plan.id}
                    className={`relative p-5 rounded-xl border flex flex-col justify-between gap-5 ${
                      isRecommended || isCurrent
                        ? 'border-[#0A0A0A] bg-[#FAFAFA]'
                        : 'border-[#E5E5E5] bg-white'
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display font-bold text-base text-[#0A0A0A]">
                          {plan.name}
                        </span>
                        {isCurrent ? (
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#0A0A0A]">
                            Atual
                          </span>
                        ) : isRecommended && plan.badgeLabel ? (
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-white bg-[#0A0A0A] px-2 py-0.5 rounded">
                            {plan.badgeLabel}
                          </span>
                        ) : isDeactivated ? (
                          <span className="text-[10px] font-medium uppercase tracking-wider text-[#737373]">
                            Em breve
                          </span>
                        ) : null}
                      </div>

                      <p className="font-display font-extrabold text-xl text-[#0A0A0A] tabular-nums">
                        {formatPlanPrice(plan.priceMonthlyBRL, plan.contactOnly)}
                      </p>

                      <p className="text-xs text-[#525252] leading-snug">{plan.tagline}</p>

                      <ul className="pt-2 space-y-2">
                        {plan.highlights.map((item) => (
                          <li
                            key={item}
                            className="flex items-start gap-2 text-xs text-[#0A0A0A] leading-snug"
                          >
                            <Check
                              className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#0A0A0A]"
                              strokeWidth={2.5}
                            />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="pt-1">
                      {isCurrent ? (
                        <div className="w-full py-2.5 rounded-lg text-center text-xs font-semibold bg-[#0A0A0A] text-white">
                          Plano atual
                        </div>
                      ) : plan.contactOnly ? (
                        <button
                          type="button"
                          onClick={() => onContactEnterprise?.()}
                          className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-[#171717] transition-colors"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>{plan.ctaLabel || 'Entrar em contato'}</span>
                        </button>
                      ) : isDeactivated ? (
                        <div className="w-full py-2.5 rounded-lg text-center text-xs font-medium border border-[#E5E5E5] text-[#737373] bg-[#FAFAFA]">
                          Desativado (em testes)
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onContactEnterprise?.()}
                          className="w-full py-2.5 rounded-lg text-xs font-semibold border border-[#0A0A0A] text-[#0A0A0A] hover:bg-[#0A0A0A] hover:text-white transition-colors"
                        >
                          {plan.ctaLabel || `Solicitar ${plan.name}`}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <div className="px-6 py-3.5 border-t border-[#E5E5E5] bg-[#FAFAFA] flex items-center justify-between gap-4 shrink-0">
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-[#525252] hover:text-[#0A0A0A] hover:bg-[#EAEAEA] transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sair da conta</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-[#171717] transition-colors"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
