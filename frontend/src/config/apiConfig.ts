/**
 * Centralized API Base URL Configuration
 * SINGLE SOURCE OF TRUTH for all API communications across Website & Capacitor Android APK.
 */

// Primary Production Backend Base URL (Configurable via VITE_API_URL environment variable)
const RAW_ENV_URL = (import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || '').trim();

export const PRODUCTION_BACKEND_URL = RAW_ENV_URL
  ? RAW_ENV_URL.replace(/\/api\/?$/, '').replace(/\/+$/, '')
  : 'https://nandha-leetcode.duckdns.org'; // Direct HTTPS Endpoint (resolves to 13.53.231.6 without 301 CORS failure)

export const FALLBACK_BACKEND_URL = 'https://nandha-leetcode.duckdns.org'; // External HTTPS Production Endpoint

const _normalizeCachedOrigin = (origin: string): string => {
  const clean = origin.replace(/\/api\/?$/, '').replace(/\/+$/, '');
  // Legacy raw HTTP IPs trigger 301 -> HTTPS on EC2 which breaks Android WebView CORS preflight (OPTIONS)
  if (/^http:\/\/(13\.53\.231\.6|10\.11\.16\.250)(:\d+)?$/i.test(clean)) {
    return 'https://nandha-leetcode.duckdns.org';
  }
  return clean;
};

const ACTIVE_ORIGIN_STORAGE_KEY = 'nec_active_backend_origin';
const LAST_FAST_ORIGIN_STORAGE_KEY = 'nec_last_fast_origin_v1';
const LAST_FAST_ORIGIN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
let _activeBackendOrigin: string | null = null;
let _fastHostProbePromise: Promise<string> | null = null;
let _fastHostResolved = false;

export const getActiveBackendOrigin = (): string => {
  if (_activeBackendOrigin) return _activeBackendOrigin;
  try {
    const cached = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(ACTIVE_ORIGIN_STORAGE_KEY) : null;
    if (cached && /^https?:\/\//i.test(cached)) {
      _activeBackendOrigin = _normalizeCachedOrigin(cached);
      _fastHostResolved = true;
      return _activeBackendOrigin;
    }
    // Cold APK / Electron open: immediately reuse last known fast origin (< 24h) at 0ms without blocking first API call
    const persistedRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(LAST_FAST_ORIGIN_STORAGE_KEY) : null;
    if (persistedRaw) {
      const parsed = JSON.parse(persistedRaw);
      if (parsed?.origin && /^https?:\/\//i.test(parsed.origin) && Date.now() - Number(parsed.ts || 0) < LAST_FAST_ORIGIN_MAX_AGE_MS) {
        _activeBackendOrigin = _normalizeCachedOrigin(String(parsed.origin));
        _fastHostResolved = true;
        return _activeBackendOrigin;
      }
    }
  } catch { }
  return PRODUCTION_BACKEND_URL;
};

export const setActiveBackendOrigin = (origin: string): void => {
  const clean = _normalizeCachedOrigin(origin || PRODUCTION_BACKEND_URL);
  _activeBackendOrigin = clean;
  _fastHostResolved = true;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(ACTIVE_ORIGIN_STORAGE_KEY, clean);
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LAST_FAST_ORIGIN_STORAGE_KEY, JSON.stringify({ origin: clean, ts: Date.now() }));
    }
  } catch { }
};

export const hasResolvedFastestBackend = (): boolean => {
  if (_fastHostResolved) return true;
  // Trigger getActiveBackendOrigin check so persisted localStorage fast origin resolves at 0ms
  getActiveBackendOrigin();
  return _fastHostResolved;
};

/**
 * Concurrently probes primary campus LAN server & external HTTPS server with a tight timeout
 * so mobile APK never hangs 20-60s waiting on an unreachable LAN IP when off-campus.
 */
export const resolveFastestBackendOrigin = (): Promise<string> => {
  if (_fastHostResolved && _activeBackendOrigin) {
    return Promise.resolve(_activeBackendOrigin);
  }
  if (typeof window === 'undefined' || (!isCapacitorNative() && !isElectron())) {
    _fastHostResolved = true;
    return Promise.resolve(PRODUCTION_BACKEND_URL);
  }
  if (RAW_ENV_URL || PRODUCTION_BACKEND_URL === FALLBACK_BACKEND_URL) {
    setActiveBackendOrigin(PRODUCTION_BACKEND_URL);
    return Promise.resolve(PRODUCTION_BACKEND_URL);
  }
  if (_fastHostProbePromise) return _fastHostProbePromise;

  const probeOne = async (origin: string, timeoutMs: number): Promise<string> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch(`${origin}/api/health`, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        cache: 'no-store',
        signal: controller?.signal,
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.toLowerCase().includes('application/json')) {
        if (res.redirected && res.url) {
          try {
            return new URL(res.url).origin;
          } catch { }
        }
        return origin;
      }
      throw new Error(`HTTP ${res.status}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const raceFirstHealthy = (probes: Promise<string>[]): Promise<string> =>
    new Promise((resolve, reject) => {
      let settled = false;
      let failures = 0;
      probes.forEach((p) => {
        p.then(
          (origin) => {
            if (!settled) {
              settled = true;
              resolve(origin);
            }
          },
          (err) => {
            failures += 1;
            if (failures >= probes.length && !settled) {
              reject(err);
            }
          }
        );
      });
    });

  _fastHostProbePromise = (async () => {
    try {
      // LAN host responds in <50ms inside campus; external responds in <250ms on mobile/home Wi-Fi.
      const winner = await raceFirstHealthy([
        probeOne(PRODUCTION_BACKEND_URL, 1100),
        probeOne(FALLBACK_BACKEND_URL, 2600),
      ]);
      setActiveBackendOrigin(winner);
      return winner;
    } catch {
      // If both fail quickly (e.g. offline), default to HTTPS external host for mobile
      setActiveBackendOrigin(FALLBACK_BACKEND_URL);
      return FALLBACK_BACKEND_URL;
    }
  })();

  return _fastHostProbePromise;
};

export const getPortalUrl = (path = '/'): string => {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (
    typeof window !== 'undefined' &&
    window.location?.origin &&
    !window.location.protocol.startsWith('capacitor') &&
    !window.location.protocol.startsWith('ionic') &&
    !window.location.protocol.startsWith('file') &&
    !window.location.protocol.startsWith('app') &&
    !['localhost', '127.0.0.1'].includes(window.location.hostname)
  ) {
    return `${window.location.origin.replace(/\/+$/, '')}${cleanPath}`;
  }
  return `${getActiveBackendOrigin()}${cleanPath}`;
};



/**
 * Detects if the current runtime environment is a Capacitor Native App (Android / iOS)
 */
export const isCapacitorNative = (): boolean => {
  if (typeof window === 'undefined') return false;
  const cap = (window as any).Capacitor;
  if (cap?.isNativePlatform?.()) return true;
  if (cap?.platform && cap.platform !== 'web') return true;
  if (window.location.protocol === 'capacitor:' || window.location.protocol === 'ionic:') return true;
  if (window.location.origin.includes('capacitor://') || window.location.origin.includes('ionic://')) return true;
  if (typeof navigator !== 'undefined' && /Capacitor/i.test(navigator.userAgent)) return true;
  return false;
};

/**
 * Detects if the current runtime environment is Electron Desktop App (Windows / macOS / Linux)
 */
export const isElectron = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && /electron/i.test(navigator.userAgent)) return true;
  if (window.location.protocol === 'app:' || window.location.protocol === 'file:') return true;
  return !!(window as any).process?.versions?.electron;
};

/**
 * Resolves the API Base URL dynamically based on execution environment:
 * 1. Capacitor Native Android/iOS App or Electron Desktop -> Uses absolute Backend HTTPS URL
 * 2. Web Browser (Vite dev server) -> Uses '/api' relative path proxied by Vite
 * 3. Production Web (Vercel) -> Resolves VITE_API_URL or defaults to PRODUCTION_BACKEND_URL
 */
export const getApiBaseUrl = (): string => {
  if (isCapacitorNative() || isElectron()) {
    let base = getActiveBackendOrigin().replace(/\/api\/?$/, '').replace(/\/+$/, '');
    // On Capacitor Android/iOS, localhost (127.0.0.1) points to the phone itself, not the backend server.
    // Automatically redirect to the active backend so mobile devices never encounter ECONNREFUSED.
    if (isCapacitorNative() && (base.includes('localhost') || base.includes('127.0.0.1'))) {
      base = FALLBACK_BACKEND_URL;
    }
    return `${base}/api`;
  }

  // Web Browser Environment (Production Web on Vercel or local dev)
  if (typeof window !== 'undefined' && window.location.protocol === 'https:') {
    // On HTTPS web deployments (Vercel), ALWAYS use relative '/api' unless RAW_ENV_URL is explicitly secure HTTPS.
    // Calling 'http://...' directly from an HTTPS page is strictly blocked as Mixed Content by browsers.
    if (RAW_ENV_URL && RAW_ENV_URL.startsWith('https://')) {
      const cleanEnv = RAW_ENV_URL.replace(/\/+$/, '');
      return cleanEnv.endsWith('/api') ? cleanEnv : `${cleanEnv}/api`;
    }
    return '/api';
  }

  // Web Browser dev environment (localhost, 127.0.0.1, or local LAN IP)
  if (
    typeof window !== 'undefined' &&
    (
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname.startsWith('192.168.') ||
      window.location.hostname.startsWith('10.') ||
      window.location.hostname.endsWith('.local')
    )
  ) {
    return '/api';
  }

  if (RAW_ENV_URL) {
    const cleanEnv = RAW_ENV_URL.replace(/\/+$/, '');
    return cleanEnv.endsWith('/api') ? cleanEnv : `${cleanEnv}/api`;
  }

  return '/api';
};

export const API_BASE_URL = getApiBaseUrl();

export const getApiUrl = (path: string): string => {
  const currentBase = getApiBaseUrl();
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (currentBase.endsWith('/api') && cleanPath.startsWith('/api/')) {
    return `${currentBase.replace(/\/api$/, '')}${cleanPath}`;
  }
  if (!currentBase.endsWith('/api') && !cleanPath.startsWith('/api/')) {
    return `${currentBase}/api${cleanPath}`;
  }
  return `${currentBase}${cleanPath}`;
};

