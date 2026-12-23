// Lightweight localStorage Cache Manager for Student & Summary Data
// Eliminates ~300KB synchronous import of canonical static roster on initial bundle load

const CACHE_VERSION = '2026.10.11.v4'; // bumped: 2nd Year CSE(CS) count reconciled to exact 68 genuine students

export function checkCacheVersion(): void {
  if (typeof window === 'undefined') return;
  try {
    const currentVersion = localStorage.getItem('nec_cache_version');
    if (currentVersion !== CACHE_VERSION) {
      clearAllStudentCaches();
      localStorage.setItem('nec_cache_version', CACHE_VERSION);
    }
  } catch (e) {
    console.warn('Could not check cache version:', e);
  }
}

function getLoggedInUser(): any {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem('user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function isFacultyUser(userObj?: any): boolean {
  const u = userObj || getLoggedInUser();
  if (!u || !u.role) return false;
  const roleClean = String(u.role).trim().toLowerCase();
  return ['staff', 'faculty', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes(roleClean);
}

export function getCachedStudents(userScope?: string | number): any[] {
  if (typeof window === 'undefined') return [];
  checkCacheVersion();
  try {
    const u = getLoggedInUser();
    const effectiveScope = userScope !== undefined ? String(userScope) : (u?.id ? String(u.id) : null);
    
    // For staff mentors / faculty, strictly use scoped cache key only
    if (isFacultyUser(u)) {
      if (!effectiveScope) return [];
      const scopedCached = localStorage.getItem(`nec_cached_students_${effectiveScope}`);
      if (scopedCached) {
        const parsed = JSON.parse(scopedCached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        // Empty or corrupt — purge and refetch
        localStorage.removeItem(`nec_cached_students_${effectiveScope}`);
      }
      return [];
    }

    const key = effectiveScope ? `nec_cached_students_${effectiveScope}` : 'nec_cached_students';
    const cached = localStorage.getItem(key);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Could not read cached students:', e);
  }
  return [];
}

let _pendingRosterSaveTimer: number | null = null;
let _rosterCacheEpoch = 0;

export function getCachedStudentsUpdatedAt(userScope?: string | number): number {
  if (typeof window === 'undefined') return 0;
  try {
    const u = getLoggedInUser();
    const effectiveScope = userScope !== undefined ? String(userScope) : (u?.id ? String(u.id) : null);
    const key = effectiveScope ? `nec_cached_students_${effectiveScope}` : 'nec_cached_students';
    const ts = localStorage.getItem(`${key}_timestamp`);
    if (!ts) return 0;
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

export function saveCachedStudents(students: any[], userScope?: string | number): void {
  if (typeof window === 'undefined' || !Array.isArray(students)) return;
  const u = getLoggedInUser();
  const effectiveScope = userScope !== undefined ? String(userScope) : (u?.id ? String(u.id) : null);
  const key = effectiveScope ? `nec_cached_students_${effectiveScope}` : 'nec_cached_students';
  const epochAtSchedule = _rosterCacheEpoch;

  const persist = () => {
    if (epochAtSchedule !== _rosterCacheEpoch) return;
    try {
      localStorage.setItem(key, JSON.stringify(students));
      localStorage.setItem(`${key}_timestamp`, new Date().toISOString());
      localStorage.setItem('nec_cache_version', CACHE_VERSION);
    } catch (e) {
      console.warn('Could not save cached students to localStorage:', e);
    }
  };

  if (_pendingRosterSaveTimer !== null) {
    window.clearTimeout(_pendingRosterSaveTimer);
    _pendingRosterSaveTimer = null;
  }

  // Defer heavy JSON.stringify + localStorage write off the UI frame on mobile WebViews
  const win = window as any;
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(persist, { timeout: 1500 });
  } else {
    _pendingRosterSaveTimer = window.setTimeout(() => {
      _pendingRosterSaveTimer = null;
      persist();
    }, 60);
  }
}

export function getCachedSummary(userScope?: string | number): any {
  if (typeof window === 'undefined') return { students: [], isStale: true, lastUpdated: null };
  checkCacheVersion();
  try {
    const u = getLoggedInUser();
    const effectiveScope = userScope !== undefined ? String(userScope) : (u?.id ? String(u.id) : null);
    if (isFacultyUser(u)) {
      if (!effectiveScope) return { students: [], isStale: true, lastUpdated: null };
      const scopedCached = localStorage.getItem(`nec_cached_summary_${effectiveScope}`);
      if (scopedCached) {
        const parsed = JSON.parse(scopedCached);
        if (parsed && typeof parsed === 'object') return parsed;
      }
      return { students: [], isStale: true, lastUpdated: null };
    }

    const key = effectiveScope ? `nec_cached_summary_${effectiveScope}` : 'nec_cached_summary';
    const cached = localStorage.getItem(key);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Could not read cached summary:', e);
  }
  return { students: [], isStale: true, lastUpdated: null };
}

export function saveCachedSummary(summary: any, userScope?: string | number): void {
  if (typeof window === 'undefined' || !summary) return;
  try {
    const u = getLoggedInUser();
    const effectiveScope = userScope !== undefined ? String(userScope) : (u?.id ? String(u.id) : null);
    const key = effectiveScope ? `nec_cached_summary_${effectiveScope}` : 'nec_cached_summary';
    localStorage.setItem(key, JSON.stringify(summary));
    localStorage.setItem(`${key}_timestamp`, new Date().toISOString());
    localStorage.setItem('nec_cache_version', CACHE_VERSION);
  } catch (e) {
    console.warn('Could not save cached summary to localStorage:', e);
  }
}

export function clearAllStudentCaches(): void {
  if (typeof window === 'undefined') return;
  _rosterCacheEpoch += 1;
  if (_pendingRosterSaveTimer !== null) {
    window.clearTimeout(_pendingRosterSaveTimer);
    _pendingRosterSaveTimer = null;
  }
  try {
    const lsKeysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('nec_cached_students') || key.startsWith('nec_cached_summary'))) {
        lsKeysToRemove.push(key);
      }
    }
    lsKeysToRemove.forEach(k => localStorage.removeItem(k));

    const ssKeysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (key && (key.startsWith('nec_my_') || key.startsWith('swr_'))) {
        ssKeysToRemove.push(key);
      }
    }
    ssKeysToRemove.forEach(k => sessionStorage.removeItem(k));
  } catch (e) {
    console.warn('Could not clear student caches:', e);
  }
}

export async function getCanonicalRosterFallback(): Promise<any[]> {
  const { CANONICAL_ROSTER } = await import('../data/canonicalRoster');
  return CANONICAL_ROSTER;
}

export async function getCanonicalSummaryFallback(): Promise<any> {
  const { CANONICAL_SUMMARY } = await import('../data/canonicalRoster');
  return CANONICAL_SUMMARY;
}
