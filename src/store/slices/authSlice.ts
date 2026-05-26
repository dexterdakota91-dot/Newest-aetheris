import { StateCreator } from 'zustand';
import { User, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth';
import { auth, googleProvider } from '../../lib/firebase';
import { AppState } from '../useStore';
import { US_STATES } from '../../constants/mockData';

export interface AuthSlice {
  currentUser: User | null;
  setCurrentUser: (user: User | null) => void;
  isAuthReady: boolean;
  setIsAuthReady: (isReady: boolean) => void;
  // FIX: Added loginError and isLoggingIn for proper UI feedback
  loginError: string | null;
  setLoginError: (error: string | null) => void;
  isLoggingIn: boolean;
  userState: string;
  setUserState: (state: string) => void;

  // Auth Actions
  handleLogin: () => Promise<void>;
  handleLogout: () => Promise<void>;
}

export const createAuthSlice: StateCreator<AppState, [], [], AuthSlice> = (set) => ({
  currentUser: null,
  setCurrentUser: (user) => set({ currentUser: user }),
  isAuthReady: false,
  setIsAuthReady: (isReady) => set({ isAuthReady: isReady }),
  loginError: null,
  setLoginError: (error) => set({ loginError: error }),
  isLoggingIn: false,
  userState: '',
  setUserState: (state) => {
    if (state === '') {
      set({ userState: '' });
    } else if (US_STATES.includes(state)) {
      set({ userState: state });
    } else {
      console.warn(`Invalid US state provided: ${state}`);
      set({ userState: '' });
    }
  },

  handleLogin: async () => {
    set({ loginError: null, isLoggingIn: true });
    try {
      // Primary: try popup (works on most browsers/localhost)
      await signInWithPopup(auth, googleProvider);
    } catch (error: unknown) {
      const err = error as { code?: string; message?: string };
      const popupBlockedCodes = [
        'auth/popup-blocked',
        'auth/popup-closed-by-user',
        'auth/cancelled-popup-request',
      ];

      if (popupBlockedCodes.includes(err?.code || '')) {
        // FIX: Fallback to redirect for environments that block popups
        // (Vercel previews, some mobile browsers, strict browser settings)
        try {
          await signInWithRedirect(auth, googleProvider);
          // signInWithRedirect navigates away; result is handled in useFirebaseListeners
          return;
        } catch (redirectError: unknown) {
          console.error("Login redirect failed", redirectError);
          set({ loginError: "Sign-in failed. Please try again." });
        }
      } else if (err?.code === 'auth/unauthorized-domain') {
        // FIX: Clear error message for the most common deployment issue
        const domain = typeof window !== 'undefined' ? window.location.hostname : 'your app URL';
        set({ 
          loginError: 
            `This domain (${domain}) is not authorized in Firebase. Go to Firebase Console → Authentication → Settings → Authorized Domains and add it.` 
        });
        console.error("Unauthorized domain. Add your deployment URL to Firebase Console → Auth → Authorized Domains.", err);
      } else {
        console.error("Login failed", err);
        set({ loginError: err?.message || "Sign-in failed. Please try again." });
      }
    } finally {
      set({ isLoggingIn: false });
    }
  },

  handleLogout: async () => {
    try {
      await signOut(auth);
      set({ activeTab: 'landing', selectedProject: null, loginError: null });
    } catch (error) {
      console.error("Logout failed", error);
    }
  },
});
