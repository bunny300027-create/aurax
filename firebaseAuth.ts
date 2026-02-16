import {
  User,
  getIdTokenResult,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut
} from 'firebase/auth';
import { auth } from './firebaseClient';

export const isFirebaseAuthEnabled = (): boolean => auth !== null;

const getAdminAccessStatus = async (
  user: User
): Promise<{ hasAdminClaim: boolean; isEmailVerified: boolean }> => {
  const tokenResult = await getIdTokenResult(user, true);
  return {
    hasAdminClaim: tokenResult.claims.admin === true,
    isEmailVerified:
      tokenResult.claims.email_verified === true || user.emailVerified === true
  };
};

export const loginWithEmailPassword = async (
  email: string,
  password: string
): Promise<void> => {
  if (!auth) {
    throw new Error('Firebase Auth is not configured.');
  }

  const credentials = await signInWithEmailAndPassword(auth, email, password);
  const accessStatus = await getAdminAccessStatus(credentials.user);

  if (!accessStatus.isEmailVerified) {
    await signOut(auth);
    throw new Error('Admin access requires a verified email address.');
  }

  if (!accessStatus.hasAdminClaim) {
    await signOut(auth);
    throw new Error(
      'This account does not have admin access. Ask super admin to set custom claim admin=true.'
    );
  }
};

export const sendAdminVerificationEmail = async (
  email: string,
  password: string
): Promise<void> => {
  if (!auth) {
    throw new Error('Firebase Auth is not configured.');
  }

  const credentials = await signInWithEmailAndPassword(auth, email, password);

  try {
    if (credentials.user.emailVerified) {
      throw new Error('This email is already verified. Please login again.');
    }

    await sendEmailVerification(credentials.user);
  } finally {
    await signOut(auth);
  }
};

export const logoutAdmin = async (): Promise<void> => {
  if (!auth) return;
  await signOut(auth);
};

export const observeAdminAuthState = (
  callback: (state: { user: User | null; isAdmin: boolean }) => void
): (() => void) => {
  if (!auth) {
    callback({ user: null, isAdmin: false });
    return () => undefined;
  }

  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      callback({ user: null, isAdmin: false });
      return;
    }

    try {
      const accessStatus = await getAdminAccessStatus(user);
      callback({
        user,
        isAdmin: accessStatus.hasAdminClaim && accessStatus.isEmailVerified
      });
    } catch (error) {
      console.error('Failed to read admin claim:', error);
      callback({ user: null, isAdmin: false });
    }
  });
};
