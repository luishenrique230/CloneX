import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import {
  ensureUserProfile,
  isPermissionDeniedError,
  updateUserDisplayName,
  UserProfileRecord,
} from '../lib/firestoreService';

export interface AuthActionResult {
  ok: boolean;
  error?: string;
}

interface AuthContextValue {
  user: User | null;
  profile: UserProfileRecord | null;
  authReady: boolean;
  authError: string | null;
  needsRulesWarning: boolean;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  refreshProfile: () => Promise<UserProfileRecord | null>;
  signInWithEmail: (email: string, password: string) => Promise<AuthActionResult>;
  signUpWithEmail: (name: string, email: string, password: string) => Promise<AuthActionResult>;
  signInWithGoogle: () => Promise<AuthActionResult>;
  sendResetPassword: (email: string) => Promise<AuthActionResult>;
  resendVerificationEmail: () => Promise<AuthActionResult>;
  saveDisplayName: (name: string) => Promise<AuthActionResult>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function translateFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  const msg = error instanceof Error ? error.message : String(error);

  switch (code) {
    case 'auth/invalid-email':
      return 'Informe um endereço de e-mail válido.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'E-mail ou senha incorretos.';
    case 'auth/email-already-in-use':
      return 'Este e-mail já está cadastrado. Tente entrar na sua conta.';
    case 'auth/weak-password':
      return 'A senha precisa ter pelo menos 6 caracteres.';
    case 'auth/operation-not-allowed':
      return 'Este método de login ainda não foi ativado no Firebase Authentication.';
    case 'auth/unauthorized-domain':
      return 'Este domínio ainda não está autorizado no Firebase Console (Authentication → Configurações → Domínios autorizados).';
    case 'auth/popup-blocked':
      return 'O navegador bloqueou a janela de login do Google. Libere pop-ups e tente novamente.';
    case 'auth/popup-closed-by-user':
      return 'Login cancelado antes da conclusão.';
    case 'auth/cancelled-popup-request':
      return 'Já existe uma janela de login aberta.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente.';
    case 'auth/network-request-failed':
      return 'Sem conexão com o serviço de autenticação. Verifique sua internet.';
    case 'auth/user-disabled':
      return 'Esta conta foi desativada.';
    default:
      if (msg.includes('unauthorized-domain')) {
        return 'Este domínio ainda não está autorizado no Firebase Console.';
      }
      return 'Não foi possível concluir a autenticação. Tente novamente.';
  }
}

function buildFallbackProfile(user: User, overrideName?: string): UserProfileRecord {
  return {
    uid: user.uid,
    email: user.email || '',
    displayName: overrideName?.trim() || user.displayName || user.email?.split('@')[0] || 'Usuário',
    photoURL: user.photoURL || '',
    role: 'user',
    plan: 'trial',
    planStatus: 'trial_access',
    planExpiresAtMs: null,
    customMaxProjects: null,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [needsRulesWarning, setNeedsRulesWarning] = useState(false);

  const loadProfileForUser = useCallback(async (firebaseUser: User, overrideName?: string) => {
    try {
      const record = await ensureUserProfile(firebaseUser, overrideName);
      setProfile(record);
      setNeedsRulesWarning(false);
      return record;
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        setNeedsRulesWarning(true);
      }
      const fallback = buildFallbackProfile(firebaseUser, overrideName);
      setProfile(fallback);
      return fallback;
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        await loadProfileForUser(firebaseUser);
      } else {
        setProfile(null);
        setNeedsRulesWarning(false);
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, [loadProfileForUser]);

  const getIdToken = useCallback(async (forceRefresh = false): Promise<string | null> => {
    if (!auth.currentUser) return null;
    try {
      return await auth.currentUser.getIdToken(forceRefresh);
    } catch {
      return null;
    }
  }, []);

  const refreshProfile = useCallback(async (): Promise<UserProfileRecord | null> => {
    if (!auth.currentUser) return null;
    return loadProfileForUser(auth.currentUser);
  }, [loadProfileForUser]);

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<AuthActionResult> => {
      setAuthError(null);
      try {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        await loadProfileForUser(cred.user);
        return { ok: true };
      } catch (err) {
        const message = translateFirebaseAuthError(err);
        setAuthError(message);
        return { ok: false, error: message };
      }
    },
    [loadProfileForUser],
  );

  const signUpWithEmail = useCallback(
    async (name: string, email: string, password: string): Promise<AuthActionResult> => {
      setAuthError(null);
      const cleanName = name.trim();
      if (!cleanName) {
        const message = 'Informe seu nome para criar a conta.';
        setAuthError(message);
        return { ok: false, error: message };
      }
      try {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        try {
          await updateProfile(cred.user, { displayName: cleanName });
        } catch {
          // Non-fatal profile name update
        }
        await loadProfileForUser(cred.user, cleanName);
        try {
          await sendEmailVerification(cred.user);
        } catch {
          // Verification email is optional during signup flow
        }
        return { ok: true };
      } catch (err) {
        const message = translateFirebaseAuthError(err);
        setAuthError(message);
        return { ok: false, error: message };
      }
    },
    [loadProfileForUser],
  );

  const signInWithGoogle = useCallback(async (): Promise<AuthActionResult> => {
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await loadProfileForUser(cred.user);
      return { ok: true };
    } catch (err) {
      const message = translateFirebaseAuthError(err);
      setAuthError(message);
      return { ok: false, error: message };
    }
  }, [loadProfileForUser]);

  const sendResetPassword = useCallback(async (email: string): Promise<AuthActionResult> => {
    setAuthError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      return { ok: true };
    } catch (err) {
      const message = translateFirebaseAuthError(err);
      setAuthError(message);
      return { ok: false, error: message };
    }
  }, []);

  const resendVerificationEmail = useCallback(async (): Promise<AuthActionResult> => {
    if (!auth.currentUser) {
      return { ok: false, error: 'Faça login para reenviar a verificação.' };
    }
    try {
      await sendEmailVerification(auth.currentUser);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: translateFirebaseAuthError(err) };
    }
  }, []);

  const saveDisplayName = useCallback(
    async (name: string): Promise<AuthActionResult> => {
      const clean = name.trim();
      if (!auth.currentUser) return { ok: false, error: 'Usuário não autenticado.' };
      if (!clean) return { ok: false, error: 'Informe um nome válido.' };
      try {
        await updateProfile(auth.currentUser, { displayName: clean });
      } catch {
        // continue to Firestore update
      }
      try {
        await updateUserDisplayName(auth.currentUser, clean);
        setProfile((prev) => (prev ? { ...prev, displayName: clean } : prev));
        return { ok: true };
      } catch (err) {
        if (isPermissionDeniedError(err)) {
          setNeedsRulesWarning(true);
          return {
            ok: false,
            error: 'Não foi possível salvar no banco de dados agora. Verifique as regras do Firestore.',
          };
        }
        return { ok: false, error: 'Não foi possível atualizar seu nome.' };
      }
    },
    [],
  );

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    await signOut(auth);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        authError,
        needsRulesWarning,
        getIdToken,
        refreshProfile,
        signInWithEmail,
        signUpWithEmail,
        signInWithGoogle,
        sendResetPassword,
        resendVerificationEmail,
        saveDisplayName,
        signOutUser,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser utilizado dentro de AuthProvider.');
  }
  return ctx;
}
