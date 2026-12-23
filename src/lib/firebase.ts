import { getApp, getApps, initializeApp, FirebaseApp } from 'firebase/app';
import { getAnalytics, isSupported, Analytics } from 'firebase/analytics';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  Auth,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  Firestore,
} from 'firebase/firestore';

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyBwdMA3ndFvBt0hRySmINBn8TTyhE6T-WI',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'clonex-45988.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'clonex-45988',
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'clonex-45988.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '252978007862',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:252978007862:web:2a8c59c8e0ac6da6672d97',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-QP14JVXDC3',
};

export const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth: Auth = getAuth(app);
function createFirestoreInstance(firebaseApp: FirebaseApp): Firestore {
  try {
    return initializeFirestore(firebaseApp, {
      experimentalAutoDetectLongPolling: true,
      ignoreUndefinedProperties: true,
    });
  } catch {
    return getFirestore(firebaseApp);
  }
}

export const db: Firestore = createFirestoreInstance(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Persist sessions locally across refreshes
if (typeof window !== 'undefined') {
  void setPersistence(auth, browserLocalPersistence).catch(() => {
    // Ignore persistence errors inside restricted browsing modes
  });
}

let analyticsInstance: Analytics | null = null;
if (typeof window !== 'undefined' && firebaseConfig.measurementId) {
  void isSupported()
    .then((supported) => {
      if (supported && !analyticsInstance) {
        analyticsInstance = getAnalytics(app);
      }
    })
    .catch(() => {
      // Analytics is optional; ignore blocked/unsupported environments
    });
}

export async function testConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      return false;
    }
    // Permission denied on test/connection simply means rules are active & online
    return true;
  }
}
