import axios from 'axios';
import { safeDisplayText } from '../utils/safeRender';
import {
  API_BASE_URL,
  FALLBACK_BACKEND_URL,
  PRODUCTION_BACKEND_URL,
  getApiBaseUrl,
  getActiveBackendOrigin,
  setActiveBackendOrigin,
  hasResolvedFastestBackend,
  resolveFastestBackendOrigin,
  isCapacitorNative,
  isElectron,
  getApiUrl as configGetApiUrl
} from '../config/apiConfig';
export const getApiUrl = configGetApiUrl;

export const getAuthHeaders = async () => {
  let jwtToken = null;
  try {
    jwtToken = localStorage.getItem('token');
  } catch (e) { }

  if (jwtToken) {
    return { Authorization: `Bearer ${jwtToken}` };
  }
  try {
    const { getAuthInstance, getOrInitAuth } = await import('./firebase');
    const auth = getAuthInstance() || getOrInitAuth();
    if (auth?.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch (_e) { }
  return { Authorization: '' };
};

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 12000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

if (typeof window !== 'undefined' && (isCapacitorNative() || isElectron())) {
  void resolveFastestBackendOrigin().then((origin) => {
    api.defaults.baseURL = `${origin}/api`;
  });
}



// In-flight GET request deduplication map to prevent redundant concurrent network round-trips
const inFlightRequests = new Map<string, Promise<any>>();
const activeControllers = new Map<string, { controller: AbortController; key: string }>();
const responseCache = new Map<string, { timestamp: number; data: any }>();
const CACHE_TTL_MS = 120_000; // 2 minutes — fast-enough for live staff use, eliminates redundant fetches

// Per-URL TTL overrides (milliseconds). Heavier endpoints get longer cache.
const URL_TTL_OVERRIDES: Record<string, number> = {
  '/students/leaderboard-fast': 600_000,    // 10 min
  '/public/leaderboard': 180_000,           // 3 min
  '/analytics/department-comparison': 600_000, // 10 min
  '/analytics/data-quality': 300_000,       // 5 min
  '/data-issues/summary': 180_000,          // 3 min
  '/command-center/summary': 180_000,       // 3 min
  '/command-center/departments': 10_000,   // 10 sec - instant refresh on allocation changes
  '/faculty-assignments/': 180_000,         // 3 min — instant staff dashboard navigation
  '/intelligence/faculty/actions': 120_000, // 2 min — instant Faculty Action Center transitions
  '/growth/': 180_000,                    // 3 min
  '/reports/': 120_000,                   // 2 min
  '/analytics/compare-students': 180_000, // 3 min
  '/contests/': 120_000,                  // 2 min
  '/code-similarity/': 180_000,           // 3 min
  '/hr-candidate-finder/': 180_000,       // 3 min
  '/accreditation/': 180_000,             // 3 min
  '/settings/available-contests': 180_000,// 3 min
  '/email/recipients': 180_000,           // 3 min
  '/departments': 10_000,                 // 10 sec - instant refresh on allocation changes
  '/sessions/dashboard-summary': 60_000,    // 1 min
  '/system/health': 60_000,                 // 1 min
  '/public/stats': 300_000,                 // 5 min
};

export const getCachedGetSync = <T = any>(url: string, config?: any): T | null => {
  try {
    const key = getRequestKey(url, config);
    return getCachedData(key, url, false, true) as T | null;
  } catch {
    return null;
  }
};

const getEffectiveTtl = (url: string): number => {
  for (const [pattern, ttl] of Object.entries(URL_TTL_OVERRIDES)) {
    if (url.includes(pattern)) return ttl;
  }
  return CACHE_TTL_MS;
};

export const getCachedData = (key: string, url?: string, allowStaleIfOffline: boolean = false, allowStaleForSwr: boolean = false) => {
  const cached = responseCache.get(key);
  const ttl = url ? getEffectiveTtl(url) : CACHE_TTL_MS;
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
  if (cached && (isOffline || allowStaleIfOffline || allowStaleForSwr || Date.now() - cached.timestamp < ttl)) {
    return cached.data;
  }
  try {
    const sessionItem = sessionStorage.getItem(`swr_${key}`);
    if (sessionItem) {
      const parsed = JSON.parse(sessionItem);
      if (parsed && (isOffline || allowStaleIfOffline || allowStaleForSwr || Date.now() - parsed.timestamp < ttl)) {
        responseCache.set(key, parsed);
        return parsed.data;
      }
    }
  } catch (_e) { }
  return null;
};

export const setCachedData = (key: string, data: any) => {
  const entry = { timestamp: Date.now(), data };
  responseCache.set(key, entry);
  // Skip duplicating massive roster arrays already managed by rosterCache, and defer sessionStorage write off the UI frame
  if (typeof window === 'undefined' || key.includes('/students/leaderboard-fast')) return;
  const persist = () => {
    try {
      const serialized = JSON.stringify(entry);
      if (serialized.length < 160_000) {
        sessionStorage.setItem(`swr_${key}`, serialized);
      }
    } catch (_e) { }
  };
  if ('requestIdleCallback' in window) {
    (window as any).requestIdleCallback(persist, { timeout: 1500 });
  } else {
    setTimeout(persist, 16);
  }
};

let _lastRawUserStr: string | null = null;
let _cachedUserScope = 'public';
let _apiCacheEpoch = 0;

export const clearApiCache = () => {
  _apiCacheEpoch += 1;
  _lastRawUserStr = null;
  _cachedUserScope = 'public';
  responseCache.clear();
  inFlightRequests.clear();
  for (const entry of activeControllers.values()) {
    try { entry.controller.abort(); } catch (_e) { }
  }
  activeControllers.clear();
  try {
    Object.keys(sessionStorage).forEach(k => {
      if (k.startsWith('swr_')) sessionStorage.removeItem(k);
    });
  } catch (_e) { }
};

const CASCADE_MUTATION_RESOURCES = [
  'students',
  'sync',
  'contests',
  'sessions',
  'data-issues',
  'departments',
  'admin',
  'faculty-assignments',
  'command-center',
  'institutional',
];
const CASCADE_INVALIDATION_PATHS = [
  '/students',
  '/intelligence',
  '/command-center',
  '/leaderboard',
  '/analytics',
  '/contests',
  '/sessions',
  '/departments',
  '/reports',
  '/growth',
  '/public',
  '/admin/staff-list',
  '/admin/unassigned-students',
  '/admin/recycle-bin',
  '/faculty-assignments',
  '/hr-candidate-finder',
  '/placement-eligibility',
  '/gamification',
  '/institutional',
  '/data-issues',
  '/messaging/available-recipients',
];

export const invalidateApiCachePrefixes = (prefixes: string[]) => {
  if (!prefixes || prefixes.length === 0) return;
  for (const key of Array.from(responseCache.keys())) {
    if (prefixes.some(prefix => key.includes(prefix))) {
      responseCache.delete(key);
    }
  }
  try {
    Object.keys(sessionStorage).forEach(k => {
      if (k.startsWith('swr_') && prefixes.some(prefix => k.includes(prefix))) {
        sessionStorage.removeItem(k);
      }
    });
  } catch (_e) { }
};

export const invalidateApiCache = (urlOrPattern?: string) => {
  if (!urlOrPattern) {
    clearApiCache();
    return;
  }
  const cleanUrl = urlOrPattern.split('?')[0];
  const segments = cleanUrl.split('/').filter(Boolean);
  const resourceKey = segments.length > 0 ? segments[0] : '';
  const isCascade = CASCADE_MUTATION_RESOURCES.includes(resourceKey);

  const matchesKey = (key: string) => {
    if (key.includes(cleanUrl) || (resourceKey && key.includes(`/${resourceKey}`))) {
      return true;
    }
    return isCascade && CASCADE_INVALIDATION_PATHS.some(prefix => key.includes(prefix));
  };

  for (const key of Array.from(responseCache.keys())) {
    if (matchesKey(key)) {
      responseCache.delete(key);
    }
  }
  try {
    Object.keys(sessionStorage).forEach(k => {
      if (k.startsWith('swr_') && matchesKey(k)) {
        sessionStorage.removeItem(k);
      }
    });
  } catch (_e) { }
};

export const getRequestKey = (url: string, config?: any): string => {
  const params = config?.params ? JSON.stringify(config.params) : '';
  try {
    const userStr = localStorage.getItem('user');
    if (userStr !== _lastRawUserStr) {
      _lastRawUserStr = userStr;
      if (userStr) {
        const user = JSON.parse(userStr);
        _cachedUserScope = `${user.id || 'N/A'}:${user.role || 'N/A'}:${user.department_id || 'N/A'}`;
      } else {
        _cachedUserScope = 'public';
      }
    }
  } catch (e) { }
  return `get:${_cachedUserScope}:${url}:${params}`;
};

let firebaseModulePromise: Promise<any> | null = null;
const getFirebaseModule = () => {
  if (!firebaseModulePromise) {
    firebaseModulePromise = import('./firebase').catch(err => {
      firebaseModulePromise = null;
      return null;
    });
  }
  return firebaseModulePromise;
};

// Asynchronous sub-millisecond request header dispatch
api.interceptors.request.use(async (config) => {
  if (!(config as any)._triedFallback) {
    if ((isCapacitorNative() || isElectron()) && !hasResolvedFastestBackend()) {
      const winner = await resolveFastestBackendOrigin();
      config.baseURL = `${winner}/api`;
    } else {
      config.baseURL = getApiBaseUrl();
    }
  }
  if (config.url && config.url.startsWith('/api/')) {
    config.url = config.url.substring(4);
  }

  // If request data is FormData, delete fixed Content-Type header so Axios/browser sets boundary automatically
  if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
    if (config.headers) {
      delete config.headers['Content-Type'];
      delete config.headers['content-type'];
    }
  }

  // Attach Capacitor/Electron CSRF hints only on mutating requests so public GET calls avoid extra CORS preflights.
  const reqMethod = (config.method || 'get').toUpperCase();
  const isMutatingMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(reqMethod);
  if (isMutatingMethod) {
    if (isCapacitorNative()) {
      const originVal = (window.location.origin && window.location.origin !== 'null') ? window.location.origin : 'capacitor://localhost';
      config.headers['X-App-Origin'] = originVal;
      config.headers['X-Capacitor-Platform'] = 'android';
    } else if (isElectron()) {
      config.headers['X-App-Origin'] = 'capacitor://localhost';
      config.headers['X-Electron-Platform'] = 'windows';
    }
  }

  try {
    // Skip token attachment for auth/public endpoints or unauthenticated cold loads to prevent unnecessary Firebase SDK downloads
    const urlPath = config.url || '';
    const isAuthOrPublicRoute =
      urlPath.includes('/auth/login') ||
      urlPath.includes('/auth/refresh') ||
      urlPath.includes('/auth/send-otp') ||
      urlPath.includes('/auth/verify-otp') ||
      urlPath.includes('/auth/forgot-password') ||
      urlPath.includes('/auth/biometric') ||
      urlPath.includes('/auth/passkey') ||
      urlPath.includes('/public/') ||
      urlPath.startsWith('/health') ||
      urlPath.startsWith('/system-health');

    if (!isAuthOrPublicRoute) {
      let jwtToken = null;
      let hasUserSession = false;
      try {
        jwtToken = localStorage.getItem('token');
        hasUserSession = Boolean(localStorage.getItem('user'));
      } catch (e) { }

      if (jwtToken && !config.headers.Authorization) {
        config.headers.Authorization = `Bearer ${jwtToken}`;
      } else if (!jwtToken && hasUserSession && !config.headers.Authorization) {
        const fbMod = await getFirebaseModule();
        if (fbMod) {
          const auth = fbMod.getAuthInstance?.() || fbMod.getOrInitAuth?.();
          if (auth?.currentUser) {
            const token = await auth.currentUser.getIdToken();
            if (token) config.headers.Authorization = `Bearer ${token}`;
          }
        }
      }
    }
  } catch (e) {
    console.warn('[API] Could not attach auth token:', e);
  }
  return config;
});

// Periodic background keep-alive ping to prevent Render free-tier cold starts (Cross-tab coordinated)
if (typeof window !== 'undefined') {
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      const lastPing = localStorage.getItem('last_health_ping');
      const now = Date.now();
      if (!lastPing || now - parseInt(lastPing) > 7 * 60 * 1000) {
        localStorage.setItem('last_health_ping', now.toString());
        originalGet.call(api, '/health').catch(() => { });
      }
    }
  }, 60 * 1000); // Check every minute, but ping at most once every 7 minutes globally across tabs
}

// ------------------------------------------------------------------
// AUTHENTICATION & SILENT REFRESH ARCHITECTURE
// ------------------------------------------------------------------
let isRefreshing = false;
let failedQueue: Array<{ resolve: (token: string) => void, reject: (error: any) => void }> = [];

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach(prom => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token as string);
    }
  });
  failedQueue = [];
};

let _lastGlobalLogoutAt = 0;

export const globalLogout = () => {
  const now = Date.now();
  if (now - _lastGlobalLogoutAt < 1500) return;
  _lastGlobalLogoutAt = now;

  try {
    localStorage.removeItem('token');
    localStorage.removeItem('access_token');
    localStorage.removeItem('user');
  } catch (_e) { }
  clearApiCache();

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('auth_logout'));
    if (window.location.pathname !== '/login' && window.location.pathname !== '/' && !isCapacitorNative() && !isElectron()) {
      window.location.href = '/login';
    }
  }
};

// Resilient Response Interceptor: Automatic Retry & Silent Token Refresh
api.interceptors.response.use(
  (response) => {
    // Ensure response.data is parsed into an object if CapacitorHttp returned it as string
    if (typeof response.data === 'string') {
      try {
        const trimmed = response.data.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          response.data = JSON.parse(trimmed);
        }
      } catch (_e) { }
    }

    // If a state-mutating request (POST, PUT, PATCH, DELETE) succeeds, automatically invalidate stale GET cache
    const method = response.config?.method?.toLowerCase();
    if (method && ['post', 'put', 'patch', 'delete'].includes(method)) {
      const url = response.config?.url || '';
      const isNonMutatingTelemetry =
        url.includes('/admin/log-activity') ||
        url.includes('/auth/biometric/device-enroll') ||
        url.includes('/auth/refresh');
      if (!isNonMutatingTelemetry) {
        invalidateApiCache(url);
      }
    }
    return response;
  },
  async (error) => {
    // Coerce structured FastAPI / Pydantic error objects/arrays (`{ type, loc, msg, input, ctx }`)
    // into safe human-readable strings so no caller rendering `err.response?.data?.detail`
    // can trigger React Error #31 ("Objects are not valid as a React child").
    const resData = error?.response?.data;
    if (resData && typeof resData === 'object' && !Array.isArray(resData)) {
      for (const field of ['detail', 'message', 'error'] as const) {
        const val = (resData as Record<string, unknown>)[field];
        if (val !== undefined && val !== null && typeof val !== 'string') {
          if (field === 'detail' && (resData as Record<string, unknown>).raw_detail === undefined) {
            (resData as Record<string, unknown>).raw_detail = val;
          }
          const coerced = safeDisplayText(val, 'Request validation error.');
          (resData as Record<string, unknown>)[field] = coerced || 'Request validation error.';
        }
      }
    }

    const config = error.config;
    if (!config) {
      return Promise.reject(error);
    }

    // --- 0. FAST FAILOVER ON NETWORK / GATEWAY ERRORS (All routes on Native/Electron, plus Auth routes) ---
    const isAuthRoute = config.url && (config.url.includes('auth/login') || config.url.includes('auth/refresh') || config.url.includes('auth/session'));
    const isNativeHost = isCapacitorNative() || isElectron();
    const isRetryableFailoverStatus = !error.response || [404, 502, 503, 504].includes(error.response.status);
    const isExplicitHttpRejection = Boolean(error.response && ![404, 502, 503, 504].includes(error.response.status));

    if (isAuthRoute && error.response && error.response.status !== 404 && error.response.status !== 502 && error.response.status !== 503) {
      return Promise.reject(error);
    }

    if ((isAuthRoute || isNativeHost) && !isExplicitHttpRejection && isRetryableFailoverStatus && !config._triedFallback && typeof window !== 'undefined') {
      config._triedFallback = true;
      const currentBase = config.baseURL || getApiBaseUrl();
      const alternateOrigin = currentBase.includes('10.11.16.250')
        ? FALLBACK_BACKEND_URL
        : PRODUCTION_BACKEND_URL;
      if (alternateOrigin && !currentBase.startsWith(alternateOrigin)) {
        const fallbackBase = `${alternateOrigin}/api`;
        setActiveBackendOrigin(alternateOrigin);
        api.defaults.baseURL = fallbackBase;
        config.baseURL = fallbackBase;
        console.warn(`[API_FAILOVER] Switching from ${currentBase} to ${fallbackBase} for ${config.url}`);
        return api(config);
      }
      if (isAuthRoute) {
        return Promise.reject(error);
      }
    }

    // --- 1. HANDLE AUTHENTICATION FAILURES (401) ---
    if (error.response && error.response.status === 401) {
      if (config._retry) {
        return Promise.reject(error);
      }
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then(token => {
          config.headers['Authorization'] = 'Bearer ' + token;
          return api(config);
        }).catch(err => Promise.reject(err));
      }

      config._retry = true;
      isRefreshing = true;

      try {
        const fbMod = await Promise.race([
          getFirebaseModule(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500))
        ]);
        const auth = fbMod?.getAuthInstance?.() || fbMod?.getOrInitAuth?.();
        if (!auth?.currentUser) {
          const authErr = new Error('Session expired or unauthenticated');
          processQueue(authErr, null);
          globalLogout();
          return Promise.reject(authErr);
        }

        const newToken: string = await Promise.race([
          auth.currentUser.getIdToken(true),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Token refresh timed out')), 4000))
        ]);
        try {
          localStorage.setItem('token', newToken);
          window.dispatchEvent(new CustomEvent('nec_token_refreshed', { detail: newToken }));
        } catch (_) { }
        config.headers['Authorization'] = 'Bearer ' + newToken;
        processQueue(null, newToken);
        return await api(config);
      } catch (err) {
        processQueue(err, null);
        globalLogout();
        return Promise.reject(err);
      } finally {
        isRefreshing = false;
      }
    }

    // --- 2. HANDLE NETWORK COLD STARTS / GATEWAY ERRORS (Auto-retry up to 3 times for cold-starts/502 Bad Gateway) ---
    if (config._retryCount && config._retryCount >= 3) {
      return Promise.reject(error);
    }

    const isTimeout = error.code === 'ECONNABORTED' || (error.message && error.message.includes('timeout'));
    const isGatewayError = error.response && [502, 503, 504].includes(error.response.status);
    const isNetworkError = !error.response && Boolean(error.request);
    const isCanceled = axios.isCancel(error) || error.name === 'CanceledError' || error.code === 'ERR_CANCELED';

    if (!isCanceled && (isTimeout || isGatewayError || isNetworkError)) {
      config._retryCount = (config._retryCount || 0) + 1;
      const delayMs = Math.min(2500, config._retryCount * 800);
      console.warn(`[API_COLD_START_RETRY] Retrying request to ${config.url} (Attempt ${config._retryCount}/3) in ${delayMs}ms due to server cold start...`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return api(config);
    }

    return Promise.reject(error);
  }
);

// Stale-While-Revalidate GET Override for extreme speed
const originalGet = api.get;
api.get = async function (url: string, config?: any) {
  // Never cache live sync endpoints, command-center operational queries, staff verification, auth/role-access, or binary blob responses
  if (
    url.includes('/sync/status') ||
    url.includes('/sync/jobs') ||
    url.includes('/command-center/students') ||
    url.includes('/staff-verification') ||
    url.includes('/settings/my-page-access') ||
    url.includes('/settings/role-access') ||
    url.includes('/system/schedule') ||
    url.includes('/audit-history') ||
    url.includes('/admin/audit-logs') ||
    url.includes('/auth/') ||
    config?.responseType === 'blob'
  ) {
    return originalGet.call(api, url, config);
  }

  const key = getRequestKey(url, config);
  const forceRefresh = Boolean(
    config?.params?.refresh ||
    config?.params?.force_refresh ||
    config?.headers?.['Cache-Control'] === 'no-cache'
  );
  let cached = !forceRefresh ? responseCache.get(key) : undefined;
  if (!cached && !forceRefresh) {
    const sessionData = getCachedData(key, url, false, true);
    if (sessionData !== null) {
      cached = responseCache.get(key);
    }
  }

  // URL-based cancellation (only if explicitly requested via config.cancelPrior or if caller passed a signal)
  const baseUrl = url.split('?')[0];
  if (config?.cancelPrior && !inFlightRequests.has(key)) {
    const existing = activeControllers.get(baseUrl);
    if (existing && existing.key !== key) {
      existing.controller.abort();
    }
    const controller = new AbortController();
    activeControllers.set(baseUrl, { controller, key });
    if (!config) config = {};
    config.signal = controller.signal;
  }

  // If we have any cache, return it IMMEDIATELY
  const reqEpoch = _apiCacheEpoch;
  if (cached) {
    // If it's stale (older than this URL's TTL), fetch fresh data in background silently
    if (Date.now() - cached.timestamp > getEffectiveTtl(url)) {
      if (!inFlightRequests.has(key)) {
        const req = originalGet.call(api, url, config)
          .then(res => {
            if (reqEpoch === _apiCacheEpoch) {
              setCachedData(key, res.data);
            }
            return res;
          })
          .catch(err => {
            if (axios.isCancel(err)) {
              console.log(`[Request Cancelled] ${url}`);
            } else {
              console.warn("[Background SWR Fetch Failed]", err);
            }
          })
          .finally(() => {
            if (reqEpoch === _apiCacheEpoch) {
              inFlightRequests.delete(key);
            }
            if (activeControllers.get(baseUrl)?.controller.signal === config?.signal) {
              activeControllers.delete(baseUrl);
            }
          });
        inFlightRequests.set(key, req);
      }
    }
    // Return cached data as an Axios Response object
    return { data: cached.data, status: 200, statusText: 'OK', headers: {}, config: config || {} } as any;
  }

  // If no cache, wait for existing in-flight request to prevent dupes
  if (inFlightRequests.has(key)) {
    return inFlightRequests.get(key);
  }

  // Otherwise, make the real request
  const req = originalGet.call(api, url, config).then(res => {
    if (reqEpoch === _apiCacheEpoch) {
      setCachedData(key, res.data); // Store only data in cache unless cache was invalidated mid-flight
    }
    return res;
  }).catch(err => {
    if (axios.isCancel(err) || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
      // Request was cancelled (e.g. fast tab navigation, debounced search, or component unmount)
      // STRICT GUARD: Must throw immediately and NEVER broadcast api_network_offline!
      throw err;
    }
    // OFFLINE RESILIENCE: Only trigger offline event if the browser is genuinely offline
    const isBrowserOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    if (isBrowserOffline) {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('api_network_offline'));
      }
      const offlineData = getCachedData(key, url, true);
      if (offlineData !== null) {
        console.warn(`[OFFLINE_SERVE] Serving cached response for ${url}`);
        return { data: offlineData, status: 200, statusText: 'OK (Offline Cache)', headers: { 'x-offline-cache': 'true' }, config: config || {} } as any;
      }
    }
    throw err;
  }).finally(() => {
    inFlightRequests.delete(key);
    if (activeControllers.get(baseUrl)?.controller.signal === config?.signal) {
      activeControllers.delete(baseUrl);
    }
  });

  inFlightRequests.set(key, req);
  return req;
};


const getActiveUserTriggerTag = (fallback = 'admin'): string => {
  try {
    const raw = localStorage.getItem('user');
    if (raw) {
      const u = JSON.parse(raw);
      const name = u.full_name || u.name || u.displayName || u.username || (u.email ? u.email.split('@')[0] : null);
      if (name) return name;
    }
  } catch (e) { }
  return fallback;
};

export const triggerFullSync = async (triggeredBy?: string) => {
  const tag = triggeredBy || getActiveUserTriggerTag('admin');
  const res = await api.post(`/sync/full?triggered_by=${encodeURIComponent(tag)}`);
  return res.data;
};

export const triggerTargetedSync = async (studentIds: number[], triggeredBy?: string) => {
  const tag = triggeredBy || getActiveUserTriggerTag('admin');
  const res = await api.post('/sync/targeted', { student_ids: studentIds, triggered_by: tag });
  return res.data;
};

export const getSyncStatus = async () => {
  const res = await api.get('/sync/status');
  return res.data;
};

export const getSyncJobDetails = async (jobId: string) => {
  const res = await api.get(`/sync/jobs/${jobId}`);
  return res.data;
};

export const triggerSingleStudentSync = async (studentId: number) => {
  const res = await api.post(`/sync/student/${studentId}`);
  return res.data;
};

export const getDataFreshness = async () => {
  const res = await api.get('/data/freshness');
  return res.data;
};

let lastLoggedNav = '';
let lastLoggedNavTime = 0;

export const logActivity = async (action: string, description?: string, details?: any) => {
  try {
    if (action === 'PAGE_NAVIGATE') {
      const navKey = `${description || ''}:${JSON.stringify(details || {})}`;
      const now = Date.now();
      if (lastLoggedNav === navKey && now - lastLoggedNavTime < 3000) {
        return; // Deduplicate rapid identical page navigation logs
      }
      lastLoggedNav = navKey;
      lastLoggedNavTime = now;
    }
    await api.post('/admin/log-activity', {
      action,
      description: description || action,
      metadata: details
    }).catch(() => null);
  } catch (_e) { }
};

export default api;
