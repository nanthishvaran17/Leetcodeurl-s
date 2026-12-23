/**
 * Centralized API Base URL Configuration
 * SINGLE SOURCE OF TRUTH for all API communications across Website & Capacitor Android APK.
 */

// Primary Production Backend Base URL (Configurable via VITE_API_URL environment variable)
const RAW_ENV_URL = (import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || '').trim();

export const PRODUCTION_BACKEND_URL = RAW_ENV_URL
  ? RAW_ENV_URL.replace(/\/api\/?$/, '').replace(/\/+$/, '')
  : 'http://10.11.16.250'; // College Production Server Primary Endpoint

export const FALLBACK_BACKEND_URL = 'https://nandha-leetcode.duckdns.org'; // Optional external HTTPS fallback if configured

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
  return `${PRODUCTION_BACKEND_URL}${cleanPath}`;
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
    let base = PRODUCTION_BACKEND_URL.replace(/\/api\/?$/, '').replace(/\/+$/, '');
    // On Capacitor Android/iOS, localhost (127.0.0.1) points to the phone itself, not the backend server.
    // Automatically redirect to the production backend so mobile devices never encounter ECONNREFUSED.
    if (isCapacitorNative() && (base.includes('localhost') || base.includes('127.0.0.1'))) {
      base = 'http://10.11.16.250';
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

