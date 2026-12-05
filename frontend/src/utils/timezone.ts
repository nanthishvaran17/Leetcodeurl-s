import { useEffect, useState } from 'react';

export const USER_TIMEZONE_STORAGE_KEY = 'nec_user_timezone';
export const TIMEZONE_CHANGED_EVENT = 'nec_timezone_changed';
export const DEFAULT_INSTITUTIONAL_TIMEZONE = 'Asia/Kolkata';

export interface TimezonePresetOption {
  id: string;
  label: string;
  region: string;
  shortHint: string;
}

export const TIMEZONE_PRESETS: TimezonePresetOption[] = [
  { id: 'auto', label: 'Auto (Device Timezone)', region: 'Automatic detection from browser/OS', shortHint: 'AUTO' },
  { id: 'Asia/Kolkata', label: 'Asia/Kolkata', region: 'India Standard Time (Chennai / Erode)', shortHint: 'IST • UTC+05:30' },
  { id: 'UTC', label: 'UTC', region: 'Coordinated Universal Time', shortHint: 'UTC • UTC+00:00' },
  { id: 'Asia/Dubai', label: 'Asia/Dubai', region: 'Gulf Standard Time (UAE)', shortHint: 'GST • UTC+04:00' },
  { id: 'Asia/Singapore', label: 'Asia/Singapore', region: 'Singapore / Malaysia Time', shortHint: 'SGT • UTC+08:00' },
  { id: 'Asia/Tokyo', label: 'Asia/Tokyo', region: 'Japan Standard Time', shortHint: 'JST • UTC+09:00' },
  { id: 'Europe/London', label: 'Europe/London', region: 'United Kingdom (GMT / BST)', shortHint: 'UK' },
  { id: 'Europe/Berlin', label: 'Europe/Berlin', region: 'Central European Time', shortHint: 'CET' },
  { id: 'America/New_York', label: 'America/New_York', region: 'US Eastern Time', shortHint: 'ET' },
  { id: 'America/Chicago', label: 'America/Chicago', region: 'US Central Time', shortHint: 'CT' },
  { id: 'America/Los_Angeles', label: 'America/Los_Angeles', region: 'US Pacific Time', shortHint: 'PT' },
  { id: 'Australia/Sydney', label: 'Australia/Sydney', region: 'Australian Eastern Time', shortHint: 'AET' },
];

export const getBrowserTimeZone = (): string => {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && isValidTimeZone(tz)) return tz;
  } catch {
    // Ignore Intl errors
  }
  return DEFAULT_INSTITUTIONAL_TIMEZONE;
};

export const isValidTimeZone = (tz: string): boolean => {
  if (!tz || typeof tz !== 'string') return false;
  if (tz === 'auto') return true;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const getAllSupportedTimeZones = (): string[] => {
  try {
    const intlAny = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    if (typeof intlAny.supportedValuesOf === 'function') {
      const vals = intlAny.supportedValuesOf('timeZone');
      if (Array.isArray(vals) && vals.length > 0) return vals;
    }
  } catch {
    // Fallback below
  }
  return TIMEZONE_PRESETS.filter((p) => p.id !== 'auto').map((p) => p.id);
};

export const getSavedTimeZonePreference = (profileMetadata?: Record<string, any> | null): string => {
  try {
    if (typeof window !== 'undefined') {
      const local = localStorage.getItem(USER_TIMEZONE_STORAGE_KEY);
      if (local && isValidTimeZone(local)) return local;
    }
  } catch {
    // Ignore storage access failures
  }
  const metaTz = profileMetadata?.timezone;
  if (typeof metaTz === 'string' && isValidTimeZone(metaTz)) {
    return metaTz;
  }
  return DEFAULT_INSTITUTIONAL_TIMEZONE;
};

export const resolveEffectiveTimeZone = (prefOrMetadata?: string | Record<string, any> | null): string => {
  const pref =
    typeof prefOrMetadata === 'string'
      ? prefOrMetadata
      : getSavedTimeZonePreference(prefOrMetadata);

  if (pref === 'auto') {
    return getBrowserTimeZone();
  }
  if (isValidTimeZone(pref)) {
    return pref;
  }
  return DEFAULT_INSTITUTIONAL_TIMEZONE;
};

export const setSavedTimeZonePreference = (tz: string): string => {
  const normalized = tz === 'auto' || isValidTimeZone(tz) ? tz : DEFAULT_INSTITUTIONAL_TIMEZONE;
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(USER_TIMEZONE_STORAGE_KEY, normalized);
      window.dispatchEvent(
        new CustomEvent(TIMEZONE_CHANGED_EVENT, {
          detail: { preference: normalized, effective: resolveEffectiveTimeZone(normalized) },
        })
      );
    }
  } catch {
    // Ignore storage access failures
  }
  return normalized;
};

export const getTimeZoneShortLabel = (tzOrPref?: string, date: Date = new Date()): string => {
  const effective = tzOrPref ? resolveEffectiveTimeZone(tzOrPref) : resolveEffectiveTimeZone();
  if (effective === 'Asia/Kolkata' || effective === 'Asia/Calcutta') return 'IST';
  if (effective === 'UTC' || effective === 'Etc/UTC') return 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: effective,
      timeZoneName: 'short',
    }).formatToParts(date);
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (tzPart) return tzPart;
  } catch {
    // Ignore formatting failure
  }
  return effective.split('/').pop()?.replace(/_/g, ' ') || 'IST';
};

export const getTimeZoneOffsetLabel = (tzOrPref?: string, date: Date = new Date()): string => {
  const effective = tzOrPref ? resolveEffectiveTimeZone(tzOrPref) : resolveEffectiveTimeZone();
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: effective,
      timeZoneName: 'longOffset',
    }).formatToParts(date);
    const off = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (off) return off.replace('GMT', 'UTC');
  } catch {
    // Ignore formatting failure
  }
  return effective === 'Asia/Kolkata' ? 'UTC+05:30' : 'UTC';
};

export const getTimeZoneBadgeText = (pref?: string): string => {
  const activePref = pref ?? getSavedTimeZonePreference();
  const effective = resolveEffectiveTimeZone(activePref);
  const abbr = getTimeZoneShortLabel(effective);
  if (activePref === 'auto') {
    return `Auto • ${effective} (${abbr})`;
  }
  return `${effective} (${abbr})`;
};

export const parseDateSafely = (
  input: Date | string | number,
  assumeUtcIfNaive = false
): Date | null => {
  if (input instanceof Date) {
    return isNaN(input.getTime()) ? null : input;
  }
  if (typeof input === 'number') {
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof input === 'string') {
    let raw = input.trim();
    if (!raw) return null;
    if (
      assumeUtcIfNaive &&
      raw.includes('T') &&
      !raw.endsWith('Z') &&
      !/[+-]\d{2}:?\d{2}$/.test(raw)
    ) {
      raw += 'Z';
    }
    const d = new Date(raw);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
};

export const formatInUserTimeZone = (
  input: Date | string | number = new Date(),
  options: Intl.DateTimeFormatOptions = {},
  locale = 'en-IN',
  includeZoneAbbr = false,
  prefOverride?: string
): string => {
  const d = parseDateSafely(input);
  if (!d) return typeof input === 'string' ? input : '';
  const tz = prefOverride ? resolveEffectiveTimeZone(prefOverride) : resolveEffectiveTimeZone();
  try {
    const formatted = new Intl.DateTimeFormat(locale, {
      ...options,
      timeZone: tz,
    }).format(d);
    if (!includeZoneAbbr) return formatted;
    return `${formatted} ${getTimeZoneShortLabel(tz, d)}`;
  } catch {
    return d.toLocaleString(locale, options);
  }
};

export const formatTimeInUserTimeZone = (
  input: Date | string | number = new Date(),
  options: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: true },
  locale = 'en-IN',
  includeZoneAbbr = false,
  prefOverride?: string
): string => {
  const d = parseDateSafely(input);
  if (!d) return typeof input === 'string' ? input : '';
  const tz = prefOverride ? resolveEffectiveTimeZone(prefOverride) : resolveEffectiveTimeZone();
  try {
    const formatted = d.toLocaleTimeString(locale, {
      ...options,
      timeZone: tz,
    });
    if (!includeZoneAbbr) return formatted;
    return `${formatted} ${getTimeZoneShortLabel(tz, d)}`;
  } catch {
    return d.toLocaleTimeString(locale, options);
  }
};

export const formatDateInUserTimeZone = (
  input: Date | string | number = new Date(),
  options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' },
  locale = 'en-IN',
  prefOverride?: string
): string => {
  const d = parseDateSafely(input);
  if (!d) return typeof input === 'string' ? input : '';
  const tz = prefOverride ? resolveEffectiveTimeZone(prefOverride) : resolveEffectiveTimeZone();
  try {
    return d.toLocaleDateString(locale, {
      ...options,
      timeZone: tz,
    });
  } catch {
    return d.toLocaleDateString(locale, options);
  }
};

export const useUserTimeZone = () => {
  const [preference, setPreference] = useState<string>(() => getSavedTimeZonePreference());

  useEffect(() => {
    const sync = () => {
      setPreference(getSavedTimeZonePreference());
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === USER_TIMEZONE_STORAGE_KEY) sync();
    };
    window.addEventListener(TIMEZONE_CHANGED_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(TIMEZONE_CHANGED_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const effectiveTimeZone = resolveEffectiveTimeZone(preference);
  return {
    preference,
    effectiveTimeZone,
    shortLabel: getTimeZoneShortLabel(effectiveTimeZone),
    offsetLabel: getTimeZoneOffsetLabel(effectiveTimeZone),
    badgeText: getTimeZoneBadgeText(preference),
  };
};
