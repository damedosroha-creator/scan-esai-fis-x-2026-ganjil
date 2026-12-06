import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
];

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({
  prompt: 'consent',
});

let isSigningIn = false;
// Access token is strictly cached in memory (never localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

export function initGoogleAuth(
  onSignedIn?: (user: User, token: string | null) => void,
  onSignedOut?: () => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      if (onSignedIn && !isSigningIn) {
        onSignedIn(user, cachedAccessToken);
      }
    } else {
      cachedAccessToken = null;
      if (onSignedOut) onSignedOut();
    }
  });
}

export type GoogleSignInOutcome =
  | { cancelled: false; user: User; accessToken: string }
  | { cancelled: true; reason: string };

export async function signInWithGoogleWorkspace(): Promise<GoogleSignInOutcome> {
  if (isSigningIn) {
    return {
      cancelled: true,
      reason: 'Jendela login Google sedang dibuka. Selesaikan atau tutup jendela tersebut terlebih dahulu.',
    };
  }
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Token akses Google Sheets tidak diperoleh. Pastikan Anda menyetujui izin akses.'
      );
    }
    cachedAccessToken = credential.accessToken;
    return {
      cancelled: false,
      user: result.user,
      accessToken: cachedAccessToken,
    };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';

    if (
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/user-cancelled'
    ) {
      return {
        cancelled: true,
        reason:
          'Jendela login Google ditutup sebelum proses selesai. Klik "Sign in with Google" untuk mencoba kembali.',
      };
    }

    if (code === 'auth/popup-blocked') {
      throw new Error(
        'Popup login Google diblokir oleh browser. Izinkan jendela pop-up untuk halaman ini lalu coba lagi.'
      );
    }

    if (code === 'auth/unauthorized-domain') {
      throw new Error(
        'Domain aplikasi saat ini belum terdaftar di OAuth/Firebase Auth. Buka aplikasi melalui URL HTTPS utama untuk masuk dengan akun Google.'
      );
    }

    if (code === 'auth/network-request-failed') {
      throw new Error(
        'Koneksi jaringan bermasalah saat menghubungi Google. Periksa koneksi internet Anda lalu coba lagi.'
      );
    }

    throw err instanceof Error
      ? err
      : new Error('Gagal masuk dengan akun Google.');
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogleWorkspace(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}
