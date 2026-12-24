import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import api, { clearApiCache } from '../services/api';
import { clearContestCache } from '../services/contestCache';
import { clearAllStudentCaches } from '../utils/rosterCache';
import { resetRoutePrefetchCache, warmupPriorityRoutes } from '../utils/pagePrefetch';
import { queryClient } from '../lib/react-query';
import { AuthState, AuthUser } from '../services/auth/authTypes';
import { isMobileBrowser } from '../utils/deviceDetect';
import { AuthContext } from './authContextDef';
import { clearAdminOtpVerification } from '../utils/adminOtpAuth';
import { studentLiveStore } from '../stores/studentLiveStore';
import { setSavedTimeZonePreference, USER_TIMEZONE_STORAGE_KEY } from '../utils/timezone';
import { normalizeRoleKey } from '../utils/roleAccess';
import { safeDisplayText } from '../utils/safeRender';

// AuthContext and useAuth are defined in authContextDef.ts — import from there.
// This file only exports AuthProvider to satisfy Vite Fast Refresh (components-only exports).


const INACTIVITY_TIMEOUT_MS = 60 * 60 * 1000; // 1 Hour Inactivity Timeout (60 Minutes)
const LAST_ACTIVITY_KEY = 'nec_last_activity';

// Helper to evaluate whether the current session is expired due to inactivity (>1 hour) or JWT expiration
const checkSessionExpired = (): boolean => {
  try {
    const token = localStorage.getItem('token');
    if (token && token.includes('.')) {
      const parts = token.split('.');
      if (parts.length === 3) {
        let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        const payloadStr = atob(b64);
        const payload = JSON.parse(payloadStr);
        if (payload?.exp && payload.exp * 1000 <= Date.now()) {
          return true;
        }
      }
    }
    const lastActivity = localStorage.getItem(LAST_ACTIVITY_KEY);
    if (!lastActivity) {
      if (localStorage.getItem('user')) {
        localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
        return false;
      }
      return true;
    }
    const elapsed = Date.now() - parseInt(lastActivity, 10);
    if (isNaN(elapsed) || elapsed >= INACTIVITY_TIMEOUT_MS) {
      return true;
    }
  } catch (_e) {}
  return false;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(() => {
    try {
      if (checkSessionExpired()) {
        localStorage.removeItem('user');
        localStorage.removeItem('token');
        localStorage.removeItem('access_token');
        localStorage.removeItem(LAST_ACTIVITY_KEY);
        clearAdminOtpVerification();
        return null;
      }
      const saved = localStorage.getItem('user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [token, setToken] = useState<string | null>(() => {
    try {
      if (checkSessionExpired()) {
        return null;
      }
      return localStorage.getItem('token');
    } catch {
      return null;
    }
  });

  const [authState, setAuthState] = useState<AuthState>(() => {
    if (checkSessionExpired()) {
      return 'AUTH_UNAUTHENTICATED';
    }
    const savedUser = localStorage.getItem('user');
    return savedUser ? 'AUTHORIZED' : 'INITIALIZING';
  });

  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const isVerifyingRef = useRef(false);

  // Helper to clear error state
  const clearAuthError = useCallback(() => {
    setAuthError(null);
    setAuthNotice(null);
  }, []);

  // Standard login handler
  const login = useCallback((newToken: string | null, newUser: any) => {
    const nowStr = Date.now().toString();
    localStorage.setItem(LAST_ACTIVITY_KEY, nowStr);

    if (newToken) {
      setToken(newToken);
      localStorage.setItem('token', newToken);
    }
    const formattedUser: AuthUser = {
      uid: newUser.uid || `user_${newUser.id || '1'}`,
      name: (newUser.full_name || newUser.name || newUser.displayName || newUser.username || (newUser.email ? newUser.email.split('@')[0] : 'User')).trim(),
      email: newUser.email || '',
      role: newUser.role || 'student',
      isProfileLinked: newUser.isProfileLinked !== undefined ? newUser.isProfileLinked : true,
      id: newUser.id,
      username: newUser.username,
      full_name: newUser.full_name || newUser.name || null,
      displayName: newUser.displayName || newUser.name || null,
      department: newUser.department || null,
      department_id: newUser.department_id || null,
      department_code: newUser.department_code || null,
      department_name: newUser.department_name || null,
      section_id: newUser.section_id || null,
      college: newUser.college || null,
      phone_number: newUser.phone_number || null,
      date_of_birth: newUser.date_of_birth || null,
      institutional_id: newUser.institutional_id || null,
      designation: newUser.designation || null,
      staff_verification_status: newUser.staff_verification_status || 'NOT_SUBMITTED',
      profile_photo: newUser.profile_photo || null,
      photoURL: newUser.photoURL || null,
      // HOD multi-department scope — populated from backend on every login/session
      authorized_department_ids: Array.isArray(newUser.authorized_department_ids)
        ? newUser.authorized_department_ids
        : [],
      authorized_department_codes: Array.isArray(newUser.authorized_department_codes)
        ? newUser.authorized_department_codes
        : [],
      allow_management_audit_access: Boolean(newUser.allow_management_audit_access),
      allow_management_admin_settings: Boolean(newUser.allow_management_admin_settings),
      role_key: newUser.role_key || undefined,
      allowed_pages: Array.isArray(newUser.allowed_pages) ? newUser.allowed_pages : undefined,
      profile_metadata: newUser.profile_metadata || null,
    };
    if (formattedUser.profile_metadata?.timezone) {
      setSavedTimeZonePreference(formattedUser.profile_metadata.timezone);
    }
    setUser(formattedUser);
    // Clear every cached store BEFORE writing new user so old-session data never leaks across re-login
    try {
      const preservedOrigin = sessionStorage.getItem('nec_active_backend_origin');
      sessionStorage.clear();
      if (preservedOrigin) sessionStorage.setItem('nec_active_backend_origin', preservedOrigin);
      sessionStorage.setItem('nec_page_access_synced_at', String(Date.now()));
    } catch (_e) { }
    studentLiveStore.clear();
    clearApiCache();
    clearAllStudentCaches();
    clearContestCache();
    resetRoutePrefetchCache();
    queryClient.clear();
    localStorage.setItem('user', JSON.stringify(formattedUser));
    clearAuthError();
    setAuthState('AUTHORIZED');

    // Notify all app listeners that authentication identity/role changed
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('nec_auth_changed', { detail: { user: formattedUser, action: 'login' } }));
      window.dispatchEvent(new CustomEvent('departments_changed'));
    }

    // Immediately warm up role-accessible pages & APIs right after login
    warmupPriorityRoutes(formattedUser.role, formattedUser);

    // Instantly sync mobile push notification device token to user account
    try {
      import('../services/pushNotifications').then(({ syncTokenToBackend, requestPushPermissionAndSync }) => {
        const isStudent = Boolean(formattedUser.registerNo || String(formattedUser.role || '').toLowerCase().includes('student'));
        const fallbackId = formattedUser.id ? (isStudent ? `STUDENT_${formattedUser.id}` : `STAFF_${formattedUser.id}`) : formattedUser.uid;
        const primaryId = formattedUser.email || formattedUser.registerNo || formattedUser.username || fallbackId;
        if (primaryId) {
          requestPushPermissionAndSync(primaryId);
          try {
            const cachedToken = localStorage.getItem('fcm_device_token');
            if (cachedToken) {
              syncTokenToBackend(cachedToken, primaryId);
            }
          } catch (_e) {}
        }
      }).catch(() => {});
    } catch (_err) {}
  }, [clearAuthError]);

  // Standard logout handler (clears local session immediately so UI never stalls in loading state)
  const logout = useCallback(async () => {
    const prevToken = token || (() => {
      try { return localStorage.getItem('token'); } catch { return null; }
    })();

    setToken(null);
    setUser(null);
    clearAuthError();
    setAuthState('AUTH_UNAUTHENTICATED');

    try {
      localStorage.removeItem('token');
      localStorage.removeItem('access_token');
      localStorage.removeItem('user');
      localStorage.removeItem('admin_user');
      localStorage.removeItem(USER_TIMEZONE_STORAGE_KEY);
      localStorage.removeItem(LAST_ACTIVITY_KEY);
      const preservedOrigin = sessionStorage.getItem('nec_active_backend_origin');
      sessionStorage.clear();
      if (preservedOrigin) sessionStorage.setItem('nec_active_backend_origin', preservedOrigin);
    } catch (_e) { }

    studentLiveStore.clear();
    clearAdminOtpVerification();
    clearApiCache();
    clearAllStudentCaches();
    clearContestCache();
    resetRoutePrefetchCache();
    // Flush all React Query in-memory cache to prevent stale data leaking to next session
    queryClient.clear();

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('nec_auth_changed', { detail: { user: null, action: 'logout' } }));
      window.dispatchEvent(new CustomEvent('departments_changed'));
    }

    // Best-effort server/push cleanup in background (bounded so it never blocks UI)
    void (async () => {
      try {
        const { unregisterDeviceOnLogout } = await import('../services/pushNotifications');
        await Promise.race([unregisterDeviceOnLogout(), new Promise((r) => setTimeout(r, 1500))]);
      } catch (_e) { }

      if (prevToken) {
        try {
          await api.post('/auth/logout', {}, { headers: { Authorization: `Bearer ${prevToken}` }, timeout: 3000 });
        } catch (_err) { }
      }

      try {
        const { getOrInitAuth } = await import('../services/firebase');
        const { signOut: firebaseSignOut } = await import('firebase/auth');
        const activeAuth = getOrInitAuth();
        if (activeAuth?.currentUser) {
          await firebaseSignOut(activeAuth);
        }
      } catch (_err) { }
    })();
  }, [token, clearAuthError]);

  // Automatic 1-Hour Inactivity Timeout & Session Termination Monitor
  useEffect(() => {
    if (authState !== 'AUTHORIZED' && !user) return;

    let lastUpdate = 0;
    const updateActivity = () => {
      const now = Date.now();
      if (now - lastUpdate > 10000) { // Throttle activity writes to once every 10 seconds
        lastUpdate = now;
        localStorage.setItem(LAST_ACTIVITY_KEY, now.toString());
      }
    };

    const activityEvents = ['mousedown', 'keydown', 'scroll', 'touchstart', 'click'];
    activityEvents.forEach((evt) => window.addEventListener(evt, updateActivity, { passive: true }));

    // Periodic check every 30 seconds for inactivity timeout (> 1 hour)
    const checkInterval = setInterval(() => {
      if (checkSessionExpired()) {
        console.warn('[AUTH] 1-Hour Session timeout detected. Auto-terminating session.');
        logout();
        setAuthNotice('Session automatically terminated after 1 hour of inactivity. Please log in again.');
      }
    }, 30000);

    // Immediate check when returning to tab / refocusing window (e.g. reopening after 1-2 days)
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible' || document.hasFocus()) {
        if (checkSessionExpired()) {
          console.warn('[AUTH] Session expired upon tab focus / return. Auto-terminating session.');
          logout();
          setAuthNotice('Session automatically terminated after 1 hour of inactivity. Please log in again.');
        } else {
          updateActivity();
        }
      }
    };

    window.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      activityEvents.forEach((evt) => window.removeEventListener(evt, updateActivity));
      clearInterval(checkInterval);
      window.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [authState, user, logout]);

  // Handle global events: auth_logout, profile updates, and token refresh
  useEffect(() => {
    const handleGlobalLogout = () => {
      logout();
    };
    
    const handleProfileUpdate = (e: any) => {
      if (e.detail) {
        setUser((prev) => {
          if (!prev) return prev;
          const updated = {
            ...prev,
            ...e.detail,
            name: (e.detail.full_name || e.detail.name || prev.name || '').trim(),
            displayName: (e.detail.full_name || e.detail.displayName || prev.displayName || '').trim(),
            full_name: e.detail.full_name || prev.full_name,
            phone_number: e.detail.phone_number !== undefined ? e.detail.phone_number : prev.phone_number,
            date_of_birth: e.detail.date_of_birth !== undefined ? e.detail.date_of_birth : prev.date_of_birth,
            designation: e.detail.designation !== undefined ? e.detail.designation : prev.designation,
            profile_photo: e.detail.profile_photo !== undefined ? e.detail.profile_photo : prev.profile_photo,
            photoURL: e.detail.profile_photo || prev.photoURL,
          };
          localStorage.setItem('user', JSON.stringify(updated));
          return updated;
        });
      }
    };

    const handleTokenRefreshed = (e: any) => {
      if (e.detail) {
        setToken(e.detail);
        localStorage.setItem('token', e.detail);
      }
    };

    const syncMyPageAccess = async () => {
      try {
        const res = await api.get('/settings/my-page-access', {
          headers: { 'Cache-Control': 'no-cache' },
        });
        const pages = res?.data?.allowed_pages;
        const rk = res?.data?.role_key;
        if (Array.isArray(pages)) {
          setUser((prev) => {
            if (!prev) return prev;
            const prevJson = JSON.stringify(prev.allowed_pages || []);
            const nextJson = JSON.stringify(pages);
            if (prevJson === nextJson && prev.role_key === rk) return prev;
            const updated: AuthUser = { ...prev, allowed_pages: pages, role_key: rk || prev.role_key };
            localStorage.setItem('user', JSON.stringify(updated));
            return updated;
          });
        }
      } catch {
        // Ignore silent background sync errors
      }
    };

    const handleRoleAccessUpdated = (event?: Event) => {
      const detailMatrix = (event as CustomEvent<{ matrix?: Record<string, string[]> }> | undefined)?.detail?.matrix;
      if (detailMatrix && typeof detailMatrix === 'object') {
        setUser((prev) => {
          if (!prev) return prev;
          const rk = prev.role_key || normalizeRoleKey(prev.role);
          const nextPages = detailMatrix[rk];
          if (!Array.isArray(nextPages)) return prev;
          const prevJson = JSON.stringify(prev.allowed_pages || []);
          const nextJson = JSON.stringify(nextPages);
          if (prevJson === nextJson && prev.role_key === rk) return prev;
          const updated: AuthUser = { ...prev, allowed_pages: nextPages, role_key: rk };
          localStorage.setItem('user', JSON.stringify(updated));
          return updated;
        });
      }
      if (localStorage.getItem('token')) {
        void syncMyPageAccess();
      }
    };

    const handleRealtimeStaffEvent = async (event?: Event) => {
      const detail = (event as CustomEvent<any> | undefined)?.detail || {};
      const inner = detail?.latest || detail || {};
      const evType = String(inner?.type || detail?.type || '');
      const targetId = inner?.staff_id ?? inner?.entityId ?? inner?.faculty_id ?? inner?.id;
      const targetIds: number[] = Array.isArray(inner?.staff_ids) ? inner.staff_ids.map(Number) : [];

      let currentUid: number | null = null;
      try {
        const raw = localStorage.getItem('user');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.id != null) currentUid = Number(parsed.id);
        }
      } catch (_e) {}

      if (!currentUid || !localStorage.getItem('token')) return;

      const affectsMe =
        (targetId != null && Number(targetId) === currentUid) ||
        (targetIds.length > 0 && targetIds.includes(currentUid)) ||
        evType === 'STAFF_ALLOCATION_UPDATED';

      if (!affectsMe) return;

      if (evType === 'STAFF_DELETED' || (evType === 'STAFF_UPDATED' && inner?.is_active === false)) {
        logout();
        return;
      }

      try {
        const res = await api.get('/auth/session', {
          params: { force_refresh: true, _t: Date.now() },
          headers: { 'Cache-Control': 'no-cache' },
        });
        const sessionUser = res?.data?.user || res?.data;
        if (sessionUser && typeof sessionUser === 'object') {
          setUser((prev) => {
            if (!prev) return prev;
            const merged: AuthUser = {
              ...prev,
              ...sessionUser,
              name: (sessionUser.full_name || sessionUser.name || prev.name || '').trim(),
              displayName: (sessionUser.full_name || sessionUser.displayName || prev.displayName || '').trim(),
            };
            localStorage.setItem('user', JSON.stringify(merged));
            window.dispatchEvent(new CustomEvent('nec_auth_changed', { detail: { user: merged, action: 'sync' } }));
            return merged;
          });
        }
      } catch (err: any) {
        if (err?.response?.status === 401 || err?.response?.status === 403) {
          logout();
        }
      }
    };

    let lastVisibilitySyncAt = Date.now();
    const handleVisibilityPageAccessSync = () => {
      if (document.visibilityState === 'visible') {
        const now = Date.now();
        if (now - lastVisibilitySyncAt > 5000 && localStorage.getItem('token')) {
          lastVisibilitySyncAt = now;
          void syncMyPageAccess();
        }
      }
    };

    if (localStorage.getItem('token')) {
      try {
        const lastSynced = Number(sessionStorage.getItem('nec_page_access_synced_at') || '0');
        if (Date.now() - lastSynced > 10_000) {
          sessionStorage.setItem('nec_page_access_synced_at', String(Date.now()));
          void syncMyPageAccess();
        }
      } catch {
        void syncMyPageAccess();
      }
    }

    window.addEventListener('auth_logout', handleGlobalLogout);
    window.addEventListener('nec_user_profile_updated', handleProfileUpdate);
    window.addEventListener('nec_token_refreshed', handleTokenRefreshed);
    window.addEventListener('role_access_updated', handleRoleAccessUpdated);
    window.addEventListener('nec_staff_updated', handleRealtimeStaffEvent);
    document.addEventListener('visibilitychange', handleVisibilityPageAccessSync);
    
    return () => {
      window.removeEventListener('auth_logout', handleGlobalLogout);
      window.removeEventListener('nec_user_profile_updated', handleProfileUpdate);
      window.removeEventListener('nec_token_refreshed', handleTokenRefreshed);
      window.removeEventListener('role_access_updated', handleRoleAccessUpdated);
      window.removeEventListener('nec_staff_updated', handleRealtimeStaffEvent);
      document.removeEventListener('visibilitychange', handleVisibilityPageAccessSync);
    };
  }, [logout]);

  // Centralized Firebase User Resolution Helper (Checks getRedirectResult, currentUser, onAuthStateChanged, and bounded polling)
  const resolveAuthenticatedFirebaseUser = useCallback(async (authInstance: any): Promise<FirebaseUser | null> => {
    // Step 1: Check getRedirectResult
    try {
      const { getRedirectResult } = await import('firebase/auth');
      const result = await getRedirectResult(authInstance).catch((e) => {
        console.warn('[AUTH RESOLVE] getRedirectResult note:', e?.message || e);
        return null;
      });
      if (result && result.user) {
        console.log('[AUTH RESOLVE] Resolved Firebase user via getRedirectResult');
        return result.user;
      }
    } catch (err) {
      console.warn('[AUTH RESOLVE] Error checking getRedirectResult:', err);
    }

    // Step 2: Check authInstance.currentUser
    if (authInstance.currentUser) {
      console.log('[AUTH RESOLVE] Resolved Firebase user via auth.currentUser');
      return authInstance.currentUser;
    }

    // Step 3: Bounded wait for onAuthStateChanged / currentUser polling
    const { onAuthStateChanged } = await import('firebase/auth');
    return new Promise<FirebaseUser | null>((resolve) => {
      let isSettled = false;

      const unsubscribe = onAuthStateChanged(authInstance, (user) => {
        if (user && !isSettled) {
          isSettled = true;
          unsubscribe();
          console.log('[AUTH RESOLVE] Resolved Firebase user via onAuthStateChanged');
          resolve(user);
        }
      });

      const pollInterval = setInterval(() => {
        if (authInstance.currentUser && !isSettled) {
          isSettled = true;
          clearInterval(pollInterval);
          unsubscribe();
          console.log('[AUTH RESOLVE] Resolved Firebase user via polling auth.currentUser');
          resolve(authInstance.currentUser);
        }
      }, 350);

      // Bounded timeout (6 seconds max wait)
      setTimeout(() => {
        if (!isSettled) {
          isSettled = true;
          clearInterval(pollInterval);
          unsubscribe();
          console.warn('[AUTH RESOLVE] Bounded timeout reached without active Firebase user');
          resolve(null);
        }
      }, 6000);
    });
  }, []);

  // App Initialization & Firebase Auth State Lifecycle
  useEffect(() => {
    let isMounted = true;
    let unsubscribeFirebase: (() => void) | undefined;
    const isBackendExchangingRef = { current: false };

    const performBackendExchange = async (fbUser: FirebaseUser) => {
      if (isBackendExchangingRef.current) return;
      isBackendExchangingRef.current = true;
      setAuthState('AUTHENTICATED_PENDING_BACKEND');

      try {
        console.log('[AUTH] Initiating backend session exchange');
        const idToken = await fbUser.getIdToken();
        const backendRes = await api.post('/auth/google', { id_token: idToken }, { timeout: 35000 });

        if (backendRes.data && backendRes.data.authenticated && isMounted) {
          console.log('[AUTH] Backend session created successfully, establishing user role session');
          login(backendRes.data.access_token || '', backendRes.data.user);
        } else {
          throw new Error('Unable to establish authenticated session with institutional server.');
        }
      } catch (err: any) {
        if (isMounted) {
          console.warn('[AUTH] Backend verification failed:', err);
          try {
            const { getOrInitAuth } = await import('../services/firebase');
            const { signOut: firebaseSignOut } = await import('firebase/auth');
            const authInstance = getOrInitAuth();
            await firebaseSignOut(authInstance);
          } catch (_) {}
          const errMsg = safeDisplayText(err.response?.data?.detail || err.message, 'Google sign-in could not be completed. Please try again.');
          setAuthError(errMsg);
          setAuthState('AUTH_ERROR');
        }
      } finally {
        isBackendExchangingRef.current = false;
      }
    };

    const processAuthLifecycle = async () => {
      try {
        console.log('[AUTH] Starting auth initialization lifecycle');

        const isMobileRedirect = !!(
          sessionStorage.getItem('nec_mobile_google_redirect') ||
          (typeof window !== 'undefined' && (window.location.search.includes('state=') || window.location.search.includes('code=')))
        );
        const isDeepLinkActive = typeof window !== 'undefined' && window.location.href.includes('oauth-callback');
        const storedToken = localStorage.getItem('token');
        const storedUser = localStorage.getItem('user');

        // Fast-path unauthenticated cold loads: avoid downloading/parsing ~207KB Firebase SDK until Google sign-in or active session
        if (!isMobileRedirect && !isDeepLinkActive && (!storedToken || storedToken.trim() === '') && !storedUser) {
          if (isMounted) setAuthState('AUTH_UNAUTHENTICATED');
          return;
        }

        // Fast-path valid backend-issued JWT sessions: skip downloading ~196KB Firebase Auth SDK during mobile boot
        if (!isMobileRedirect && !isDeepLinkActive && storedToken && storedUser) {
          let isFirebaseIdToken = false;
          try {
            const jwtParts = storedToken.split('.');
            if (jwtParts.length === 3) {
              let b64 = jwtParts[1].replace(/-/g, '+').replace(/_/g, '/');
              while (b64.length % 4) b64 += '=';
              const claims = JSON.parse(atob(b64));
              isFirebaseIdToken = Boolean(claims?.firebase || (typeof claims?.iss === 'string' && claims.iss.includes('securetoken.google.com')));
            }
          } catch (_e) { }
          if (!isFirebaseIdToken) {
            if (isMounted) setAuthState('AUTHORIZED');
            return;
          }
        }

        if (isMobileRedirect) {
          console.log('[MOBILE AUTH] Returning from mobile Google redirect flow');
          setAuthState('AUTH_REDIRECT_PROCESSING');
          sessionStorage.removeItem('nec_mobile_google_redirect');

          const { getOrInitAuth } = await import('../services/firebase');
          const authInstance = getOrInitAuth();
          const fbUser = await resolveAuthenticatedFirebaseUser(authInstance);

          if (fbUser && isMounted) {
            await performBackendExchange(fbUser);
            return;
          } else if (isMounted) {
            console.warn('[MOBILE AUTH] Unable to resolve Firebase user after redirect');
            setAuthError('Google sign-in could not be completed. Please try again.');
            setAuthState('AUTH_ERROR');
            return;
          }
        }

        // Standard auth lifecycle listener
        const initFirebaseListener = async () => {
          if (!isMounted) return;
          try {
            const { getOrInitAuth } = await import('../services/firebase');
            const authInstance = getOrInitAuth();
            const { onAuthStateChanged } = await import('firebase/auth');

            unsubscribeFirebase = onAuthStateChanged(authInstance, async (fbUser: FirebaseUser | null) => {
              if (!isMounted) return;

              if (fbUser && fbUser.email) {
                const storedUserStr = localStorage.getItem('user');
                const isDeepLinkActive = typeof window !== 'undefined' && window.location.href.includes('oauth-callback');
                if (!storedUserStr && !isVerifyingRef.current && !isDeepLinkActive) {
                  isVerifyingRef.current = true;
                  await performBackendExchange(fbUser);
                  isVerifyingRef.current = false;
                } else if (storedUserStr) {
                  setAuthState('AUTHORIZED');
                }
              } else {
                if (isVerifyingRef.current) return;

                const storedToken = localStorage.getItem('token');
                
                // FORCE RE-LOGIN if token is missing but we're supposedly logged in (fixes APK state)
                if (!storedToken || storedToken.trim() === '') {
                  console.warn('[AUTH] Missing token in localStorage, forcing re-authentication');
                  localStorage.removeItem('user');
                  if (isMounted) setAuthState('AUTH_UNAUTHENTICATED');
                  return;
                }

                if (storedToken && storedToken.trim() !== '') {
                  try {
                    const res = await api.get('/auth/session', {
                      headers: { 'Cache-Control': 'no-cache' },
                    });
                    if (res && res.data && res.data.authenticated && res.data.user && isMounted) {
                      const u = res.data.user;
                      const formattedUser: AuthUser = {
                        uid: `user_${u.id}`,
                        name: (u.full_name || u.name || u.displayName || u.username || 'User').trim(),
                        email: u.email || '',
                        role: u.role || 'student',
                        isProfileLinked: true,
                        id: u.id,
                        username: u.username,
                        full_name: u.full_name || u.name || null,
                        displayName: u.displayName || u.name || null,
                        department: u.department || null,
                        department_id: u.department_id || null,
                        department_code: u.department_code || null,
                        department_name: u.department_name || null,
                        section_id: u.section_id || null,
                        college: u.college || null,
                        phone_number: u.phone_number || null,
                        date_of_birth: u.date_of_birth || null,
                        profile_photo: u.profile_photo || null,
                        photoURL: u.photoURL || u.profile_photo || null,
                        institutional_id: u.institutional_id || null,
                        designation: u.designation || null,
                        staff_verification_status: u.staff_verification_status || 'NOT_SUBMITTED',
                        authorized_department_ids: Array.isArray(u.authorized_department_ids) ? u.authorized_department_ids : [],
                        authorized_department_codes: Array.isArray(u.authorized_department_codes) ? u.authorized_department_codes : [],
                        allow_management_audit_access: Boolean(u.allow_management_audit_access),
                        allow_management_admin_settings: Boolean(u.allow_management_admin_settings),
                        role_key: u.role_key || undefined,
                        allowed_pages: Array.isArray(u.allowed_pages) ? u.allowed_pages : undefined,
                        profile_metadata: u.profile_metadata || null,
                      };
                      if (formattedUser.profile_metadata?.timezone) {
                        setSavedTimeZonePreference(formattedUser.profile_metadata.timezone);
                      }
                      setUser(formattedUser);
                      localStorage.setItem('user', JSON.stringify(formattedUser));
                      setAuthState('AUTHORIZED');
                      return;
                    }
                  } catch (e) {}
                }

                // Fallback catch - should not reach here due to the force logout above
                if (isMounted) setAuthState('AUTH_UNAUTHENTICATED');

                if (isMounted) setAuthState('AUTH_UNAUTHENTICATED');
              }
            });
          } catch (_e) {
            if (isMounted) {
              const storedUser = localStorage.getItem('user');
              setAuthState(storedUser ? 'AUTHORIZED' : 'AUTH_UNAUTHENTICATED');
            }
          }
        };

        // Defer listener initialization after initial paint for fast LCP when not returning from redirect
        if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
          (window as any).requestIdleCallback(() => initFirebaseListener(), { timeout: 2000 });
        } else {
          setTimeout(initFirebaseListener, 1200);
        }
      } catch (_err) {
        if (isMounted) {
          const storedUser = localStorage.getItem('user');
          setAuthState(storedUser ? 'AUTHORIZED' : 'AUTH_UNAUTHENTICATED');
        }
      }
    };

    processAuthLifecycle();

    return () => {
      isMounted = false;
      if (unsubscribeFirebase) unsubscribeFirebase();
    };
  }, [login, resolveAuthenticatedFirebaseUser]);

  // Safety Timeout: 15s maximum wait for loading states to prevent permanent loading spinners
  useEffect(() => {
    if (authState === 'AUTHENTICATING' || authState === 'AUTHENTICATED_PENDING_BACKEND' || authState === 'AUTH_REDIRECT_PROCESSING') {
      const timeout = setTimeout(() => {
        if (authState === 'AUTHENTICATING' || authState === 'AUTHENTICATED_PENDING_BACKEND' || authState === 'AUTH_REDIRECT_PROCESSING') {
          console.warn('[MOBILE AUTH] Auth process timed out after 15s. Resetting state.');
          isVerifyingRef.current = false;
          setAuthError('Google sign-in could not be completed. Please try again.');
          setAuthState('AUTH_ERROR');
        }
      }, 15000);
      return () => clearTimeout(timeout);
    }
  }, [authState]);

  // Google Sign-In trigger
  const signInWithGoogle = async () => {
    clearAuthError();
    setAuthState('AUTHENTICATING');
    try {
      const { authenticateWithGoogle } = await import('../services/googleAuth');
      const res = await authenticateWithGoogle();
      if (res && res.user) {
        login(res.access_token || '', res.user);
        // login() sets authState to AUTHORIZED, so no further action needed here
      } else {
        // Received a response but no user — treat as failure
        setAuthError('Google sign-in could not be completed. Please try again.');
        setAuthState('AUTH_ERROR');
      }
    } catch (error: any) {
      const msg = error.message || 'Google sign-in could not be completed. Please try again.';
      // Only set AUTH_ERROR if not a redirect flow (redirect flows navigate away — no state to reset)
      if (!msg.startsWith('REDIRECT_IN_PROGRESS')) {
        setAuthError(msg);
        setAuthState('AUTH_ERROR');
      }
    }
    // NOTE: No finally block needed — success path: login() → AUTHORIZED state.
    // Failure/cancel path: AUTH_ERROR set in catch. Redirect path: page navigates away.
  };

  // OTP Send trigger
  const sendOtp = async (emailToUse: string) => {
    clearAuthError();
    setAuthState('AUTHENTICATING');
    try {
      const res = await api.post('/auth/send-otp', { email: emailToUse });
      setAuthState('AUTH_UNAUTHENTICATED');
      return res.data;
    } catch (err: any) {
      const msg = safeDisplayText(err.response?.data?.detail || err.message, 'Failed to send OTP code.');
      setAuthError(msg);
      setAuthState('AUTH_ERROR');
      throw err;
    }
  };

  // OTP Verify trigger
  const verifyOtp = async (emailToUse: string, otpCode: string) => {
    clearAuthError();
    setAuthState('AUTHENTICATING');
    try {
      const res = await api.post('/auth/verify-otp', { email: emailToUse, otp: otpCode });
      login(res.data.access_token, res.data.user);
      return res.data;
    } catch (err: any) {
      const msg = safeDisplayText(err.response?.data?.detail || err.message, 'Invalid verification code.');
      setAuthError(msg);
      setAuthState('AUTH_ERROR');
      throw err;
    }
  };

  const isHodScoped = !!user && [
    'hod', 'department hod', 'department_hod', 'head of department', 'head_of_department', 'placement coordinator', 'placement_coordinator'
  ].includes((user.role || '').trim().toLowerCase());
  const isGlobalAccess = !!user && ['admin', 'administrator', 'super admin', 'super_admin', 'principal', 'management'].includes(
    (user.role || '').trim().toLowerCase()
  );

  const contextValue = useMemo(() => ({
    user,
    token,
    authState,
    authError,
    authNotice,
    login,
    signInWithGoogle,
    sendOtp,
    verifyOtp,
    logout,
    clearAuthError,
    isAuthenticated: authState === 'AUTHORIZED' || !!user,
    isHodScoped,
    isGlobalAccess,
    authorizedDepartmentIds: user?.authorized_department_ids ?? [],
    authorizedDepartmentCodes: user?.authorized_department_codes ?? [],
  }), [user, token, authState, authError, authNotice, login, signInWithGoogle, sendOtp, verifyOtp, logout, clearAuthError, isHodScoped, isGlobalAccess]);

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};
