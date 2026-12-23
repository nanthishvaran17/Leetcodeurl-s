import React, { useState, useEffect, useRef, useCallback } from 'react';
import '../styles/login.css';
import '../styles/login-updates.css';
import {
  Lock, Mail, Eye, EyeOff, AlertCircle,
  ArrowRight, ArrowLeft, RefreshCw, HelpCircle,
  X, Calendar, ChevronRight, Loader2,
  Fingerprint,
  CheckCircle2, ShieldCheck, User, Check
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

import { CollegeLogo } from '../components/CollegeLogo';
import api from '../services/api';
import { isCapacitorNative } from '../config/apiConfig';

const SupportContactModal = React.lazy(() =>
  import('../components/SupportContactModal').then(m => ({ default: m.SupportContactModal }))
);

interface LoginPageProps {
  onSuccess: () => void;
  onClose?: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onSuccess, onClose }) => {
  const { user, isAuthenticated, login, authError, clearAuthError } = useAuth();

  useEffect(() => {
    if (isAuthenticated || user) {
      onSuccess();
    }
  }, [isAuthenticated, user, onSuccess]);

  // Responsive Hero Gate (matched to login.css @media 900px)
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 900
  );
  useEffect(() => {
    const checkViewport = () => {
      setIsDesktopViewport(window.innerWidth >= 900);
    };
    checkViewport();
    window.addEventListener('resize', checkViewport);
    return () => window.removeEventListener('resize', checkViewport);
  }, []);

  // Fix for mobile overscroll showing white body background
  useEffect(() => {
    const originalBg = document.body.style.backgroundColor;
    document.body.style.setProperty('background-color', 'var(--bg-page)', 'important');
    return () => {
      document.body.style.backgroundColor = originalBg;
      // also remove the property if it was empty originally
      if (!originalBg) {
        document.body.style.removeProperty('background-color');
      }
    };
  }, []);

  // Proactive server pre-warm ONLY inside Capacitor native APK (web already hit live origin for index.html)
  useEffect(() => {
    if (!isCapacitorNative()) return;
    let active = true;
    api.get('/health', { timeout: 15000 }).catch(() => {
      if (active) {
        api.get('/system/system-health', { timeout: 10000 }).catch(() => { });
      }
    });
    return () => { active = false; };
  }, []);

  // Auth Mode: 'password' | 'otp'
  const [authMode, setAuthMode] = useState<'password' | 'otp'>('password');

  // Views: 'login' | 'forgot_password' | 'help'
  const [currentView, setCurrentView] = useState<'login' | 'forgot_password' | 'help'>('login');

  // Password Form States
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Native Mobile Biometric & Passkey States
  const [nativeBioAvailable, setNativeBioAvailable] = useState(false);
  const [hasSavedBiometric, setHasSavedBiometric] = useState(false);
  const [biometricLabel, setBiometricLabel] = useState('Fingerprint / Face ID');
  const [savedBioUser, setSavedBioUser] = useState('');
  const [webPasskeySupported, setWebPasskeySupported] = useState(false);
  const [biometricLoading, setBiometricLoading] = useState(false);
  const bioAutoPromptedRef = useRef(false);
  const credPromptedRef = useRef(false);
  const credFocusPromptedRef = useRef(false);
  const credManagerAutoFilledRef = useRef<{ username: string; password: string } | null>(null);

  const getAndroidCredentialManager = () => {
    try {
      return (window as any)?.Capacitor?.Plugins?.CredentialManager || null;
    } catch {
      return null;
    }
  };

  // OTP Form States
  const [otpEmail, setOtpEmail] = useState('');
  const [otpStep, setOtpStep] = useState<'email' | 'verify'>('email');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [requestId, setRequestId] = useState<string>('');
  const [resendCooldown, setResendCooldown] = useState(0);

  // Forgot Password Real Flow States
  const [forgotStep, setForgotStep] = useState<'dob' | 'send_otp' | 'verify_otp' | 'reset_password' | 'success'>('dob');
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [forgotDob, setForgotDob] = useState('');
  const [forgotResetToken, setForgotResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Global UI & Micro-interaction States
  const [loading, setLoading] = useState(false);
  const [authStatusText, setAuthStatusText] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isShaking, setIsShaking] = useState(false);

  // Institutional Support Contact Modal States
  const [isSupportModalOpen, setIsSupportModalOpen] = useState(false);
  const [supportModalCategory, setSupportModalCategory] = useState<'otp' | 'credentials' | 'general'>('otp');

  useEffect(() => {
    if (!onClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSupportModalOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isSupportModalOpen]);

  // Sanitizes technical raw socket/proxy exceptions (e.g. ECONNREFUSED) into friendly actionable alerts
  const extractCleanErrorMessage = (err: any, fallback: string): string => {
    const rawDetail = err?.response?.data?.detail;
    const detail = typeof rawDetail === 'string' ? rawDetail : (rawDetail ? JSON.stringify(rawDetail) : null);
    const msg = err?.message || '';
    if (detail && (detail.includes('ECONNREFUSED') || detail.includes('ECONNRESET') || detail.includes('Failed to fetch') || err?.response?.status === 503)) {
      return 'Cannot reach server. The backend service is currently offline or unreachable. Please tap to retry.';
    }
    if (msg.includes('Network Error') || msg.toLowerCase().includes('failed to fetch')) {
      return 'Cannot reach server. Please check your internet connection and tap to retry.';
    }
    return detail || fallback;
  };

  // Live Stats State — Dynamically loaded from API / local cache with 593 master fallback
  const [liveStats, setLiveStats] = useState<{
    totalStudents: number;
    verifiedStudents: number;
    integrityStatus: string;
    lastUpdated: string;
  }>(() => {
    try {
      const stored = sessionStorage.getItem('nec_live_stats');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && Number(parsed.totalStudents) > 0) return parsed;
      }
    } catch (e) { }
    return {
      totalStudents: 0,
      verifiedStudents: 0,
      integrityStatus: 'PASS',
      lastUpdated: 'Live'
    };
  });

  const digitRefs = [
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null)
  ];

  // 2FA Challenge States & Refs
  const [twoFactorPending, setTwoFactorPending] = useState(false);
  const [twoFactorTempToken, setTwoFactorTempToken] = useState('');
  const [twoFactorDigits, setTwoFactorDigits] = useState<string[]>(['', '', '', '', '', '']);
  const twoFactorDigitRefs = [
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null)
  ];

  // Note: web browsers already connect directly to the live origin; Capacitor pre-warms above.

  // Fetch Live Stats from Public Endpoint dynamically
  useEffect(() => {
    const fetchStats = async () => {
      try {
        const res = await api.get('/public/stats', { timeout: 10000 });
        const data = res.data;
        if (data && !data.error) {
          const total = Number(data?.active || data?.total || 0);
          const verified = Number(data?.verified || data?.with_leetcode_handle || 0);

          if (total > 0) {
            const newStats = {
              totalStudents: total,
              verifiedStudents: verified,
              integrityStatus: 'PASS',
              lastUpdated: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
            };
            setLiveStats(newStats);
            try {
              sessionStorage.setItem('nec_live_stats', JSON.stringify(newStats));
            } catch (e) { }
          }
        }
      } catch {
        // Keep previous value if fetch fails
      }
    };
    fetchStats();
    const interval = setInterval(fetchStats, 5 * 60 * 1000);
    return () => {
      clearInterval(interval);
    };
  }, []);



  // Cooldown timer for OTP resend
  useEffect(() => {
    let timer: any = null;
    if (resendCooldown > 0) {
      timer = setInterval(() => {
        setResendCooldown(prev => prev - 1);
      }, 1000);
    }
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const triggerShake = () => {
    setIsShaking(true);
    setTimeout(() => setIsShaking(false), 600);
  };

  // Helper to mask email for security display
  const maskEmail = (emailStr: string) => {
    if (!emailStr || !emailStr.includes('@')) return emailStr;
    const [name, domain] = emailStr.split('@');
    const maskedName = name.length > 2 ? `${name[0]}***${name[name.length - 1]}` : `${name[0]}***`;
    return `${maskedName}@${domain}`;
  };

  const persistCredentialsForSaveAndBiometric = async (cleanUser: string, cleanPass: string, fullName?: string, accessToken?: string) => {
    // 1. Web browsers only: trigger Chrome / OS "Save password?" prompt asynchronously (skip inside Capacitor localhost WebView)
    if (!isCapacitorNative()) {
      try {
        const PasswordCredentialCtor = (window as any).PasswordCredential;
        if (rememberMe && cleanUser && cleanPass && PasswordCredentialCtor && navigator.credentials?.store) {
          const iconUrl = typeof window !== 'undefined' && window.location?.origin
            ? `${window.location.origin}/android-chrome-192x192.png`
            : undefined;
          const cred = new PasswordCredentialCtor({
            id: cleanUser,
            password: cleanPass,
            name: fullName || cleanUser,
            ...(iconUrl ? { iconURL: iconUrl } : {}),
          });
          void navigator.credentials.store(cred).catch(() => { });
        }
      } catch { }
    }

    // 2. Native Android Google Password Manager (Credential Manager) Save sheet (displays app icon + "Nandha LeetCode Tracker")
    if (rememberMe && cleanUser && cleanPass && isCapacitorNative()) {
      const cm = getAndroidCredentialManager();
      if (cm) {
        try {
          const prevFilled = credManagerAutoFilledRef.current;
          const isSameAsAutofilled = Boolean(
            prevFilled &&
            prevFilled.username.trim().toLowerCase() === cleanUser.trim().toLowerCase() &&
            prevFilled.password === cleanPass
          );
          if (!isSameAsAutofilled && cm.savePassword) {
            await Promise.race([
              cm.savePassword({ username: cleanUser, password: cleanPass }).catch(() => null),
              new Promise((resolve) => setTimeout(resolve, 12000)),
            ]);
          }
        } catch { }
      }
    }

    // 3. Persist identifier locally; store passwords only in Capacitor native hardware keystore (never plaintext in localStorage)
    if (rememberMe) {
      try {
        if (cleanUser) {
          localStorage.setItem('nec_remembered_username', cleanUser);
          localStorage.setItem('nec_biometric_saved_user', cleanUser);
        }
        localStorage.removeItem('nec_remembered_password');
      } catch { }

      if (isCapacitorNative()) {
        void (async () => {
          try {
            const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
            const avail = await NativeBiometric.isAvailable({ useFallback: true });
            if (avail.isAvailable && cleanUser && cleanPass) {
              await NativeBiometric.setCredentials({
                server: 'org.nandhaengg.leetcodesync',
                username: cleanUser,
                password: cleanPass,
              }).catch(() => { });
              localStorage.setItem('biometric_app_lock', 'true');
            }
          } catch { }
        })();
      }

      // Silently enroll persistent server-side device biometric token (pass fresh token to avoid 401 before AuthContext persists it)
      const authHeaders = accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined;
      api.post('/auth/biometric/device-enroll', {}, { headers: authHeaders, timeout: 8000 }).then(r => {
        if (r.data?.device_key) localStorage.setItem('nec_device_biometric_key', r.data.device_key);
      }).catch(() => { });
    } else {
      try {
        localStorage.removeItem('nec_remembered_username');
        localStorage.removeItem('nec_remembered_password');
        localStorage.removeItem('nec_biometric_saved_user');
        localStorage.removeItem('nec_device_biometric_key');
        if (isCapacitorNative()) {
          const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
          await NativeBiometric.deleteCredentials({ server: 'org.nandhaengg.leetcodesync' }).catch(() => { });
        }
      } catch { }
    }
  };

  const handleBiometricQuickSignIn = useCallback(async (isAutoLaunch = false) => {
    setError('');
    setSuccessMsg('');
    setBiometricLoading(true);
    try {
      const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
      await NativeBiometric.verifyIdentity({
        reason: 'Unlock and sign in with Biometrics or Device PIN',
        title: 'Biometric Sign In',
        subtitle: savedBioUser ? `Continue as ${savedBioUser}` : 'Use Fingerprint, Face Unlock, or Device PIN',
        useFallback: true,
        maxAttempts: 5,
      });

      const deviceKey = localStorage.getItem('nec_device_biometric_key');
      if (deviceKey) {
        try {
          setAuthStatusText('Signing in with Biometric Key...');
          const bioRes = await api.post('/auth/biometric/device-login', { device_key: deviceKey }, { timeout: 30000 });
          if (bioRes.data?.access_token) {
            setSuccessMsg('Biometric sign-in verified!');
            const loggedUser = (bioRes.data.user?.email || bioRes.data.user?.username || savedBioUser || '').trim().toLowerCase();
            if (loggedUser) {
              try {
                localStorage.setItem('nec_remembered_username', loggedUser);
                localStorage.setItem('nec_biometric_saved_user', loggedUser);
              } catch { }
            }
            sessionStorage.setItem('nec_skip_bio_lock_once', '1');
            login(bioRes.data.access_token, bioRes.data.user);
            onSuccess();
            return;
          }
        } catch {
          localStorage.removeItem('nec_device_biometric_key');
        }
      }

      // Fallback: retrieve saved credentials from Android Hardware Keystore
      const creds = await NativeBiometric.getCredentials({ server: 'org.nandhaengg.leetcodesync' }).catch(() => null);
      const fallbackUser = creds?.username || localStorage.getItem('nec_remembered_username') || '';
      const fallbackPass = creds?.password || '';
      if (fallbackUser && fallbackPass) {
        setAuthStatusText('Signing in with saved credentials...');
        const loginRes = await api.post('/auth/login', {
          username: fallbackUser.trim().toLowerCase(),
          password: fallbackPass,
        }, { timeout: 60000 });

        if (loginRes.data?.require_2fa) {
          setTwoFactorPending(true);
          setTwoFactorTempToken(loginRes.data.two_factor_temp_token || '');
          setTwoFactorDigits(['', '', '', '', '', '']);
          setSuccessMsg('Biometric verified. Enter your 6-digit authenticator code.');
          return;
        }
        if (loginRes.data?.access_token) {
          sessionStorage.setItem('nec_skip_bio_lock_once', '1');
          login(loginRes.data.access_token, loginRes.data.user);
          api.post(
            '/auth/biometric/device-enroll',
            {},
            { headers: { Authorization: `Bearer ${loginRes.data.access_token}` }, timeout: 8000 }
          ).then(r => {
            if (r.data?.device_key) localStorage.setItem('nec_device_biometric_key', r.data.device_key);
          }).catch(() => { });
          onSuccess();
          return;
        }
      }

      if (!isAutoLaunch) {
        setError('Saved biometric credentials expired. Please sign in once with password and keep "Remember me" checked.');
      }
    } catch (err: any) {
      if (!isAutoLaunch) {
        setError(err?.message || 'Biometric verification cancelled. You can enter your password below.');
      }
    } finally {
      setBiometricLoading(false);
      setAuthStatusText('');
    }
  }, [savedBioUser, login, onSuccess]);

  const handleWebPasskeySignIn = async () => {
    setError('');
    setSuccessMsg('');
    setBiometricLoading(true);
    setAuthStatusText('Waiting for Passkey / Biometrics...');
    try {
      const { startAuthentication } = await import('@simplewebauthn/browser');
      const optRes = await api.post('/auth/passkey/login-options', {
        username: username.trim().toLowerCase() || savedBioUser || undefined,
      });
      const optionsJSON = optRes.data?.options || optRes.data;
      const assertion = await startAuthentication({ optionsJSON });
      const verRes = await api.post('/auth/passkey/login-verify', assertion);
      if (verRes.data?.access_token) {
        setSuccessMsg('Passkey verified! Signing in...');
        sessionStorage.setItem('nec_skip_bio_lock_once', '1');
        login(verRes.data.access_token, verRes.data.user);
        onSuccess();
      } else {
        setError(verRes.data?.message || 'Passkey verification failed.');
      }
    } catch (err: any) {
      setError(extractCleanErrorMessage(err, 'Passkey sign-in cancelled or not registered yet.'));
    } finally {
      setBiometricLoading(false);
      setAuthStatusText('');
    }
  };

  const bioQuickSignInRef = useRef(handleBiometricQuickSignIn);
  bioQuickSignInRef.current = handleBiometricQuickSignIn;

  const handleCredentialManagerSignIn = useCallback(async (isAutoLaunch = false) => {
    if (!isCapacitorNative()) return;
    const cm = getAndroidCredentialManager();
    if (!cm?.getSavedPassword) {
      if (!isAutoLaunch) {
        setError('Google Password Manager is unavailable on this device.');
      }
      return;
    }
    if (!isAutoLaunch) {
      setError('');
      setSuccessMsg('');
    }
    setBiometricLoading(true);
    try {
      const credRes = await cm.getSavedPassword();
      if (!credRes?.found || !credRes.username || !credRes.password) {
        if (!isAutoLaunch && !credRes?.cancelled) {
          setError('No saved password found in Google Password Manager yet. Sign in once to save it.');
        }
        return;
      }

      const savedUser = String(credRes.username).trim();
      const savedPass = String(credRes.password);
      credManagerAutoFilledRef.current = { username: savedUser, password: savedPass };
      setUsername(savedUser);
      setPassword(savedPass);
      setRememberMe(true);
      setAuthStatusText('Signing in with Google Password Manager...');

      const loginRes = await api.post('/auth/login', {
        username: savedUser.toLowerCase(),
        password: savedPass,
      }, { timeout: 60000 });

      if (loginRes.data?.require_2fa) {
        setTwoFactorPending(true);
        setTwoFactorTempToken(loginRes.data.two_factor_temp_token || '');
        setTwoFactorDigits(['', '', '', '', '', '']);
        setSuccessMsg('Password filled. Enter your 6-digit authenticator code.');
        return;
      }
      if (loginRes.data?.access_token) {
        await persistCredentialsForSaveAndBiometric(savedUser, savedPass, loginRes.data.user?.full_name, loginRes.data.access_token);
        sessionStorage.setItem('nec_skip_bio_lock_once', '1');
        login(loginRes.data.access_token, loginRes.data.user);
        onSuccess();
      }
    } catch (err: any) {
      if (!isAutoLaunch) {
        setError(extractCleanErrorMessage(err, 'Could not sign in with saved password.'));
      }
    } finally {
      setBiometricLoading(false);
      setAuthStatusText('');
    }
  }, [login, onSuccess]);

  const credSignInRef = useRef(handleCredentialManagerSignIn);
  credSignInRef.current = handleCredentialManagerSignIn;

  const handleCredentialFieldFocus = useCallback(() => {
    if (!isCapacitorNative()) return;
    if (loading || biometricLoading || password || credFocusPromptedRef.current) return;
    credFocusPromptedRef.current = true;
    credSignInRef.current(true);
  }, [loading, biometricLoading, password]);

  // Load remembered username (and purge any legacy plaintext password key) on mount
  useEffect(() => {
    try {
      localStorage.removeItem('nec_remembered_password');
      const savedUser = localStorage.getItem('nec_remembered_username') || localStorage.getItem('nec_biometric_saved_user') || '';
      if (savedUser) {
        setUsername(savedUser);
        setSavedBioUser(savedUser);
      }
    } catch { }

    if (isCapacitorNative()) {
      import('@capgo/capacitor-native-biometric').then(async ({ NativeBiometric }) => {
        let bioPrompted = false;
        try {
          const avail = await NativeBiometric.isAvailable({ useFallback: true });
          if (avail.isAvailable) {
            setNativeBioAvailable(true);
            const bType = avail.biometryType;
            if (bType === 3 || bType === 1) setBiometricLabel('Fingerprint Unlock');
            else if (bType === 4 || bType === 2) setBiometricLabel('Face Unlock');
            else setBiometricLabel('Biometric / PIN Unlock');

            const hasKey = Boolean(localStorage.getItem('nec_device_biometric_key'));
            const savedCredRes = await NativeBiometric.isCredentialsSaved({ server: 'org.nandhaengg.leetcodesync' }).catch(() => ({ isSaved: false }));
            const hasPass = Boolean(localStorage.getItem('nec_remembered_password'));
            const ready = hasKey || savedCredRes.isSaved || hasPass;
            setHasSavedBiometric(ready);
            if (ready && !bioAutoPromptedRef.current && localStorage.getItem('biometric_app_lock') !== 'false') {
              bioAutoPromptedRef.current = true;
              bioPrompted = true;
              setTimeout(() => { bioQuickSignInRef.current(true); }, 50);
            }
          }
        } catch { }

        // If no local biometric session is active, automatically check Google Password Manager saved accounts
        if (!bioPrompted && !credPromptedRef.current) {
          credPromptedRef.current = true;
          setTimeout(() => { credSignInRef.current(true); }, 80);
        }
      }).catch(() => {
        if (!credPromptedRef.current) {
          credPromptedRef.current = true;
          setTimeout(() => { credSignInRef.current(true); }, 80);
        }
      });
    } else {
      setWebPasskeySupported(typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function');
    }
  }, []);



  // 1. Password Login Handler
  const handlePasswordLogin = async (e: React.FormEvent) => {
    if (e?.preventDefault) e.preventDefault();
    setError('');
    setSuccessMsg('');

    // Fallback to DOM input values if browser autofilled credentials without triggering React state onChange
    const domUser = ((document.getElementById('userId') || document.getElementById('institutionalEmail')) as HTMLInputElement)?.value?.trim() || '';
    const domPass = (document.getElementById('password') as HTMLInputElement)?.value || '';
    const cleanUser = username.trim() || domUser;
    const cleanPass = password || domPass;

    if (cleanUser && !username) setUsername(cleanUser);
    if (cleanPass && !password) setPassword(cleanPass);

    if (!cleanUser || !cleanPass) {
      triggerShake();
      setError('Please enter your institutional email or username and password.');
      return;
    }

    setLoading(true);
    setAuthStatusText('Signing in...');

    try {
      const res = await api.post('/auth/login', {
        username: cleanUser.toLowerCase(),
        password: cleanPass
      }, { timeout: 60000 });

      if (res.data?.require_2fa) {
        setTwoFactorPending(true);
        setTwoFactorTempToken(res.data.two_factor_temp_token || '');
        setTwoFactorDigits(['', '', '', '', '', '']);
        setSuccessMsg('Identity verified. Please enter the 6-digit code from Google Authenticator.');
        setError('');
        setTimeout(() => {
          twoFactorDigitRefs[0]?.current?.focus();
        }, 150);
        return;
      }

      if (res.data?.access_token) {
        setAuthStatusText('Authenticating...');
        setSuccessMsg('Authentication verified. Directing to workspace...');
        await persistCredentialsForSaveAndBiometric(cleanUser, cleanPass, res.data.user?.full_name, res.data.access_token);
        sessionStorage.setItem('nec_skip_bio_lock_once', '1');
        if (!isCapacitorNative() && typeof window !== 'undefined' && (window.location.hash === '#/login' || window.location.pathname === '/login')) {
          try {
            window.history.replaceState({}, '', '/#/dashboard');
          } catch { }
        }
        login(res.data.access_token, res.data.user);
        onSuccess();
      }
    } catch (err: any) {
      const status = err?.response?.status;
      const rawDetail = err?.response?.data?.detail;
      const detail = typeof rawDetail === 'string' ? rawDetail : (rawDetail ? JSON.stringify(rawDetail) : null);
      const errMsg = err?.message || 'unknown';
      console.error(`[LOGIN_ERROR] status=${status} detail=${detail} message=${errMsg}`);

      if (detail && (detail.includes('ECONNREFUSED') || detail.includes('ECONNRESET') || detail.includes('Failed to fetch') || status === 503)) {
        setError('Cannot reach server. The backend service is currently offline or unreachable. Please tap to retry.');
      } else if (detail) {
        setError(detail);
      } else if (status === 401 || status === 403) {
        setError('Invalid institutional email/username or password.');
      } else if (err?.code === 'ECONNABORTED' || errMsg.toLowerCase().includes('timeout')) {
        setError('Server response timed out. Please tap to retry.');
      } else if (!err.response || errMsg.toLowerCase().includes('network error') || errMsg.toLowerCase().includes('failed to fetch')) {
        setError('Cannot reach server. Please check your internet connection and tap to retry.');
      } else {
        setError(`Login failed (${errMsg || status || 'network issue'}). Please try again.`);
      }
      triggerShake();
    } finally {
      setLoading(false);
      setAuthStatusText('');
    }
  };

  // 2. OTP Send & Verify Handlers
  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const cleanEmail = otpEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      triggerShake();
      setError('Please enter a valid registered institutional email address.');
      return;
    }

    setLoading(true);
    setAuthStatusText('Dispatching secure OTP code...');
    try {
      const res = await api.post('/auth/send-otp', { email: cleanEmail }, { timeout: 45000 });
      const masked = res.data?.masked_email || maskEmail(cleanEmail);
      setRequestId(res.data?.request_id || `req_${Date.now()}`);
      setSuccessMsg(`Verification code sent to ${masked}. Please check your inbox.`);
      setOtpStep('verify');
      setResendCooldown(30);
      setTimeout(() => digitRefs[0].current?.focus(), 150);
    } catch (err: any) {
      triggerShake();
      setError(extractCleanErrorMessage(err, 'Failed to send OTP code. Please verify your email.'));
    } finally {
      setLoading(false);
      setAuthStatusText('');
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const fullOtp = otpDigits.join('');
    if (fullOtp.length !== 6) {
      triggerShake();
      setError('Please enter the 6-digit verification code.');
      return;
    }

    setLoading(true);
    setAuthStatusText('Verifying OTP code...');
    try {
      const res = await api.post('/auth/verify-otp', {
        email: otpEmail.trim().toLowerCase(),
        otp: fullOtp,
        request_id: requestId
      }, { timeout: 35000 });

      if (res.data && res.data.access_token) {
        setAuthStatusText('Authentication verified - Directing to workspace...');
        setSuccessMsg('OTP verified successfully!');
        const otpUserIdentifier = (res.data.user?.email || otpEmail.trim() || res.data.user?.username || '').toLowerCase();
        await persistCredentialsForSaveAndBiometric(otpUserIdentifier, '', res.data.user?.full_name, res.data.access_token);
        sessionStorage.setItem('nec_skip_bio_lock_once', '1');
        login(res.data.access_token, res.data.user);
        onSuccess();
        return;
      }
    } catch (err: any) {
      triggerShake();
      setError(extractCleanErrorMessage(err, 'Invalid or expired verification code.'));
    } finally {
      setLoading(false);
      setAuthStatusText('');
    }
  };

  const handleDigitChange = (index: number, value: string) => {
    const cleanVal = value.replace(/\D/g, '');
    if (!cleanVal) {
      const newDigits = [...otpDigits];
      newDigits[index] = '';
      setOtpDigits(newDigits);
      return;
    }
    const digit = cleanVal[cleanVal.length - 1];
    const newDigits = [...otpDigits];
    newDigits[index] = digit;
    setOtpDigits(newDigits);

    if (index < 5 && digit) {
      digitRefs[index + 1].current?.focus();
    }
  };

  const handleTwoFactorDigitChange = (index: number, value: string) => {
    const cleanVal = value.replace(/\D/g, '');
    if (!cleanVal) {
      const newDigits = [...twoFactorDigits];
      newDigits[index] = '';
      setTwoFactorDigits(newDigits);
      return;
    }
    const digit = cleanVal[cleanVal.length - 1];
    const newDigits = [...twoFactorDigits];
    newDigits[index] = digit;
    setTwoFactorDigits(newDigits);
    setError('');

    if (index < 5 && digit) {
      twoFactorDigitRefs[index + 1].current?.focus();
    }

    if (index === 5 && digit && newDigits.every(d => d !== '')) {
      handleTwoFactorChallengeSubmit(newDigits.join(''));
    }
  };

  const handleTwoFactorChallengeSubmit = async (codeOverride?: string) => {
    const code = (codeOverride || twoFactorDigits.join('')).trim();
    if (code.length !== 6) {
      triggerShake();
      setError('Please enter all 6 digits from your authenticator app.');
      return;
    }

    setLoading(true);
    setAuthStatusText('Verifying 2FA Security Token...');
    try {
      const res = await api.post('/auth/2fa/challenge', {
        temp_token: twoFactorTempToken,
        code
      });
      if (res.data?.access_token) {
        setAuthStatusText('Authentication verified - Directing to workspace...');
        setSuccessMsg('2FA verified successfully!');
        await persistCredentialsForSaveAndBiometric(username.trim(), password, res.data.user?.full_name, res.data.access_token);
        sessionStorage.setItem('nec_skip_bio_lock_once', '1');
        login(res.data.access_token, res.data.user);
        onSuccess();
      }
    } catch (err: any) {
      triggerShake();
      setError(extractCleanErrorMessage(err, 'Invalid 2FA code. Please check Google Authenticator.'));
    } finally {
      setLoading(false);
      setAuthStatusText('');
    }
  };

  // 3. Forgot Password Handlers
  const handleForgotVerifyDob = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const cleanId = forgotIdentifier.trim();
    const cleanDob = forgotDob.trim();

    if (!cleanId) {
      triggerShake();
      setError('Please enter your Staff ID or registered institutional email.');
      return;
    }

    const dobParts = cleanDob.split('/');
    if (dobParts.length !== 3 || dobParts[0].length !== 2 || dobParts[1].length !== 2 || dobParts[2].length !== 4) {
      triggerShake();
      setError('Please enter a valid Date of Birth (DD/MM/YYYY).');
      return;
    }
    const backendDob = `${dobParts[2]}-${dobParts[1]}-${dobParts[0]}`;

    setLoading(true);
    setAuthStatusText('Verifying identity & Date of Birth...');
    try {
      const res = await api.post('/auth/forgot-password/verify-dob', {
        identifier: cleanId,
        name: cleanId,
        date_of_birth: backendDob
      });
      if (res.data?.reset_token) {
        setForgotResetToken(res.data.reset_token);
      }
      setForgotStep('reset_password');
      setSuccessMsg('Identity verified! Please set your new password.');
    } catch (err: any) {
      triggerShake();
      setError(extractCleanErrorMessage(err, 'Identity verification failed. Please check your Staff ID / Email and Date of Birth.'));
    } finally {
      setLoading(false);
      setAuthStatusText('');
    }
  };

  const handleForgotVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const rawOtp = forgotResetToken.trim();
    if (rawOtp.length < 6) {
      triggerShake();
      setError('Please enter the 6-digit verification code.');
      return;
    }

    setLoading(true);
    setAuthStatusText('Validating reset code...');
    try {
      const res = await api.post('/auth/forgot-password/verify', {
        identifier: forgotIdentifier.trim(),
        otp: rawOtp
      });
      if (res.data && res.data.reset_token) {
        setForgotResetToken(res.data.reset_token);
      }
      setForgotStep('reset_password');
      setSuccessMsg('Reset code verified. Please set your new password.');
    } catch (err: any) {
      triggerShake();
      setError(extractCleanErrorMessage(err, 'Invalid or expired verification code. Please try again.'));
    } finally {
      setLoading(false);
      setAuthStatusText('');
    }
  };

  const handleForgotResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (newPassword.trim().length < 8) {
      triggerShake();
      setError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      triggerShake();
      setError('Passwords do not match. Please re-enter.');
      return;
    }

    setLoading(true);
    setAuthStatusText('Updating password credentials...');
    try {
      await api.post('/auth/forgot-password/reset', {
        identifier: forgotIdentifier.trim(),
        otp: forgotResetToken.trim(),
        reset_token: forgotResetToken.trim(),
        new_password: newPassword
      });
      credManagerAutoFilledRef.current = null;
      credFocusPromptedRef.current = false;
      setForgotStep('success');
      setSuccessMsg('Your password has been successfully updated!');
    } catch (err: any) {
      triggerShake();
      setError(extractCleanErrorMessage(err, 'Failed to reset password. Please start over.'));
    } finally {
      setLoading(false);
      setAuthStatusText('');
    }
  };

  const handleNavigateBack = useCallback((): boolean => {
    if (isSupportModalOpen) {
      setIsSupportModalOpen(false);
      return true;
    }
    if (currentView === 'forgot_password') {
      if (forgotStep === 'reset_password' || forgotStep === 'verify_otp') {
        setForgotStep('dob');
        setNewPassword('');
        setConfirmPassword('');
        setError('');
        setSuccessMsg('');
        return true;
      } else {
        setCurrentView('login');
        setAuthMode('password');
        setForgotStep('dob');
        setForgotIdentifier('');
        setForgotDob('');
        setError('');
        setSuccessMsg('');
        return true;
      }
    } else if (currentView === 'help') {
      setCurrentView('login');
      setError('');
      setSuccessMsg('');
      return true;
    } else if (authMode !== 'password' || twoFactorPending) {
      setAuthMode('password');
      setTwoFactorPending(false);
      setTwoFactorDigits(['', '', '', '', '', '']);
      setOtpDigits(['', '', '', '', '', '']);
      setError('');
      setSuccessMsg('');
      return true;
    }
    return false;
  }, [isSupportModalOpen, currentView, forgotStep, authMode, twoFactorPending]);

  // Sync back button handler for Android Hardware Back & Capacitor
  useEffect(() => {
    (window as any).__login_page_go_back__ = handleNavigateBack;
    return () => {
      delete (window as any).__login_page_go_back__;
    };
  }, [handleNavigateBack]);

  // Handle browser popstate / back gestures
  useEffect(() => {
    const handlePopState = () => {
      handleNavigateBack();
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [handleNavigateBack]);

  // Push history state when navigating sub-views so browser back works
  useEffect(() => {
    if (currentView !== 'login') {
      window.history.pushState({ view: currentView, step: forgotStep }, '');
    }
  }, [currentView, forgotStep]);

  return (
    <div
      className={`login-page-container ${isCapacitorNative() ? 'is-capacitor' : ''}`}
      role={onClose ? 'dialog' : undefined}
      aria-modal={onClose ? true : undefined}
      aria-label={onClose ? 'Sign in to workspace' : undefined}
    >

      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close login modal"
          className="fixed top-[max(1rem,calc(env(safe-area-inset-top,0px)+0.5rem))] right-4 z-[99999] p-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 hover:text-white border border-slate-700 cursor-pointer transition-colors flex items-center justify-center"
        >
          <X className="w-5 h-5" />
        </button>
      )}
      {!isDesktopViewport && (
        <>
          <img
            src="/nandha_aerial_bg_mobile.webp"
            alt="Nandha Campus Aerial View"
            className="mobile-lcp-hero hide-on-desktop"
            loading="eager"
            fetchPriority="high"
            decoding="async"
            width={640}
            height={360}
          />
          <div className="mobile-lcp-hero-overlay hide-on-desktop" aria-hidden="true" />
          {/* ========================================================
              MOBILE HERO / HEADER: Official Floating Institutional Branding
              ======================================================== */}
          <div
            className="mobile-top-branding hide-on-desktop"
            role="banner"
          >
            <div className="mobile-jubilee-badge">
              <picture>
                <source srcSet="/nec_25_logo.webp" type="image/webp" />
                <img
                  src="/nec_25_logo.webp"
                  alt="25 NEC Silver Jubilee"
                  className="mobile-jubilee-img"
                  loading="eager"
                  fetchPriority="high"
                  decoding="async"
                  width={70}
                  height={70}
                  onError={(e) => {
                    // Fallback to CollegeLogo if image fails
                    (e.target as HTMLElement).style.display = 'none';
                  }}
                />
              </picture>
            </div>
            <span className="mobile-eyebrow">INSTITUTIONAL PORTAL</span>
            <h1 className="mobile-title">Nandha LeetCode Tracker</h1>
            <p className="mobile-subtitle">Nandha Engineering College (Autonomous), Erode</p>
          </div>
        </>
      )}

      {/* Main Login Frame / Card */}
      <main className="login-frame" role="main">
        {/* ========================================================
            DESKTOP LEFT HERO PANEL
            ======================================================== */}
        {isDesktopViewport && (
          <div className="panel-left hide-on-mobile">
            <img
              src="/nandha_aerial_bg.webp"
              alt="Nandha Campus Aerial View"
              className="panel-left-bg-img"
              loading="eager"
              fetchPriority="high"
              decoding="async"
              width={854}
              height={480}
            />
            <div className="grid-texture"></div>
            <svg className="seal" viewBox="0 0 200 200" aria-hidden="true">
              <circle cx="100" cy="100" r="95" fill="none" stroke="#eae7de" strokeWidth="1" />
              <circle cx="100" cy="100" r="80" fill="none" stroke="#eae7de" strokeWidth="1" />
              <circle cx="100" cy="100" r="80" fill="none" stroke="#eae7de" strokeWidth="0.5" strokeDasharray="2 4" />
              <text x="100" y="30" fill="#eae7de" fontSize="9" fontFamily="Inter, sans-serif" textAnchor="middle">VERIFIED | AUDITED | TRACKED</text>
              <text x="100" y="178" fill="#eae7de" fontSize="9" fontFamily="Inter, sans-serif" textAnchor="middle">NANDHA ENGINEERING COLLEGE</text>
            </svg>

            <div className="left-panel-content">
              <div className="brand-row">
                <div>
                  <CollegeLogo className="brand-mark" size={48} />
                </div>
                <div className="brand-text">
                  <p className="eyebrow">INSTITUTIONAL PORTAL</p>
                  <p className="name">Nandha LeetCode Tracker</p>
                  <p className="sub">Nandha Engineering College (Autonomous), Erode</p>
                </div>
              </div>

              <div className="headline">
                <span className="kicker">
                  Live Contest Sync | Telemetry
                </span>
                <h1>
                  <span className="block">Every submission,</span>
                  <span className="block">verified and on record.</span>
                </h1>
                <p>
                  Real-time LeetCode contest telemetry, automated roster verification, and institutional benchmark analytics across all academic cohorts.
                </p>
              </div>

              <div className="audit-log">
                <div className="audit-row audit-row--blue">
                  <span className="label">Engineers tracked<span className="desc">Live rating & contest sync</span></span>
                  <span className="value value--blue" style={{ minWidth: '3.2ch', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {liveStats && liveStats.totalStudents > 0 ? liveStats.totalStudents.toLocaleString('en-IN') : '...'}
                  </span>
                </div>
                <div className="audit-row audit-row--green">
                  <span className="label">Sunday Contest Engine<span className="desc">Official 08:00 AM IST verification</span></span>
                  <span className="value value--green">ACTIVE</span>
                </div>
                <div className="audit-row audit-row--amber">
                  <span className="label">Institutional Roster<span className="desc">
                    {liveStats && liveStats.verifiedStudents > 0 ? `${liveStats.verifiedStudents.toLocaleString('en-IN')} verified profiles` : 'Loading verified profiles...'}
                  </span></span>
                  <span className="value value--amber">{liveStats ? liveStats.integrityStatus : 'PASS'}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================
            RIGHT LOGIN PANEL (Frosted Glass Card Surface)
            ======================================================== */}
        <div className={`panel-right ${isShaking ? 'shake-anim' : ''}`}>
          <div className="login-content-wrapper">
            <div className="form-head">
              <div className="form-head-title-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', flex: 1, minWidth: 0 }}>
                  {(currentView !== 'login' || authMode !== 'password' || twoFactorPending) && (
                    <button
                      type="button"
                      onClick={() => handleNavigateBack()}
                      className="login-back-btn"
                      aria-label="Back"
                      title="Back"
                    >
                      <ArrowLeft size={18} strokeWidth={2.5} />
                    </button>
                  )}
                  <h2>
                    {currentView === 'help'
                      ? 'Institutional Help Desk'
                      : (currentView === 'forgot_password'
                        ? (forgotStep === 'reset_password' ? 'Set New Password' : 'Reset Staff Password')
                        : 'Sign in to your workspace')}
                  </h2>
                </div>
              </div>
              <p>
                {currentView === 'help'
                  ? 'Support for authorized personnel, faculty, and department staff.'
                  : (currentView === 'forgot_password'
                    ? (forgotStep === 'reset_password'
                      ? 'Identity verified. Enter and confirm your new secure password.'
                      : 'Verify your identity with your Staff ID / Email and Date of Birth.')
                    : 'Use your institutional credentials to authenticate.')}
              </p>
            </div>

            {(error || authError) && (
              <div
                key="error"
                className="error-banner select-text"
                role="alert"
                onClick={(e) => e.stopPropagation()}
              >
                <AlertCircle size={18} className="shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                <div className="flex-1 min-w-0 space-y-1.5 text-left">
                  <p className="text-xs font-bold leading-normal text-rose-900 dark:text-rose-100">{error || authError}</p>
                  {((error || authError || '').toLowerCase().includes('cannot reach server') ||
                    (error || authError || '').toLowerCase().includes('network error') ||
                    (error || authError || '').toLowerCase().includes('timed out') ||
                    (error || authError || '').toLowerCase().includes('retry')) && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (currentView === 'forgot_password') {
                            if (forgotStep === 'dob') handleForgotVerifyDob(e as any);
                            else if (forgotStep === 'verify_otp') handleForgotVerifyOtp(e as any);
                            else if (forgotStep === 'reset_password') handleForgotResetPassword(e as any);
                          } else if (authMode === 'otp') {
                            if (otpStep === 'email') handleSendOtp(e as any);
                            else handleVerifyOtp(e as any);
                          } else if (twoFactorPending) {
                            handleTwoFactorChallengeSubmit();
                          } else {
                            handlePasswordLogin(e);
                          }
                        }}
                        className="inline-flex items-center space-x-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 px-3 py-1.5 rounded-lg transition-colors cursor-pointer select-none disabled:opacity-60 disabled:cursor-not-allowed mt-1 touch-manipulation"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 text-white ${loading ? 'animate-spin' : ''}`} />
                        <span className="text-white font-semibold">{loading ? 'Retrying...' : 'Tap to retry now'}</span>
                      </button>
                    )}
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setError('');
                    clearAuthError();
                  }}
                  className="banner-close-btn p-1.5 ml-2 hover:bg-rose-500/20 rounded-lg transition-colors"
                  aria-label="Dismiss error"
                >
                  <X size={16} />
                </button>
              </div>
            )}

            {successMsg && (
              <div
                key="success"
                className="success-banner"
                role="status"
              >
                <CheckCircle2 size={18} className="shrink-0" />
                <span className="flex-1 min-w-0">{successMsg}</span>
                <button
                  type="button"
                  onClick={() => setSuccessMsg('')}
                  className="banner-close-btn"
                  aria-label="Dismiss success message"
                >
                  <X size={16} />
                </button>
              </div>
            )}

            {/* VIEW: Main Login */}
            {currentView === 'login' && (
              <div
                key="login"
                className="view-wrapper"
              >
                {/* Segmented Control Tabs */}
                <div className="tabs" role="tablist" aria-label="Login authentication method">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMode === 'password'}
                    className={authMode === 'password' ? 'active' : ''}
                    onClick={() => { setAuthMode('password'); setError(''); clearAuthError(); }}
                  >
                    Password
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMode === 'otp'}
                    className={authMode === 'otp' ? 'active' : ''}
                    onClick={() => { setAuthMode('otp'); setError(''); clearAuthError(); }}
                  >
                    Secure OTP
                  </button>
                </div>

                {/* Password Form or 2FA Challenge */}
                {authMode === 'password' ? (
                  twoFactorPending ? (
                    <form onSubmit={(e) => { e.preventDefault(); handleTwoFactorChallengeSubmit(); }} noValidate>
                      <div className="text-center pb-3">
                        <div className="w-12 h-12 rounded-2xl bg-brand-500/10 border border-brand-500/20 text-brand-600 dark:text-brand-400 flex items-center justify-center mx-auto mb-2.5">
                          <ShieldCheck size={26} />
                        </div>
                        <h3 className="text-sm font-black text-slate-800 dark:text-slate-100">2FA Security Challenge</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          Enter the 6-digit verification code from Google Authenticator or Microsoft Authenticator.
                        </p>
                      </div>

                      <div className="field">
                        <div className="otp-boxes-row">
                          {twoFactorDigits.map((digit, index) => (
                            <input
                              key={index}
                              ref={twoFactorDigitRefs[index]}
                              aria-label={`Authenticator digit ${index + 1} of 6`}
                              type="text"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              pattern="\d{1}"
                              maxLength={1}
                              className="otp-box"
                              value={digit}
                              onChange={(e) => handleTwoFactorDigitChange(index, e.target.value)}
                              onPaste={(e) => {
                                const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
                                if (pasted.length > 1) {
                                  e.preventDefault();
                                  const next = ['', '', '', '', '', ''];
                                  pasted.split('').forEach((c, idx) => { next[idx] = c; });
                                  setTwoFactorDigits(next);
                                  twoFactorDigitRefs[Math.min(5, pasted.length - 1)].current?.focus();
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Backspace' && !digit && index > 0) {
                                  twoFactorDigitRefs[index - 1].current?.focus();
                                }
                              }}
                              disabled={loading}
                              required
                            />
                          ))}
                        </div>
                      </div>

                      <button className="submit-btn" type="submit" disabled={loading}>
                        {loading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin shrink-0" size={18} />
                            <span>{authStatusText || 'Verifying 2FA...'}</span>
                          </>
                        ) : (
                          <>
                            <span>Verify &amp; Sign In</span>
                            <ArrowRight size={18} strokeWidth={2.5} className="btn-arrow" />
                          </>
                        )}
                      </button>

                      <div className="text-center pt-2">
                        <button
                          type="button"
                          onClick={() => {
                            setTwoFactorPending(false);
                            setTwoFactorDigits(['', '', '', '', '', '']);
                            setError('');
                            setSuccessMsg('');
                          }}
                          className="text-xs font-bold text-slate-500 hover:text-brand-500 transition-colors cursor-pointer"
                        >
                          ← Back to Password Login
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      {nativeBioAvailable && hasSavedBiometric ? (
                        <div className="mb-2.5 px-2.5 py-2 rounded-xl border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/75 dark:bg-sky-950/30 flex items-center justify-between gap-2.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-7 h-7 rounded-lg bg-[#0284C7] text-white flex items-center justify-center shrink-0 shadow-xs">
                              <Fingerprint size={15} />
                            </div>
                            <div className="min-w-0 flex items-center gap-1.5">
                              <span className="text-[12px] font-bold text-slate-900 dark:text-white truncate">{biometricLabel}</span>
                              {savedBioUser && (
                                <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate hidden sm:inline"> |  {savedBioUser}</span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={biometricLoading || loading}
                            onClick={() => handleBiometricQuickSignIn(false)}
                            className="no-tap-scale px-2.5 py-1 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-[11px] font-bold shrink-0 transition-colors disabled:opacity-60 cursor-pointer"
                          >
                            {biometricLoading ? 'Verifying...' : 'Unlock'}
                          </button>
                        </div>
                      ) : nativeBioAvailable ? (
                        <div className="mb-2.5 px-2.5 py-1.5 rounded-xl border border-slate-200/80 dark:border-slate-700/60 bg-slate-50/80 dark:bg-slate-800/40 flex items-center gap-2">
                          <Fingerprint size={14} className="text-[#0284C7] shrink-0" />
                          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            {biometricLabel} available — sign in once with Remember me to activate quick unlock.
                          </span>
                        </div>
                      ) : null}
                      <form id="loginForm" name="login" method="post" action="/auth/login" autoComplete="on" onSubmit={handlePasswordLogin} noValidate>
                        <div className="field">
                          <label htmlFor="userId">Institutional Email or User ID</label>
                          <div className="input-wrap">
                            <Mail className="input-icon" size={19} aria-hidden="true" />
                            <input
                              id="userId"
                              name="username"
                              type="text"
                              value={username}
                              onChange={(e) => setUsername(e.target.value)}
                              onFocus={handleCredentialFieldFocus}
                              placeholder="username or email"
                              autoComplete="username"
                              autoCapitalize="none"
                              autoCorrect="off"
                              enterKeyHint="next"
                              spellCheck={false}
                              required
                              disabled={loading}
                            />
                          </div>
                        </div>

                        <div className="field">
                          <label htmlFor="password">Password</label>
                          <div className="input-wrap">
                            <Lock className="input-icon" size={19} aria-hidden="true" />
                            <input
                              id="password"
                              name="password"
                              type={showPassword ? "text" : "password"}
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              onFocus={handleCredentialFieldFocus}
                              placeholder="••••••••"
                              autoComplete="current-password"
                              enterKeyHint="done"
                              required
                              disabled={loading}
                            />
                            <button
                              type="button"
                              className="toggle-visibility no-tap-scale cursor-pointer z-10"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={(e) => {
                                e.preventDefault();
                                setShowPassword(prev => !prev);
                              }}
                              aria-label={showPassword ? "Hide password" : "Show password"}
                              aria-pressed={showPassword}
                            >
                              {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
                            </button>
                          </div>
                        </div>

                        <div className="row-between">
                          <label className="remember" title="Remember credentials & save for quick biometric unlock">
                            <input
                              type="checkbox"
                              checked={rememberMe}
                              onChange={(e) => setRememberMe(e.target.checked)}
                            />
                            <span>Remember me</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => { setCurrentView('forgot_password'); setForgotStep('dob'); setError(''); setSuccessMsg(''); }}
                            className="forgot"
                          >
                            Forgot password?
                          </button>
                        </div>

                        <button className="submit-btn" type="submit" disabled={loading || biometricLoading}>
                          {loading ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin shrink-0" size={18} />
                              <span>{authStatusText || 'Signing in...'}</span>
                            </>
                          ) : (
                            <>
                              <span>Sign In</span>
                              <ArrowRight size={18} strokeWidth={2.5} className="btn-arrow" />
                            </>
                          )}
                        </button>

                        {isCapacitorNative() && (
                          <button
                            type="button"
                            disabled={loading || biometricLoading}
                            onClick={() => handleCredentialManagerSignIn(false)}
                            className="mt-2.5 w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                          >
                            <Lock size={15} className="text-[#0284C7]" />
                            <span>{biometricLoading ? 'Opening Saved Accounts...' : 'Use Google Saved Password'}</span>
                          </button>
                        )}

                        {webPasskeySupported && !nativeBioAvailable && (
                          <button
                            type="button"
                            disabled={loading || biometricLoading}
                            onClick={handleWebPasskeySignIn}
                            className="mt-2.5 w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                          >
                            <Fingerprint size={16} className="text-[#0284C7]" />
                            <span>{biometricLoading ? 'Verifying Passkey...' : 'Sign In with Passkey / Biometrics'}</span>
                          </button>
                        )}
                      </form>
                    </>
                  )
                ) : (
                  /* OTP Form */
                  <form onSubmit={otpStep === 'email' ? handleSendOtp : handleVerifyOtp} noValidate>
                    <div className="field">
                      <label htmlFor="otpEmail">Institutional Email</label>
                      <div className="input-wrap">
                        <Mail className="input-icon" size={19} aria-hidden="true" />
                        <input
                          id="otpEmail"
                          type="email"
                          value={otpEmail}
                          onChange={(e) => setOtpEmail(e.target.value)}
                          placeholder="faculty@nandhaengg.org"
                          autoComplete="email"
                          autoCapitalize="none"
                          spellCheck={false}
                          required
                          disabled={loading || otpStep === 'verify'}
                        />
                      </div>
                    </div>

                    {otpStep === 'verify' && (
                      <div className="field">
                        <label>6-Digit Secure OTP</label>
                        <div className="otp-boxes-row">
                          {otpDigits.map((digit, index) => (
                            <input
                              key={index}
                              ref={digitRefs[index]}
                              aria-label={`OTP digit ${index + 1} of 6`}
                              type="text"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              pattern="\d{1}"
                              maxLength={1}
                              className="otp-box"
                              value={digit}
                              onChange={(e) => handleDigitChange(index, e.target.value)}
                              onPaste={(e) => {
                                const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
                                if (pasted.length > 1) {
                                  e.preventDefault();
                                  const next = ['', '', '', '', '', ''];
                                  pasted.split('').forEach((c, idx) => { next[idx] = c; });
                                  setOtpDigits(next);
                                  digitRefs[Math.min(5, pasted.length - 1)].current?.focus();
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Backspace' && !digit && index > 0) {
                                  digitRefs[index - 1].current?.focus();
                                }
                              }}
                              disabled={loading}
                              required
                            />
                          ))}
                        </div>
                        <div className="otp-actions-row">
                          <button
                            type="button"
                            onClick={() => { setOtpStep('email'); setOtpDigits(['', '', '', '', '', '']); setError(''); }}
                            className="forgot"
                          >
                            Change Email
                          </button>
                          <button
                            type="button"
                            onClick={handleSendOtp}
                            disabled={loading || resendCooldown > 0}
                            className="forgot"
                          >
                            {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}
                          </button>
                        </div>
                        <div className="text-center pt-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSupportModalCategory('otp');
                              setIsSupportModalOpen(true);
                            }}
                            className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer inline-flex items-center gap-1.5"
                          >
                            <Mail size={12} />
                            <span>Facing OTP delivery issues? Contact Support Desk</span>
                          </button>
                        </div>
                      </div>
                    )}

                    <button
                      className="submit-btn"
                      type="submit"
                      disabled={loading || (otpStep === 'verify' && otpDigits.join('').length !== 6)}
                    >
                      <span>{loading ? 'Processing...' : (otpStep === 'email' ? 'Send OTP Code' : 'Verify & Sign In')}</span>
                      {!loading && <ArrowRight size={18} strokeWidth={2.5} className="btn-arrow" />}
                    </button>
                  </form>

                )}



                {/* Clean Inline Support Link (No bulky card box) */}
                <div className="help-card-row">
                  <button
                    type="button"
                    className="help-inline-link"
                    onClick={() => { setCurrentView('help'); setError(''); }}
                  >
                    <HelpCircle size={15} className="shrink-0 text-[#0284C7]" />
                    <span className="help-inline-muted">Trouble signing in?</span>
                    <span className="help-inline-cta">Contact Support</span>
                  </button>
                </div>
              </div>
            )}

            {/* VIEW: Forgot Password Flow */}
            {currentView === 'forgot_password' && (
              <div
                key="forgot"
                className="view-wrapper"
              >
                {/* Step Indicator */}
                <div className="steps-indicator">
                  {(['dob', 'reset_password', 'success'] as const).map((step, i) => {
                    const stepIdx = ['dob', 'reset_password', 'success'].indexOf(forgotStep as any);
                    const done = i < stepIdx;
                    const active = step === forgotStep;
                    return (
                      <div key={step} className="step-item">
                        <div className={`step-dot ${done ? 'done' : ''} ${active ? 'active' : ''}`}>
                          {done ? '✓' : i + 1}
                        </div>
                        {i < 2 && <div className={`step-line ${done ? 'done' : ''}`} />}
                      </div>
                    );
                  })}
                </div>

                {/* STEP 1: Staff Identity Verification */}
                {forgotStep === 'dob' && (
                  <form onSubmit={handleForgotVerifyDob} noValidate>
                    <p className="step-desc">
                      Enter your <strong>Staff ID or Institutional Email</strong> and <strong>Date of Birth</strong> to verify your credentials and set a new password.
                    </p>
                    <div className="field">
                      <label htmlFor="forgotIdentifier">Staff ID or Institutional Email</label>
                      <div className="input-wrap">
                        <User className="input-icon" size={19} />
                        <input
                          id="forgotIdentifier"
                          type="text"
                          value={forgotIdentifier}
                          onChange={(e) => setForgotIdentifier(e.target.value)}
                          placeholder="Username or official email..."
                          required
                          disabled={loading}
                          autoFocus
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor="forgotDob">Date of Birth (DD/MM/YYYY)</label>
                      <div className="input-wrap">
                        <Calendar className="input-icon" size={19} />
                        <input
                          id="forgotDob"
                          type="text"
                          value={forgotDob}
                          onChange={(e) => {
                            let val = e.target.value.replace(/\D/g, '');
                            if (val.length >= 3 && val.length <= 4) val = val.slice(0, 2) + '/' + val.slice(2);
                            else if (val.length >= 5) val = val.slice(0, 2) + '/' + val.slice(2, 4) + '/' + val.slice(4, 8);
                            setForgotDob(val);
                          }}
                          placeholder="DD/MM/YYYY"
                          maxLength={10}
                          required
                          disabled={loading}
                        />
                      </div>
                    </div>
                    <div className="row-between" style={{ marginTop: '-8px', marginBottom: '16px' }}>
                      <button
                        type="button"
                        onClick={() => { setCurrentView('login'); setAuthMode('password'); setError(''); setSuccessMsg(''); }}
                        className="forgot"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <ArrowLeft size={15} strokeWidth={2.4} className="shrink-0" />
                          <span>Back to Sign In</span>
                        </span>
                      </button>
                    </div>
                    <button className="submit-btn" type="submit" disabled={loading}>
                      <span>{loading ? 'Verifying...' : 'Verify & Continue'}</span>
                      {!loading && <ArrowRight size={18} strokeWidth={2.5} className="btn-arrow" />}
                    </button>
                  </form>
                )}

                {/* STEP 2 (Optional Fallback): Enter OTP */}
                {forgotStep === 'verify_otp' && (
                  <form onSubmit={handleForgotVerifyOtp} noValidate>
                    <div className="text-center" style={{ textAlign: 'center', marginBottom: '16px' }}>
                      <p className="step-desc">
                        Enter the 6-digit reset code to verify your identity.
                      </p>
                    </div>
                    <div className="field">
                      <label htmlFor="resetCode">6-Digit Reset Code</label>
                      <input
                        id="resetCode"
                        type="text"
                        inputMode="numeric"
                        pattern="\d{6}"
                        maxLength={6}
                        value={forgotResetToken}
                        onChange={(e) => setForgotResetToken(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="000000"
                        className="otp-single-input"
                        required
                        disabled={loading}
                        autoFocus
                      />
                    </div>
                    <div className="row-between" style={{ marginTop: '-8px', marginBottom: '16px' }}>
                      <button
                        type="button"
                        onClick={() => { setForgotStep('dob'); setForgotResetToken(''); setError(''); setSuccessMsg(''); }}
                        className="forgot"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <ArrowLeft size={15} strokeWidth={2.4} className="shrink-0" />
                          <span>Change Details</span>
                        </span>
                      </button>
                    </div>
                    <button className="submit-btn" type="submit" disabled={loading || forgotResetToken.length !== 6}>
                      <span>{loading ? 'Verifying...' : 'Verify Code'}</span>
                      {!loading && <ArrowRight size={18} strokeWidth={2.5} className="btn-arrow" />}
                    </button>
                  </form>
                )}

                {/* STEP 3: Set New Password */}
                {forgotStep === 'reset_password' && (
                  <form onSubmit={handleForgotResetPassword} noValidate>
                    <p className="step-desc">
                      Code verified. Choose a new secure password for your workspace account.
                    </p>
                    <div className="field">
                      <label htmlFor="newPass">New Password</label>
                      <div className="input-wrap">
                        <Lock className="input-icon" size={19} />
                        <input
                          id="newPass"
                          type={showPassword ? 'text' : 'password'}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Minimum 8 characters"
                          required
                          disabled={loading}
                          autoFocus
                        />
                        <button
                          type="button"
                          className="toggle-visibility no-tap-scale cursor-pointer z-10"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={(e) => {
                            e.preventDefault();
                            setShowPassword(prev => !prev);
                          }}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          aria-pressed={showPassword}
                        >
                          {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
                        </button>
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor="confPass">Confirm New Password</label>
                      <div className="input-wrap">
                        <Lock className="input-icon" size={19} />
                        <input
                          id="confPass"
                          type={showPassword ? 'text' : 'password'}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Repeat password"
                          required
                          disabled={loading}
                        />
                      </div>
                    </div>
                    <div className="row-between" style={{ marginTop: '-8px', marginBottom: '16px' }}>
                      <button
                        type="button"
                        onClick={() => handleNavigateBack()}
                        className="forgot cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <ArrowLeft size={15} strokeWidth={2.4} className="shrink-0" />
                          <span>Change Details</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentView('login');
                          setAuthMode('password');
                          setForgotStep('dob');
                          setForgotIdentifier('');
                          setForgotDob('');
                          setNewPassword('');
                          setConfirmPassword('');
                          setError('');
                          setSuccessMsg('');
                        }}
                        className="forgot cursor-pointer"
                      >
                        Cancel & Sign In
                      </button>
                    </div>
                    <button
                      className="submit-btn"
                      type="submit"
                      disabled={loading || newPassword !== confirmPassword || newPassword.trim().length < 8}
                    >
                      <span>{loading ? 'Updating...' : 'Save Password & Sign In'}</span>
                      {!loading && <ArrowRight size={18} strokeWidth={2.5} className="btn-arrow" />}
                    </button>
                  </form>
                )}

                {/* STEP 4: Success */}
                {forgotStep === 'success' && (
                  <div className="forgot-success-box">
                    <div className="success-icon-circle">
                      <Check size={32} strokeWidth={3} />
                    </div>
                    <h3>Password Updated Successfully</h3>
                    <p>
                      Your credentials have been updated. You can now sign in with your new password.
                    </p>
                    <button
                      type="button"
                      className="submit-btn"
                      onClick={() => {
                        setCurrentView('login');
                        setAuthMode('password');
                        if (forgotIdentifier) {
                          setUsername(forgotIdentifier.trim());
                        }
                        setPassword('');
                        setError('');
                        setSuccessMsg('Password updated! Please sign in with your new password.');
                        setForgotIdentifier('');
                        setForgotDob('');
                        setForgotResetToken('');
                        setForgotStep('dob');
                        setNewPassword('');
                        setConfirmPassword('');
                      }}
                    >
                      <span>Sign In Now</span>
                      <ArrowRight size={18} strokeWidth={2.5} className="btn-arrow" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* VIEW: Help Desk */}
            {currentView === 'help' && (
              <div
                key="help"
                className="view-wrapper"
              >
                <div className="help-list">
                  <div className="help-list-item">
                    <div className="help-list-title">Faculty & Staff Login Inquiries</div>
                    <div className="help-list-desc">Use your institutional faculty ID or staff username to sign in. In case of handle changes, contact your department HOD or system admin.</div>
                  </div>
                  <div className="help-list-item">
                    <div className="help-list-title">OTP Delivery & Account Recovery</div>
                    <div className="help-list-desc">OTP codes are sent to your registered institutional email. If not received, verify your spam folder, use password reset, or contact support desk.</div>
                  </div>
                  <div
                    className="help-list-item highlight cursor-pointer group hover:border-blue-400 dark:hover:border-blue-400 transition-all active:scale-[0.99] select-none text-left p-3.5 sm:p-4 rounded-xl border border-blue-200/80 dark:border-blue-800/60"
                    onClick={() => {
                      setSupportModalCategory('otp');
                      setIsSupportModalOpen(true);
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSupportModalCategory('otp');
                        setIsSupportModalOpen(true);
                      }
                    }}
                  >
                    {/* Top Header Row: Title & Action Pill */}
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="font-semibold text-sm text-slate-900 dark:text-white tracking-tight leading-snug">
                        Institution Support Desk
                      </span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-blue-100 dark:bg-blue-900/60 text-brand-700 dark:text-blue-200 text-xs font-medium shrink-0 whitespace-nowrap">
                        <span>Compose</span>
                        <ChevronRight size={12} className="shrink-0" />
                      </span>
                    </div>

                    <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
                      IT Administration | Nandha Engineering College (Autonomous)
                    </div>

                    <div className="text-xs font-medium text-brand-700 dark:text-brand-300 mt-1.5 flex items-center gap-1.5">
                      <Mail size={13} className="shrink-0" />
                      <span>Open editable email draft for OTP or login issues</span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="submit-btn secondary-btn"
                  onClick={() => setCurrentView('login')}
                >
                  <span>Return to Sign In</span>
                </button>
              </div>
            )}

            {/* Footer - Desktop */}
            <footer className="login-copyright hide-on-mobile" role="contentinfo">
              <p className="copyright-line">
                &copy; 2026 Nandha Engineering College. All rights reserved.
              </p>
              <div className="flex items-center justify-center gap-3 text-[11px] font-semibold text-slate-500 dark:text-slate-400 my-1">
                <a
                  href="/privacy"
                  onClick={(e) => {
                    e.preventDefault();
                    window.history.pushState({ legalPage: '/privacy' }, '', '/privacy');
                    window.dispatchEvent(new PopStateEvent('popstate'));
                  }}
                  className="hover:text-blue-600 dark:hover:text-blue-400 underline underline-offset-2 transition-colors cursor-pointer"
                >
                  Privacy Policy
                </a>
                <span aria-hidden="true">·</span>
                <a
                  href="/terms"
                  onClick={(e) => {
                    e.preventDefault();
                    window.history.pushState({ legalPage: '/terms' }, '', '/terms');
                    window.dispatchEvent(new PopStateEvent('popstate'));
                  }}
                  className="hover:text-blue-600 dark:hover:text-blue-400 underline underline-offset-2 transition-colors cursor-pointer"
                >
                  Terms of Service
                </a>
              </div>
              <p className="tagline-line">
                LEARN | SERVE | SUCCEED
              </p>
            </footer>

          </div>
        </div>
      </main>

      {/* Minimal Unified Footer - Mobile */}
      <footer className="login-copyright hide-on-desktop mobile-footer-float" role="contentinfo">
        <p className="copyright-line">
          &copy; 2026 Nandha Engineering College. All rights reserved.
        </p>
        <div className="flex items-center justify-center gap-3 text-[11px] font-semibold text-slate-500 dark:text-slate-400 my-1">
          <a
            href="/privacy"
            onClick={(e) => {
              e.preventDefault();
              window.history.pushState({ legalPage: '/privacy' }, '', '/privacy');
              window.dispatchEvent(new PopStateEvent('popstate'));
            }}
            className="hover:text-blue-600 dark:hover:text-blue-400 underline underline-offset-2 transition-colors cursor-pointer"
          >
            Privacy Policy
          </a>
          <span aria-hidden="true">·</span>
          <a
            href="/terms"
            onClick={(e) => {
              e.preventDefault();
              window.history.pushState({ legalPage: '/terms' }, '', '/terms');
              window.dispatchEvent(new PopStateEvent('popstate'));
            }}
            className="hover:text-blue-600 dark:hover:text-blue-400 underline underline-offset-2 transition-colors cursor-pointer"
          >
            Terms of Service
          </a>
        </div>
        <p className="tagline-line">
          LEARN | SERVE | SUCCEED
        </p>
      </footer>

      {/* Institutional Support Contact Modal */}
      {isSupportModalOpen && (
        <React.Suspense fallback={null}>
          <SupportContactModal
            isOpen={isSupportModalOpen}
            onClose={() => setIsSupportModalOpen(false)}
            initialCategory={supportModalCategory}
            userIdentifier={otpEmail || username || forgotIdentifier}
            supportEmail="nanthishvaran17@gmail.com"
          />
        </React.Suspense>
      )}



    </div>
  );
};

export default LoginPage;
