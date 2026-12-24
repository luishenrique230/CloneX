import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppScreen,
  ClonedPage,
  ExtractedButton,
  ExtractedImage,
  ExtractedVideo,
  PageType,
  WorkspaceSection,
} from './types';
import { createClonedPage } from './data/templates';
import {
  clearLegacySavedPages,
  loadSavedPages,
  loadUserCachedPages,
  persistUserCachedPages,
} from './utils/storage';
import { useAuth } from './contexts/AuthContext';
import {
  deleteProjectFromCloud,
  loadProjectsFromCloud,
  migrateLocalProjectsToCloud,
  saveProjectToCloud,
} from './lib/firestoreService';
import { canCreateMoreProjects, getPlanDefinition, getPlanDisplayName } from './shared/plans';
import { LandingPage } from './components/LandingPage';
import { WorkspaceView } from './components/WorkspaceView';
import { EditorView } from './components/EditorView';
import { AuthModal } from './components/AuthModal';
import { AccountModal } from './components/AccountModal';
import { AdminPanel } from './components/admin/AdminPanel';
import type { AdminGeneralSettings, AdminPlanRecord } from './shared/admin';

interface CloneApiResponse {
  sourceUrl: string;
  finalUrl: string;
  domain: string;
  title: string;
  html: string;
  buttons: ExtractedButton[];
  images: ExtractedImage[];
  videos?: ExtractedVideo[];
  warnings?: string[];
  renderMode?: 'static' | 'browser';
  error?: string;
  upgradeRequired?: boolean;
}

const SAVE_DEBOUNCE_MS = 1600;

export default function App() {
  const { user, profile, authReady, getIdToken, signOutUser } = useAuth();

  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/',
  );
  const [screen, setScreen] = useState<AppScreen>('landing');
  const [workspaceSection, setWorkspaceSection] = useState<WorkspaceSection>('clone');
  const [platformGeneral, setPlatformGeneral] = useState<AdminGeneralSettings | null>(null);
  const [platformPlans, setPlatformPlans] = useState<AdminPlanRecord[]>([]);
  const [pages, setPages] = useState<ClonedPage[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'signup'>('login');
  const [pendingWorkspaceEntry, setPendingWorkspaceEntry] = useState(false);

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [upgradeNotice, setUpgradeNotice] = useState<string | null>(null);

  const [legacyLocalPages, setLegacyLocalPages] = useState<ClonedPage[]>(() => loadSavedPages());
  const [importingLegacy, setImportingLegacy] = useState(false);

  const saveTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingPagesRef = useRef<Map<string, ClonedPage>>(new Map());
  const currentUidRef = useRef<string | null>(null);

  const navigateTo = useCallback((nextPath: string) => {
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/platform/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { general?: AdminGeneralSettings; plans?: AdminPlanRecord[] } | null) => {
        if (!cancelled) {
          if (body?.general) setPlatformGeneral(body.general);
          if (Array.isArray(body?.plans)) setPlatformPlans(body.plans);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  const flushPendingSaves = useCallback(async (uidOverride?: string) => {
    const uid = uidOverride || currentUidRef.current;
    saveTimersRef.current.forEach((timer) => clearTimeout(timer));
    saveTimersRef.current.clear();

    const entries = Array.from(pendingPagesRef.current.values());
    pendingPagesRef.current.clear();
    if (!uid || entries.length === 0) return;

    await Promise.allSettled(entries.map((p) => saveProjectToCloud(uid, p, false)));
  }, []);

  // Load user's projects when auth state changes
  useEffect(() => {
    currentUidRef.current = user?.uid || null;

    if (!user) {
      setPages([]);
      setActivePageId(null);
      if (screen !== 'landing') {
        setScreen('landing');
      }
      return;
    }

    let cancelled = false;
    const cached = loadUserCachedPages(user.uid);
    if (cached.length > 0) {
      setPages(cached);
    }

    void (async () => {
      try {
        const cloudPages = await loadProjectsFromCloud(user.uid);
        if (cancelled) return;
        setPages(cloudPages);
        persistUserCachedPages(user.uid, cloudPages);
      } catch {
        // Keep per-user cached pages if Firestore rules aren't deployed or client is offline
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  // Keep per-user local cache updated whenever pages change
  useEffect(() => {
    if (user?.uid) {
      persistUserCachedPages(user.uid, pages);
    }
  }, [pages, user?.uid]);

  // Clear pending timers on unmount
  useEffect(() => {
    return () => {
      saveTimersRef.current.forEach((timer) => clearTimeout(timer));
      saveTimersRef.current.clear();
    };
  }, []);

  // Move into workspace right after authenticating if user requested it
  useEffect(() => {
    if (user && pendingWorkspaceEntry) {
      setPendingWorkspaceEntry(false);
      setScreen('workspace');
      setWorkspaceSection('clone');
      window.scrollTo({ top: 0 });
    }
  }, [user, pendingWorkspaceEntry]);

  const activePage = pages.find((p) => p.id === activePageId) || null;

  const handleOpenWorkspace = () => {
    if (!user) {
      setAuthModalMode('login');
      setPendingWorkspaceEntry(true);
      setAuthModalOpen(true);
      return;
    }
    setScreen('workspace');
    setWorkspaceSection('clone');
    window.scrollTo({ top: 0 });
  };

  const handleOpenAuth = () => {
    setAuthModalMode('login');
    setPendingWorkspaceEntry(true);
    setAuthModalOpen(true);
  };

  const handleSignOut = async () => {
    await flushPendingSaves(user?.uid);
    setAccountModalOpen(false);
    setUpgradeNotice(null);
    setActivePageId(null);
    setScreen('landing');
    await signOutUser();
  };

  const handleImportLegacyPages = async () => {
    if (!user || legacyLocalPages.length === 0) return;
    setImportingLegacy(true);
    try {
      const subscriptionsEnabled = Boolean(platformGeneral?.subscriptionsEnabled);
      const planId = profile?.plan || 'trial';
      const maxProjects = subscriptionsEnabled
        ? (typeof profile?.customMaxProjects === 'number'
            ? profile.customMaxProjects
            : (getPlanDefinition(planId)?.permissions.maxProjects ?? 0))
        : -1;
      const remaining = maxProjects === -1 ? -1 : Math.max(0, maxProjects - pages.length);

      if (subscriptionsEnabled && remaining === 0) {
        setUpgradeNotice(
          `Seu acesso atual (${getPlanDisplayName(planId)}) já atingiu o limite de projetos salvos.`,
        );
        setAccountModalOpen(true);
        return;
      }

      const result = await migrateLocalProjectsToCloud(user.uid, legacyLocalPages, remaining);
      if (result.imported > 0) {
        const refreshed = await loadProjectsFromCloud(user.uid);
        setPages(refreshed);
        if (result.skipped === 0) {
          clearLegacySavedPages();
          setLegacyLocalPages([]);
        } else {
          setLegacyLocalPages((prev) => prev.slice(result.imported));
        }
      }
    } catch {
      // Fallback: keep legacy list intact if Firestore write failed
    } finally {
      setImportingLegacy(false);
    }
  };

  const handleClonePage = async (
    url: string,
    pageType: PageType,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!user) {
      setAuthModalMode('login');
      setAuthModalOpen(true);
      return { ok: false, error: 'Entre na sua conta para clonar páginas.' };
    }

    const token = await getIdToken();
    if (!token) {
      setAuthModalMode('login');
      setAuthModalOpen(true);
      return { ok: false, error: 'Sua sessão expirou. Faça login novamente.' };
    }

    try {
      const response = await fetch('/api/clone', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ url }),
      });

      const data = (await response.json()) as CloneApiResponse;
      if (response.status === 401) {
        setAuthModalMode('login');
        setAuthModalOpen(true);
        return { ok: false, error: data.error || 'Faça login novamente para continuar.' };
      }

      if (response.status === 403 && data.upgradeRequired) {
        setUpgradeNotice(data.error || 'Você atingiu o limite do seu plano atual.');
        setAccountModalOpen(true);
        return { ok: false, error: data.error || 'Limite do plano atingido.' };
      }

      if (!response.ok || data.error || !data.html) {
        return {
          ok: false,
          error: data.error || 'Não foi possível capturar o HTML original deste endereço.',
        };
      }

      const now = new Date().toISOString();
      const newPage: ClonedPage = {
        id: `live_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        mode: 'live',
        renderMode: data.renderMode,
        sourceUrl: data.sourceUrl,
        finalUrl: data.finalUrl,
        domain: data.domain,
        title: data.title || data.domain,
        pageType,
        createdAt: now,
        updatedAt: now,
        sections: [],
        elements: [],
        rawHtml: data.html,
        buttons: data.buttons || [],
        images: data.images || [],
        videos: Array.isArray(data.videos) ? data.videos : [],
        warnings: data.warnings || [],
      };

      setPages((prev) => [newPage, ...prev]);
      setActivePageId(newPage.id);
      setScreen('editor');

      // Immediately persist newly cloned project in Firestore
      void saveProjectToCloud(user.uid, newPage, true).catch(() => {
        // Cached locally in per-user storage until rules/connection succeed
      });
      return { ok: true };
    } catch {
      return {
        ok: false,
        error: 'Erro ao conectar com o servidor de captura. Verifique sua conexão e tente novamente.',
      };
    }
  };

  const handleUseDemoTemplate = (url: string, pageType: PageType) => {
    if (!user) {
      setAuthModalMode('login');
      setAuthModalOpen(true);
      return;
    }

    const subscriptionsEnabled = Boolean(platformGeneral?.subscriptionsEnabled);
    const planId = profile?.plan || 'trial';
    const check = canCreateMoreProjects(
      planId,
      pages.length,
      subscriptionsEnabled,
      profile?.customMaxProjects,
    );
    if (!check.allowed) {
      setUpgradeNotice(
        `Seu acesso atual (${getPlanDisplayName(planId)}) permite até ${check.maxProjects} projetos salvos.`,
      );
      setAccountModalOpen(true);
      return;
    }

    const newPage = createClonedPage(url, pageType);
    newPage.mode = 'template';
    setPages((prev) => [newPage, ...prev]);
    setActivePageId(newPage.id);
    setScreen('editor');

    void saveProjectToCloud(user.uid, newPage, true).catch(() => {
      // Cached locally
    });
  };

  const handleOpenEditor = (pageId: string) => {
    setActivePageId(pageId);
    setScreen('editor');
  };

  const handleUpdatePage = (updated: ClonedPage) => {
    setPages((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));

    const uid = user?.uid;
    if (!uid) return;

    pendingPagesRef.current.set(updated.id, updated);
    const prevTimer = saveTimersRef.current.get(updated.id);
    if (prevTimer) clearTimeout(prevTimer);

    const timer = setTimeout(() => {
      saveTimersRef.current.delete(updated.id);
      const latest = pendingPagesRef.current.get(updated.id);
      pendingPagesRef.current.delete(updated.id);
      if (latest && currentUidRef.current === uid) {
        void saveProjectToCloud(uid, latest, false).catch(() => {
          // Local cache holds the latest version
        });
      }
    }, SAVE_DEBOUNCE_MS);
    saveTimersRef.current.set(updated.id, timer);
  };

  const handleDeletePage = (pageId: string) => {
    const prevTimer = saveTimersRef.current.get(pageId);
    if (prevTimer) {
      clearTimeout(prevTimer);
      saveTimersRef.current.delete(pageId);
    }
    pendingPagesRef.current.delete(pageId);

    setPages((prev) => prev.filter((p) => p.id !== pageId));
    if (activePageId === pageId) {
      setActivePageId(null);
      if (screen === 'editor') setScreen('workspace');
    }

    if (user?.uid) {
      void deleteProjectFromCloud(user.uid, pageId).catch(() => {
        // Ignore cloud delete error if rules aren't deployed yet
      });
    }
  };

  const handleBackToWorkspace = () => {
    void flushPendingSaves(user?.uid);
    setScreen('workspace');
  };

  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  if (isAdminRoute) {
    return (
      <AdminPanel
        onExitToApp={() => {
          navigateTo('/');
        }}
      />
    );
  }

  if (platformGeneral?.maintenanceMode && !profile?.isAdmin) {
    return (
      <div className="min-h-screen bg-white text-[#0A0A0A] flex items-center justify-center p-6">
        <div className="max-w-md w-full text-center space-y-4 border border-[#E5E5E5] rounded-2xl p-8 bg-[#FAFAFA]">
          <h1 className="font-display font-extrabold text-2xl tracking-[-0.03em]">
            Em manutenção
          </h1>
          <p className="text-sm text-[#525252] leading-relaxed">
            {platformGeneral.maintenanceMessage ||
              'Estamos realizando manutenção programada. Voltamos em breve.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      {screen === 'editor' && activePage ? (
        <EditorView
          page={activePage}
          onUpdatePage={handleUpdatePage}
          onBackToWorkspace={handleBackToWorkspace}
        />
      ) : screen === 'workspace' && user ? (
        <WorkspaceView
          pages={pages}
          activeSection={workspaceSection}
          profile={profile}
          userEmail={user.email || ''}
          subscriptionsEnabled={Boolean(platformGeneral?.subscriptionsEnabled)}
          legacyLocalCount={legacyLocalPages.length}
          importingLegacy={importingLegacy}
          onImportLegacyPages={handleImportLegacyPages}
          onOpenAccount={() => {
            setUpgradeNotice(null);
            setAccountModalOpen(true);
          }}
          onOpenAdmin={() => navigateTo('/admin')}
          onSignOut={() => void handleSignOut()}
          onSectionChange={setWorkspaceSection}
          onClonePage={handleClonePage}
          onUseDemoTemplate={handleUseDemoTemplate}
          onOpenEditor={handleOpenEditor}
          onDeletePage={handleDeletePage}
          onExit={() => {
            void flushPendingSaves(user.uid);
            setScreen('landing');
          }}
        />
      ) : (
        <LandingPage
          onOpenWorkspace={handleOpenWorkspace}
          onOpenAuth={handleOpenAuth}
          isAuthenticated={Boolean(authReady && user)}
        />
      )}

      <AuthModal
        open={authModalOpen}
        initialMode={authModalMode}
        signupsDisabled={Boolean(platformGeneral?.signupsDisabled)}
        onClose={() => {
          setAuthModalOpen(false);
          setPendingWorkspaceEntry(false);
        }}
        onAuthenticated={() => {
          setPendingWorkspaceEntry(true);
        }}
      />

      <AccountModal
        open={accountModalOpen}
        projectCount={pages.length}
        upgradeNotice={upgradeNotice}
        subscriptionsEnabled={Boolean(platformGeneral?.subscriptionsEnabled)}
        plans={platformPlans}
        onContactEnterprise={() => {
          setAccountModalOpen(false);
          setUpgradeNotice(null);
          if (user) {
            setScreen('workspace');
            setWorkspaceSection('support');
          }
        }}
        onClose={() => {
          setAccountModalOpen(false);
          setUpgradeNotice(null);
        }}
        onSignOut={() => void handleSignOut()}
      />
    </>
  );
}
