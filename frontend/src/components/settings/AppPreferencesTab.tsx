import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Activity,
  Check,
  CheckCircle,
  CheckSquare,
  CheckCheck,
  ChevronDown,
  Clock,
  Copy,
  Edit3,
  EyeOff,
  FileText,
  Loader2,
  Monitor,
  Moon,
  Palette,
  Plus,
  RotateCw,
  Save,
  Search,
  Share2,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import api, { invalidateApiCache } from '../../services/api';
import {
  useTheme,
  HERO_BANNER_THEMES,
  getHeroBannerPreset,
  normalizeHex,
} from '../../context/ThemeContext';
import { useNotification } from '../../context/NotificationContext';
import { GlobalModalBackdrop } from '../GlobalModalBackdrop';
import { ColorStudioModal } from './ColorStudioModal';
import { playSelectedNotificationChime as playChimeSound } from '../../utils/audioChime';
import { triggerHaptic } from '../../utils/haptics';
import { copyToClipboard } from '../../utils/clipboard';
import {
  TIMEZONE_PRESETS,
  getAllSupportedTimeZones,
  getBrowserTimeZone,
  getSavedTimeZonePreference,
  setSavedTimeZonePreference,
  getTimeZoneShortLabel,
  getTimeZoneOffsetLabel,
  getTimeZoneBadgeText,
  formatTimeInUserTimeZone,
} from '../../utils/timezone';
import {
  WHATSAPP_REPORT_PRESETS,
  WhatsAppShareFormat,
  CustomTemplatesMap,
  TEMPLATE_VARIABLES,
  WHATSAPP_CUSTOM_TEMPLATES_KEY,
  buildPresetSamplePreview,
  getSavedWhatsAppShareFormat,
  setSavedWhatsAppShareFormat,
  getSavedCustomTemplates,
  saveCustomTemplateForFormat,
  resetCustomTemplateForFormat,
} from '../../utils/whatsappReportPresets';

interface AppPreferencesTabProps {
  user: any;
  lastLocalAppearanceEditRef: React.MutableRefObject<number>;
  lastLocalTimezoneEditRef: React.MutableRefObject<number>;
  onTimezoneSynced?: (resolvedTz: string) => void;
}

const LiveTimeClock: React.FC<{ timeZonePref: string }> = React.memo(({ timeZonePref }) => {
  const [clock, setClock] = useState<string>(() =>
    formatTimeInUserTimeZone(
      new Date(),
      { hour: '2-digit', minute: '2-digit', hour12: true },
      'en-US',
      false,
      timeZonePref
    )
  );

  useEffect(() => {
    const updateClock = () => {
      setClock(
        formatTimeInUserTimeZone(
          new Date(),
          { hour: '2-digit', minute: '2-digit', hour12: true },
          'en-US',
          false,
          timeZonePref
        )
      );
    };
    updateClock();
    const timer = setInterval(updateClock, 15000);
    return () => clearInterval(timer);
  }, [timeZonePref]);

  return <>{clock}</>;
});

const IdentityTimezoneHeader: React.FC<{
  user: any;
  lastLocalTimezoneEditRef: React.MutableRefObject<number>;
  onTimezoneSynced?: (resolvedTz: string) => void;
}> = React.memo(({ user, lastLocalTimezoneEditRef, onTimezoneSynced }) => {
  const { notify } = useNotification();
  const timezonePickerRef = useRef<HTMLDivElement | null>(null);
  const [userTimeZonePref, setUserTimeZonePref] = useState<string>(() =>
    getSavedTimeZonePreference(user?.profile_metadata)
  );
  const [isTimezoneDropdownOpen, setIsTimezoneDropdownOpen] = useState(false);
  const [timezoneSearchQuery, setTimezoneSearchQuery] = useState('');
  const [isSavingTimezone, setIsSavingTimezone] = useState(false);

  useEffect(() => {
    const tz = user?.profile_metadata?.timezone;
    if (tz && Date.now() - lastLocalTimezoneEditRef.current > 5000) {
      setUserTimeZonePref(setSavedTimeZonePreference(tz));
    }
  }, [user?.profile_metadata?.timezone, lastLocalTimezoneEditRef]);

  useEffect(() => {
    if (!isTimezoneDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (timezonePickerRef.current && !timezonePickerRef.current.contains(e.target as Node)) {
        setIsTimezoneDropdownOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsTimezoneDropdownOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isTimezoneDropdownOpen]);

  const filteredTimezoneOptions = useMemo(() => {
    if (!isTimezoneDropdownOpen) return [];
    const q = timezoneSearchQuery.trim().toLowerCase();
    const presetIds = new Set(TIMEZONE_PRESETS.map((p) => p.id));
    const options = !q
      ? TIMEZONE_PRESETS
      : [
          ...TIMEZONE_PRESETS.filter(
            (p) =>
              p.id.toLowerCase().includes(q) ||
              p.label.toLowerCase().includes(q) ||
              p.region.toLowerCase().includes(q) ||
              p.shortHint.toLowerCase().includes(q)
          ),
          ...getAllSupportedTimeZones()
            .filter((tz) => !presetIds.has(tz) && tz.toLowerCase().includes(q))
            .slice(0, 25)
            .map((tz) => ({
              id: tz,
              label: tz,
              region: `${getTimeZoneShortLabel(tz)} • ${getTimeZoneOffsetLabel(tz)}`,
              shortHint: getTimeZoneShortLabel(tz),
            })),
        ];

    const now = new Date();
    return options.map((opt) => ({
      ...opt,
      subText:
        opt.id === 'auto'
          ? `Detected: ${getBrowserTimeZone()} (${getTimeZoneShortLabel('auto')})`
          : opt.region,
      timePreview: formatTimeInUserTimeZone(
        now,
        { hour: '2-digit', minute: '2-digit', hour12: true },
        'en-US',
        false,
        opt.id
      ),
    }));
  }, [isTimezoneDropdownOpen, timezoneSearchQuery]);

  const handleSelectTimeZone = async (nextTz: string) => {
    lastLocalTimezoneEditRef.current = Date.now();
    const saved = setSavedTimeZonePreference(nextTz);
    setUserTimeZonePref(saved);
    setIsTimezoneDropdownOpen(false);
    setTimezoneSearchQuery('');
    triggerHaptic('selection');
    onTimezoneSynced?.(saved);

    try {
      const storedUserRaw = localStorage.getItem('user');
      if (storedUserRaw) {
        const parsedUser = JSON.parse(storedUserRaw);
        parsedUser.profile_metadata = { ...(parsedUser.profile_metadata || {}), timezone: saved };
        localStorage.setItem('user', JSON.stringify(parsedUser));
      }
    } catch { }

    setIsSavingTimezone(true);
    try {
      await api.put('/auth/profile', { profile_metadata: { timezone: saved } });
    } catch {
      // Local persistence still applies immediately
    } finally {
      setIsSavingTimezone(false);
    }

    notify.success(
      'Timezone Updated',
      `Active timezone set to ${getTimeZoneBadgeText(saved)}.`,
      { category: 'SYSTEM', duration: 2800 }
    );
  };

  return (
    <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-navy-900 border border-slate-200/90 dark:border-navy-800 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
      <div className="flex items-center gap-3.5 min-w-0">
        <div className="w-11 h-11 rounded-2xl bg-brand-500/10 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0 border border-brand-500/20">
          <Sliders className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-base font-bold text-slate-900 dark:text-white font-display">
              Nandha LeetCode Tracker
            </h3>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
              v4.7.0 • Live
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
            Nandha Engineering College, Erode
          </p>
        </div>
      </div>

      <div
        ref={timezonePickerRef}
        className="relative flex items-center gap-2 self-stretch sm:self-auto justify-between sm:justify-end pt-3 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-navy-800/80 shrink-0"
      >
        <button
          type="button"
          onClick={() => {
            setIsTimezoneDropdownOpen((prev) => !prev);
            setTimezoneSearchQuery('');
          }}
          className={`w-full sm:w-auto flex items-center justify-between sm:justify-start gap-2 px-3 py-1.5 rounded-xl border text-xs transition-colors cursor-pointer active:scale-[0.98] ${
            isTimezoneDropdownOpen
              ? 'bg-brand-50/70 dark:bg-brand-950/40 border-brand-500 ring-2 ring-brand-500/20 text-brand-700 dark:text-brand-300'
              : 'bg-slate-50 dark:bg-navy-950 border-slate-200/80 dark:border-navy-800 hover:border-brand-400 dark:hover:border-brand-500 text-slate-600 dark:text-slate-300'
          }`}
          title="Click to change active timezone"
        >
          <div className="flex items-center gap-2 min-w-0">
            {isSavingTimezone ? (
              <Loader2 className="w-3.5 h-3.5 text-brand-500 animate-spin shrink-0" />
            ) : (
              <Clock className="w-3.5 h-3.5 text-brand-500 shrink-0" />
            )}
            <span className="font-medium shrink-0">Timezone:</span>
            <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
              {getTimeZoneBadgeText(userTimeZonePref)}
            </span>
            <span className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded-md bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-navy-700 text-[10px] font-mono font-bold text-brand-600 dark:text-brand-400 shrink-0">
              <LiveTimeClock timeZonePref={userTimeZonePref} />
            </span>
          </div>
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
              isTimezoneDropdownOpen ? 'rotate-180 text-brand-500' : ''
            }`}
          />
        </button>

        {isTimezoneDropdownOpen && (
          <div className="absolute z-[120] top-full left-0 sm:left-auto sm:right-0 mt-2 w-full sm:w-80 bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50/90 dark:bg-navy-900/90 border-b border-slate-200/80 dark:border-navy-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Select Timezone
                </p>
                <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  Now: <LiveTimeClock timeZonePref={userTimeZonePref} /> ({getTimeZoneOffsetLabel(userTimeZonePref)})
                </p>
              </div>
              {userTimeZonePref !== 'Asia/Kolkata' && (
                <button
                  type="button"
                  onClick={() => handleSelectTimeZone('Asia/Kolkata')}
                  className="px-2 py-1 rounded-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 hover:border-brand-400 text-[10px] font-bold text-brand-600 dark:text-brand-400 cursor-pointer shrink-0"
                >
                  Reset IST
                </button>
              )}
            </div>

            <div className="p-2 border-b border-slate-100 dark:border-navy-800/80">
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={timezoneSearchQuery}
                  onChange={(e) => setTimezoneSearchQuery(e.target.value)}
                  placeholder="Search city or zone (e.g. Dubai, UTC, New_York)..."
                  autoFocus
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:border-brand-500"
                />
              </div>
            </div>

            <div className="max-h-64 overflow-y-auto p-1.5 space-y-1 custom-scrollbar">
              {filteredTimezoneOptions.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No matching timezones found
                </div>
              ) : (
                filteredTimezoneOptions.map((opt) => {
                  const isActive = userTimeZonePref === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectTimeZone(opt.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-brand-50 dark:bg-brand-950/60 border border-brand-200 dark:border-brand-800 text-brand-700 dark:text-brand-300'
                          : 'hover:bg-slate-50 dark:hover:bg-navy-900 text-slate-700 dark:text-slate-200 border border-transparent'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold truncate">{opt.label}</span>
                          <span className="text-[9.5px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300 shrink-0">
                            {opt.timePreview}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {opt.subText}
                        </p>
                      </div>
                      {isActive && <Check className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400 stroke-[3] shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

const AppearanceThemeCard: React.FC<{
  lastLocalAppearanceEditRef: React.MutableRefObject<number>;
}> = React.memo(({ lastLocalAppearanceEditRef }) => {
  const {
    theme,
    themeMode,
    setTheme,
    setSystemTheme,
    accentColor,
    setAccentColor,
    customAccentHex,
    setCustomAccentHex,
    heroTheme,
    setHeroTheme,
    heroCustomColor,
    setHeroCustomColor,
    heroCustomTextColor,
    setHeroCustomTextColor,
  } = useTheme();

  const [customAccentDraft, setCustomAccentDraft] = useState<string>(customAccentHex || '#3b82f6');
  const [customHeroDraft, setCustomHeroDraft] = useState<string>(heroCustomColor || '#132238');
  const [customHeroTextDraft, setCustomHeroTextDraft] = useState<string>(heroCustomTextColor || '#ffffff');
  const [activeColorPicker, setActiveColorPicker] = useState<'accent' | 'hero-bg' | 'hero-text' | null>(null);

  const appearanceSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingMetaPatchRef = useRef<Record<string, any>>({});
  const pendingTopFieldsRef = useRef<{ theme?: string; accent_color?: string }>({});

  useEffect(() => {
    setCustomAccentDraft(customAccentHex);
  }, [customAccentHex]);

  useEffect(() => {
    setCustomHeroDraft(heroCustomColor);
  }, [heroCustomColor]);

  useEffect(() => {
    setCustomHeroTextDraft(heroCustomTextColor);
  }, [heroCustomTextColor]);

  const flushAppearanceSync = () => {
    if (appearanceSyncTimerRef.current) {
      clearTimeout(appearanceSyncTimerRef.current);
      appearanceSyncTimerRef.current = null;
    }
    const hasMeta = Object.keys(pendingMetaPatchRef.current).length > 0;
    const hasTop = Object.keys(pendingTopFieldsRef.current).length > 0;
    if (!hasMeta && !hasTop) return;

    const fullMeta = { ...pendingMetaPatchRef.current };
    const topFields = { ...pendingTopFieldsRef.current };
    pendingMetaPatchRef.current = {};
    pendingTopFieldsRef.current = {};

    try {
      localStorage.setItem('nec_appearance_updated_at', String(fullMeta.appearance_updated_at || Date.now()));
      const storedUserRaw = localStorage.getItem('user');
      if (storedUserRaw) {
        const parsedUser = JSON.parse(storedUserRaw);
        parsedUser.profile_metadata = { ...(parsedUser.profile_metadata || {}), ...fullMeta };
        localStorage.setItem('user', JSON.stringify(parsedUser));
      }
    } catch { }
    invalidateApiCache('/auth/me');
    try {
      api.put('/auth/profile', {
        ...topFields,
        profile_metadata: fullMeta,
      }).then(() => invalidateApiCache('/auth/me')).catch(() => { });
    } catch { }
  };

  useEffect(() => {
    return () => {
      flushAppearanceSync();
    };
  }, []);

  const customCardPreset = useMemo(
    () => getHeroBannerPreset('custom', customHeroDraft, customHeroTextDraft),
    [customHeroDraft, customHeroTextDraft]
  );

  const activeBg = normalizeHex(customHeroDraft) || heroCustomColor;
  const activeText = normalizeHex(customHeroTextDraft) || heroCustomTextColor;
  const isCustomHeroActive = heroTheme === 'custom';

  const syncAppearanceToServer = (
    metadataPatch: Record<string, any>,
    topLevelFields?: { theme?: string; accent_color?: string }
  ) => {
    const editedAt = Date.now();
    lastLocalAppearanceEditRef.current = editedAt;
    pendingMetaPatchRef.current = { ...pendingMetaPatchRef.current, ...metadataPatch, appearance_updated_at: editedAt };
    if (topLevelFields) {
      pendingTopFieldsRef.current = { ...pendingTopFieldsRef.current, ...topLevelFields };
    }

    if (appearanceSyncTimerRef.current) {
      clearTimeout(appearanceSyncTimerRef.current);
    }

    // Defer localStorage JSON serialization & API sync until after the paint frame so theme taps are instant
    appearanceSyncTimerRef.current = setTimeout(() => {
      flushAppearanceSync();
    }, 240);
  };

  const applyCustomColors = (bgInput: string, textInput: string) => {
    const normBg = normalizeHex(bgInput);
    const normTxt = normalizeHex(textInput);
    if (!normBg || !normTxt) return;
    lastLocalAppearanceEditRef.current = Date.now();
    setCustomHeroDraft(normBg);
    setCustomHeroTextDraft(normTxt);
    setHeroCustomColor(normBg);
    setHeroCustomTextColor(normTxt);
    syncAppearanceToServer({
      hero_theme: 'custom',
      hero_custom_color: normBg,
      hero_custom_text: normTxt,
    });
  };

  const handleColorStudioSelect = (nextHex: string) => {
    if (activeColorPicker === 'accent') {
      lastLocalAppearanceEditRef.current = Date.now();
      setCustomAccentDraft(nextHex);
      setCustomAccentHex(nextHex);
      syncAppearanceToServer(
        { accent_color: 'custom', accent_custom_color: nextHex },
        { accent_color: 'custom' }
      );
    } else if (activeColorPicker === 'hero-bg') {
      applyCustomColors(nextHex, activeText);
    } else if (activeColorPicker === 'hero-text') {
      applyCustomColors(activeBg, nextHex);
    }
  };

  return (
    <div className="bg-white dark:bg-navy-900 rounded-2xl p-4 sm:p-6 border border-slate-200/90 dark:border-navy-800 shadow-xs space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap border-b border-slate-100 dark:border-navy-800/80 pb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-950/70 dark:text-brand-400 flex items-center justify-center shrink-0 border border-brand-200/60 dark:border-brand-800/60 shadow-2xs">
            <Palette className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Appearance
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Choose how Nandha LeetCode looks on your device
            </p>
          </div>
        </div>
        <div className="shrink-0 flex items-center">
          <span className="text-[11px] font-medium px-3 py-1 rounded-full bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-300 capitalize border border-slate-200/80 dark:border-navy-700 whitespace-nowrap inline-flex items-center justify-center">
            {themeMode === 'system' ? `Auto (${theme})` : `${theme} Mode`}
          </span>
        </div>
      </div>

      {/* Interactive Live Preview Theme Switcher */}
      <div className="grid grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={(e) => {
            setTheme('light', { x: e.clientX, y: e.clientY });
            triggerHaptic('selection');
            syncAppearanceToServer({ theme: 'light' }, { theme: 'light' });
          }}
          className={`group p-2 sm:p-2.5 rounded-2xl border text-left cursor-pointer active:scale-[0.98] transition-transform select-none ${
            themeMode === 'light'
              ? 'border-brand-500 bg-brand-50/50 dark:bg-brand-950/30 ring-2 ring-brand-500/25 shadow-sm'
              : 'border-slate-200/90 dark:border-navy-800 bg-slate-50/70 dark:bg-navy-950/50 hover:border-slate-300 dark:hover:border-navy-700'
          }`}
        >
          <div className="h-12 sm:h-14 rounded-xl bg-slate-100 border border-slate-200/90 p-1.5 flex flex-col justify-between overflow-hidden mb-2 shadow-2xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              </div>
              <span className="w-5 h-1.5 rounded-full bg-brand-500/80" />
            </div>
            <div className="bg-white rounded-md p-1 border border-slate-200/80 space-y-1">
              <div className="w-3/4 h-1 rounded-full bg-slate-300" />
              <div className="w-1/2 h-1 rounded-full bg-brand-500/40" />
            </div>
          </div>
          <div className="flex items-center justify-between gap-1 px-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <Sun className={`w-3.5 h-3.5 shrink-0 ${themeMode === 'light' ? 'text-amber-500 stroke-[2.5]' : 'text-slate-500 dark:text-slate-400'}`} />
              <span className="text-xs font-bold text-slate-900 dark:text-white truncate">Light</span>
            </div>
            {themeMode === 'light' && <Check className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400 stroke-[3] shrink-0" />}
          </div>
        </button>

        <button
          type="button"
          onClick={(e) => {
            setTheme('dark', { x: e.clientX, y: e.clientY });
            triggerHaptic('selection');
            syncAppearanceToServer({ theme: 'dark' }, { theme: 'dark' });
          }}
          className={`group p-2 sm:p-2.5 rounded-2xl border text-left cursor-pointer active:scale-[0.98] transition-transform select-none ${
            themeMode === 'dark'
              ? 'border-brand-500 bg-brand-50/50 dark:bg-brand-950/30 ring-2 ring-brand-500/25 shadow-sm'
              : 'border-slate-200/90 dark:border-navy-800 bg-slate-50/70 dark:bg-navy-950/50 hover:border-slate-300 dark:hover:border-navy-700'
          }`}
        >
          <div className="h-12 sm:h-14 rounded-xl bg-[#070a12] border border-slate-800 p-1.5 flex flex-col justify-between overflow-hidden mb-2 shadow-2xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500/80" />
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500/80" />
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500/80" />
              </div>
              <span className="w-5 h-1.5 rounded-full bg-brand-400" />
            </div>
            <div className="bg-[#0f172a] rounded-md p-1 border border-slate-800/90 space-y-1">
              <div className="w-3/4 h-1 rounded-full bg-slate-600" />
              <div className="w-1/2 h-1 rounded-full bg-brand-400/70" />
            </div>
          </div>
          <div className="flex items-center justify-between gap-1 px-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <Moon className={`w-3.5 h-3.5 shrink-0 ${themeMode === 'dark' ? 'text-brand-400 stroke-[2.5]' : 'text-slate-500 dark:text-slate-400'}`} />
              <span className="text-xs font-bold text-slate-900 dark:text-white truncate">Dark</span>
            </div>
            {themeMode === 'dark' && <Check className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400 stroke-[3] shrink-0" />}
          </div>
        </button>

        <button
          type="button"
          onClick={(e) => {
            setSystemTheme({ x: e.clientX, y: e.clientY });
            triggerHaptic('selection');
            syncAppearanceToServer({ theme: 'system' }, { theme: 'system' });
          }}
          className={`group p-2 sm:p-2.5 rounded-2xl border text-left cursor-pointer active:scale-[0.98] transition-transform select-none ${
            themeMode === 'system'
              ? 'border-brand-500 bg-brand-50/50 dark:bg-brand-950/30 ring-2 ring-brand-500/25 shadow-sm'
              : 'border-slate-200/90 dark:border-navy-800 bg-slate-50/70 dark:bg-navy-950/50 hover:border-slate-300 dark:hover:border-navy-700'
          }`}
        >
          <div className="h-12 sm:h-14 rounded-xl border border-slate-300/80 dark:border-slate-700 overflow-hidden mb-2 grid grid-cols-2 shadow-2xs">
            <div className="bg-slate-100 p-1.5 flex flex-col justify-between">
              <span className="w-3 h-1 rounded-full bg-brand-500/70" />
              <div className="bg-white rounded-sm p-1 space-y-1 border border-slate-200">
                <div className="w-full h-1 rounded-full bg-slate-300" />
                <div className="w-2/3 h-1 rounded-full bg-brand-500/40" />
              </div>
            </div>
            <div className="bg-[#070a12] p-1.5 flex flex-col justify-between">
              <span className="w-3 h-1 rounded-full bg-brand-400 self-end" />
              <div className="bg-[#0f172a] rounded-sm p-1 space-y-1 border border-slate-800">
                <div className="w-full h-1 rounded-full bg-slate-600" />
                <div className="w-2/3 h-1 rounded-full bg-brand-400/70" />
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-1 px-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <Monitor className={`w-3.5 h-3.5 shrink-0 ${themeMode === 'system' ? 'text-brand-500 stroke-[2.5]' : 'text-slate-500 dark:text-slate-400'}`} />
              <span className="text-xs font-bold text-slate-900 dark:text-white truncate">System</span>
            </div>
            {themeMode === 'system' && <Check className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400 stroke-[3] shrink-0" />}
          </div>
        </button>
      </div>

      {/* Signature App Brand Themes — 1-Tap Blinkit & Telegram Experiences */}
      <div className="pt-2">
        <div className="flex items-center justify-between mb-2.5 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Signature App Themes
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-brand-500/10 text-brand-600 dark:text-brand-400 border border-brand-500/20">
              1-Tap Studio
            </span>
          </div>
          {(accentColor === 'blinkit' || accentColor === 'telegram') && (
            <button
              type="button"
              onClick={(e) => {
                setAccentColor('indigo', { x: e.clientX, y: e.clientY });
                setHeroTheme('obsidian');
                triggerHaptic('selection');
                syncAppearanceToServer(
                  { accent_color: 'indigo', hero_theme: 'obsidian' },
                  { accent_color: 'indigo' }
                );
              }}
              className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer active:scale-95"
            >
              Restore Classic Indigo
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {/* Blinkit Signature Theme */}
          <button
            type="button"
            onClick={(e) => {
              setTheme('light', { x: e.clientX, y: e.clientY });
              setAccentColor('blinkit', { x: e.clientX, y: e.clientY });
              setHeroTheme('blinkit');
              triggerHaptic('selection');
              syncAppearanceToServer(
                { theme: 'light', accent_color: 'blinkit', hero_theme: 'blinkit' },
                { theme: 'light', accent_color: 'blinkit' }
              );
            }}
            className={`group p-3 rounded-2xl border text-left cursor-pointer active:scale-[0.98] transition-all flex items-center justify-between gap-3 ${
              accentColor === 'blinkit'
                ? 'border-[#0c831f] bg-[#f8cb46]/20 dark:bg-[#0c831f]/15 ring-2 ring-[#f8cb46]/60 shadow-sm'
                : 'border-slate-200/90 dark:border-navy-800 bg-slate-50/70 dark:bg-navy-950/50 hover:border-[#f8cb46]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center border border-[#0c831f]/25 shadow-2xs overflow-hidden relative"
                style={{ background: 'linear-gradient(135deg, #f8cb46 55%, #0c831f 55%)' }}
              >
                <span className="text-[11px] font-black tracking-tight text-stone-900 bg-white/90 px-1.5 py-0.5 rounded-md shadow-2xs">
                  B
                </span>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">Blinkit</span>
                  <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase bg-[#f8cb46] text-stone-950">
                    Fresh
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Vibrant Yellow &amp; Grocer Green UI
                </p>
              </div>
            </div>
            {accentColor === 'blinkit' ? (
              <span className="w-5 h-5 rounded-full bg-[#0c831f] text-white flex items-center justify-center shrink-0">
                <Check className="w-3 h-3 stroke-[3]" />
              </span>
            ) : (
              <span className="text-[10px] font-bold text-[#0c831f] dark:text-emerald-400 shrink-0">Apply</span>
            )}
          </button>

          {/* Telegram Signature Theme */}
          <button
            type="button"
            onClick={(e) => {
              setAccentColor('telegram', { x: e.clientX, y: e.clientY });
              setHeroTheme('telegram');
              triggerHaptic('selection');
              syncAppearanceToServer(
                { accent_color: 'telegram', hero_theme: 'telegram' },
                { accent_color: 'telegram' }
              );
            }}
            className={`group p-3 rounded-2xl border text-left cursor-pointer active:scale-[0.98] transition-all flex items-center justify-between gap-3 ${
              accentColor === 'telegram'
                ? 'border-[#2aabee] bg-[#2aabee]/12 dark:bg-[#17212b] ring-2 ring-[#2aabee]/35 shadow-sm'
                : 'border-slate-200/90 dark:border-navy-800 bg-slate-50/70 dark:bg-navy-950/50 hover:border-[#2aabee]/60'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center border border-[#2aabee]/35 shadow-2xs"
                style={{ background: 'linear-gradient(135deg, #2aabee 0%, #1d8ac6 60%, #17212b 100%)' }}
              >
                <span className="text-[11px] font-black tracking-tight text-white">TG</span>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">Telegram</span>
                  <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase bg-[#2aabee]/15 text-[#1d8ac6] dark:text-[#54c0f5] border border-[#2aabee]/30">
                    Azure
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Sky Azure &amp; Night Slate UI
                </p>
              </div>
            </div>
            {accentColor === 'telegram' ? (
              <span className="w-5 h-5 rounded-full bg-[#2aabee] text-white flex items-center justify-center shrink-0">
                <Check className="w-3 h-3 stroke-[3]" />
              </span>
            ) : (
              <span className="text-[10px] font-bold text-[#2aabee] shrink-0">Apply</span>
            )}
          </button>
        </div>
      </div>

      {/* Accent Color Palette Selector */}
      <div className="pt-2">
        <div className="flex items-center justify-between mb-2.5 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Accent Color Theme
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-brand-500/10 text-brand-600 dark:text-brand-400 border border-brand-500/20 capitalize">
              {accentColor === 'custom' ? `Custom (${customAccentHex.toUpperCase()})` : accentColor}
            </span>
          </div>
          {accentColor !== 'indigo' && (
            <button
              type="button"
              onClick={(e) => {
                setAccentColor('indigo', { x: e.clientX, y: e.clientY });
                triggerHaptic('selection');
                syncAppearanceToServer({ accent_color: 'indigo' }, { accent_color: 'indigo' });
              }}
              className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer active:scale-95"
            >
              Reset to Default
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {[
            { id: 'indigo', label: 'Indigo', sub: 'Default', hex: '#4F46E5', glow: 'rgba(79,70,229,0.28)' },
            { id: 'telegram', label: 'Telegram', sub: 'Azure', hex: '#2AABEE', glow: 'rgba(42,171,238,0.32)' },
            { id: 'blinkit', label: 'Blinkit', sub: 'Fresh', hex: '#0C831F', secondaryHex: '#F8CB46', glow: 'rgba(248,203,70,0.38)' },
            { id: 'cyan', label: 'Cyan', sub: 'Cyber', hex: '#06B6D4', glow: 'rgba(6,182,212,0.28)' },
            { id: 'emerald', label: 'Emerald', sub: 'Mint', hex: '#10B981', glow: 'rgba(16,185,129,0.28)' },
            { id: 'violet', label: 'Violet', sub: 'Prestige', hex: '#8B5CF6', glow: 'rgba(139,92,246,0.28)' },
            { id: 'amber', label: 'Amber', sub: 'Gold', hex: '#F59E0B', glow: 'rgba(245,158,11,0.28)' },
            { id: 'rose', label: 'Rose', sub: 'Ruby', hex: '#F43F5E', glow: 'rgba(244,63,94,0.28)' },
          ].map((acc) => {
            const isSelected = accentColor === acc.id;
            return (
              <button
                key={acc.id}
                type="button"
                onClick={(e) => {
                  setAccentColor(acc.id, { x: e.clientX, y: e.clientY });
                  triggerHaptic('selection');
                  syncAppearanceToServer({ accent_color: acc.id }, { accent_color: acc.id });
                }}
                className={`p-2.5 rounded-2xl border text-left cursor-pointer active:scale-95 transition-transform duration-75 ${
                  isSelected
                    ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-950/40 ring-2 ring-brand-500/25'
                    : 'border-slate-200 dark:border-navy-800 bg-slate-50/60 dark:bg-navy-950/50 hover:border-slate-300 dark:hover:border-navy-700'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span
                    className="w-5 h-5 rounded-full shrink-0 ring-2 ring-white dark:ring-navy-900 shadow-sm"
                    style={{
                      background: (acc as any).secondaryHex
                        ? `linear-gradient(135deg, ${(acc as any).secondaryHex} 50%, ${acc.hex} 50%)`
                        : acc.hex,
                      boxShadow: `0 0 12px ${acc.glow}`,
                    }}
                  />
                  {isSelected ? (
                    <span className="w-4 h-4 rounded-full bg-brand-600 text-white flex items-center justify-center shadow-2xs">
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                  ) : (
                    <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      {acc.sub}
                    </span>
                  )}
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white truncate">{acc.label}</div>
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">{acc.hex}</div>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setActiveColorPicker('accent');
            }}
            className={`p-2.5 rounded-2xl border text-left cursor-pointer active:scale-95 transition-transform block ${
              accentColor === 'custom'
                ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-950/40 ring-2 ring-brand-500/25'
                : 'border-dashed border-slate-300 dark:border-navy-700 bg-slate-50/60 dark:bg-navy-950/50 hover:border-brand-400'
            }`}
            title="Open Custom Accent Color Studio"
          >
            <div className="flex items-center justify-between mb-2">
              <span
                className="w-5 h-5 rounded-full shrink-0 ring-2 ring-white dark:ring-navy-900 shadow-sm"
                style={{
                  background:
                    accentColor === 'custom'
                      ? customAccentHex
                      : 'conic-gradient(from 0deg, #ef4444, #f59e0b, #10b981, #3b82f6, #8b5cf6, #ef4444)',
                }}
              />
              {accentColor === 'custom' ? (
                <span className="w-4 h-4 rounded-full bg-brand-600 text-white flex items-center justify-center shadow-2xs">
                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                </span>
              ) : (
                <span className="text-[9px] font-bold uppercase tracking-wider text-brand-500">Pick</span>
              )}
            </div>
            <div className="text-xs font-bold text-slate-900 dark:text-white truncate">Custom</div>
            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate uppercase">{customAccentHex}</div>
          </button>
        </div>
      </div>

      {/* Dashboard Hero Banner Color Theme Selector */}
      <div className="pt-3 border-t border-slate-100 dark:border-navy-800/80 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Dashboard Hero Banner Color
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-900 text-white dark:bg-white/10 dark:text-slate-200 border border-slate-700/40 dark:border-white/15">
              {heroTheme === 'custom'
                ? `Custom (${heroCustomColor.toUpperCase()})`
                : getHeroBannerPreset(heroTheme, heroCustomColor, heroCustomTextColor).label}
            </span>
          </div>
          {heroTheme !== 'obsidian' && (
            <button
              type="button"
              onClick={() => {
                setHeroTheme('obsidian');
                triggerHaptic('selection');
                syncAppearanceToServer({ hero_theme: 'obsidian' });
              }}
              className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer active:scale-95"
            >
              Reset to Dark Default
            </button>
          )}
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Choose from 6 curated presets (Dark Obsidian default, plus Blinkit &amp; Telegram) or pick Custom to set your own background &amp; text colors.
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          {HERO_BANNER_THEMES.map((preset) => {
            const isSelected = heroTheme === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setHeroTheme(preset.id);
                  triggerHaptic('selection');
                  syncAppearanceToServer({ hero_theme: preset.id });
                }}
                className={`group p-2 rounded-2xl border text-left cursor-pointer active:scale-[0.97] transition-transform select-none ${
                  isSelected
                    ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-950/35 ring-2 ring-brand-500/25 shadow-sm'
                    : 'border-slate-200/90 dark:border-navy-800 bg-slate-50/70 dark:bg-navy-950/50 hover:border-slate-300 dark:hover:border-navy-700'
                }`}
              >
                <div
                  className="h-12 rounded-xl p-1.5 flex flex-col justify-between overflow-hidden mb-2 shadow-2xs"
                  style={{
                    background: preset.previewBg,
                    border: `1px solid ${preset.previewBorder}`,
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className="w-4 h-1 rounded-full opacity-90"
                      style={{ backgroundColor: preset.isDark ? '#34d399' : '#059669' }}
                    />
                    {isSelected && (
                      <span className="w-3.5 h-3.5 rounded-full bg-brand-500 text-white flex items-center justify-center">
                        <Check className="w-2 h-2 stroke-[3]" />
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div
                      className="w-2/3 h-1.5 rounded-full"
                      style={{ backgroundColor: preset.isDark ? 'rgba(255,255,255,0.85)' : 'rgba(15,23,42,0.8)' }}
                    />
                    <div
                      className="w-full h-2 rounded-md"
                      style={{ backgroundColor: preset.accentHex }}
                    />
                  </div>
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white truncate">{preset.label}</div>
                <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate">{preset.sub}</div>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => {
              const bg = normalizeHex(customHeroDraft) || heroCustomColor;
              const txt = normalizeHex(customHeroTextDraft) || heroCustomTextColor;
              applyCustomColors(bg, txt);
              triggerHaptic('selection');
            }}
            className={`group p-2 rounded-2xl border text-left cursor-pointer active:scale-[0.97] transition-transform select-none ${
              isCustomHeroActive
                ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-950/35 ring-2 ring-brand-500/25 shadow-sm'
                : 'border-dashed border-slate-300 dark:border-navy-700 bg-slate-50/70 dark:bg-navy-950/50 hover:border-brand-400'
            }`}
          >
            <div
              className="h-12 rounded-xl p-1.5 flex flex-col justify-between overflow-hidden mb-2 shadow-2xs"
              style={{
                background: customCardPreset.previewBg,
                border: `1px solid ${customCardPreset.previewBorder}`,
              }}
            >
              <div className="flex items-center justify-between">
                <span
                  className="w-4 h-1 rounded-full opacity-90"
                  style={{ backgroundColor: normalizeHex(customHeroTextDraft) || '#ffffff' }}
                />
                {isCustomHeroActive ? (
                  <span className="w-3.5 h-3.5 rounded-full bg-brand-500 text-white flex items-center justify-center">
                    <Check className="w-2 h-2 stroke-[3]" />
                  </span>
                ) : (
                  <Palette className="w-3 h-3 text-white/80" />
                )}
              </div>
              <div className="space-y-1">
                <div
                  className="w-2/3 h-1.5 rounded-full"
                  style={{ backgroundColor: normalizeHex(customHeroTextDraft) || '#ffffff' }}
                />
                <div
                  className="w-full h-2 rounded-md"
                  style={{ backgroundColor: 'rgba(255,255,255,0.28)' }}
                />
              </div>
            </div>
            <div className="text-xs font-bold text-slate-900 dark:text-white truncate">Custom</div>
            <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate">Bg &amp; Text</div>
          </button>
        </div>

        {/* Custom Background + Text Color Studio */}
        <div
          className={`rounded-2xl p-3.5 sm:p-4 border space-y-3.5 ${
            isCustomHeroActive
              ? 'border-brand-500/70 bg-brand-50/40 dark:bg-brand-950/20 ring-1 ring-brand-500/20'
              : 'border-slate-200/90 dark:border-navy-800 bg-slate-50/70 dark:bg-navy-950/50'
          }`}
        >
          <div
            className="rounded-xl p-3 sm:p-3.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            style={customCardPreset.containerStyle}
          >
            <div className="min-w-0">
              <div className="text-[10px] font-medium" style={customCardPreset.eyebrowStyle}>
                Welcome back,
              </div>
              <div className="text-sm font-bold tracking-tight truncate" style={customCardPreset.titleStyle}>
                Admin Preview
              </div>
              <div className="text-[10.5px] truncate" style={customCardPreset.descStyle}>
                Live preview of your selected background &amp; text colors.
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-2.5 py-1 rounded-lg text-[10px] font-semibold" style={customCardPreset.primaryBtnStyle}>
                Fetch Live Data
              </span>
              <span className="px-2.5 py-1 rounded-lg text-[10px] font-semibold border" style={customCardPreset.secondaryBtnStyle}>
                Import
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-white/80 dark:bg-navy-900/70 border border-slate-200/80 dark:border-white/[0.08] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setActiveColorPicker('hero-bg');
                    }}
                    className="relative w-8 h-8 rounded-lg cursor-pointer shrink-0 border border-slate-300/80 dark:border-white/20 shadow-2xs overflow-hidden hover:scale-105 active:scale-95 transition-transform"
                    style={{ backgroundColor: activeBg }}
                    title="Open Background Color Studio"
                    aria-label="Choose custom hero background color"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white">Background Color</div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Card gradient base</div>
                  </div>
                </div>
                <input
                  type="text"
                  value={customHeroDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomHeroDraft(val);
                    if (normalizeHex(val)) {
                      applyCustomColors(val, activeText);
                    }
                  }}
                  placeholder="#132238"
                  maxLength={7}
                  aria-label="Custom hero background hex color"
                  className="w-24 h-8 px-2 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-[11px] font-mono font-bold text-slate-900 dark:text-white uppercase focus:outline-none focus:ring-2 focus:ring-brand-500/40"
                />
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {['#0B192C', '#1A103D', '#072E28', '#310B1E', '#18181B', '#1E293B', '#EEF2FF'].map((bgHex) => (
                  <button
                    key={bgHex}
                    type="button"
                    onClick={() => applyCustomColors(bgHex, activeText)}
                    title={`Background ${bgHex}`}
                    style={{ backgroundColor: bgHex }}
                    className={`w-5 h-5 rounded-md border transition-transform cursor-pointer hover:scale-110 ${
                      isCustomHeroActive && activeBg.toLowerCase() === bgHex.toLowerCase()
                        ? 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-navy-900 border-white'
                        : 'border-slate-300/60 dark:border-white/25'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-white/80 dark:bg-navy-900/70 border border-slate-200/80 dark:border-white/[0.08] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setActiveColorPicker('hero-text');
                    }}
                    className="relative w-8 h-8 rounded-lg cursor-pointer shrink-0 border border-slate-300/80 dark:border-white/20 shadow-2xs overflow-hidden hover:scale-105 active:scale-95 transition-transform"
                    style={{ backgroundColor: activeText }}
                    title="Open Text Color Studio"
                    aria-label="Choose custom hero text color"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white">Text Color</div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Heading &amp; labels</div>
                  </div>
                </div>
                <input
                  type="text"
                  value={customHeroTextDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomHeroTextDraft(val);
                    if (normalizeHex(val)) {
                      applyCustomColors(activeBg, val);
                    }
                  }}
                  placeholder="#FFFFFF"
                  maxLength={7}
                  aria-label="Custom hero text hex color"
                  className="w-24 h-8 px-2 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-[11px] font-mono font-bold text-slate-900 dark:text-white uppercase focus:outline-none focus:ring-2 focus:ring-brand-500/40"
                />
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {['#FFFFFF', '#E2E8F0', '#FDE68A', '#A7F3D0', '#93C5FD', '#FDA4AF', '#0F172A'].map((txtHex) => (
                  <button
                    key={txtHex}
                    type="button"
                    onClick={() => applyCustomColors(activeBg, txtHex)}
                    title={`Text ${txtHex}`}
                    style={{ backgroundColor: txtHex }}
                    className={`w-5 h-5 rounded-md border transition-transform cursor-pointer hover:scale-110 ${
                      isCustomHeroActive && activeText.toLowerCase() === txtHex.toLowerCase()
                        ? 'ring-2 ring-brand-500 ring-offset-1 dark:ring-offset-navy-900 border-slate-900 dark:border-white'
                        : 'border-slate-300/80 dark:border-white/25'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sleek In-App Color Studio Modal (Replaces OS Color Picker Dialog) */}
      <ColorStudioModal
        isOpen={activeColorPicker !== null}
        onClose={() => setActiveColorPicker(null)}
        title={
          activeColorPicker === 'accent'
            ? 'Custom Accent Color'
            : activeColorPicker === 'hero-bg'
              ? 'Hero Background Color'
              : 'Hero Text Color'
        }
        subtitle={
          activeColorPicker === 'accent'
            ? 'Live theme accent across buttons, pills & highlights'
            : activeColorPicker === 'hero-bg'
              ? 'Custom gradient base for dashboard hero banner'
              : 'High-contrast heading & label text color'
        }
        value={
          activeColorPicker === 'accent'
            ? customAccentDraft
            : activeColorPicker === 'hero-bg'
              ? activeBg
              : activeText
        }
        presets={
          activeColorPicker === 'hero-bg'
            ? ['#0B192C', '#1A103D', '#072E28', '#310B1E', '#18181B', '#1E293B', '#312E81', '#064E3B', '#4C0519', '#EEF2FF']
            : activeColorPicker === 'hero-text'
              ? ['#FFFFFF', '#F8FAFC', '#E2E8F0', '#FDE68A', '#A7F3D0', '#93C5FD', '#DDD6FE', '#FDA4AF', '#CBD5E1', '#0F172A']
              : ['#4F46E5', '#2563EB', '#06B6D4', '#10B981', '#8B5CF6', '#EC4899', '#F43F5E', '#F59E0B', '#14B8A6', '#6366F1']
        }
        onChange={handleColorStudioSelect}
        onDone={handleColorStudioSelect}
      />
    </div>
  );
});

const WhatsappReportFormatCard: React.FC<{ user: any }> = React.memo(({ user }) => {
  const { notify } = useNotification();
  const [whatsappReportPreset, setWhatsappReportPreset] = useState<WhatsAppShareFormat>(() =>
    getSavedWhatsAppShareFormat()
  );
  const [customWhatsappTemplates, setCustomWhatsappTemplates] = useState<CustomTemplatesMap>(() =>
    getSavedCustomTemplates(user?.profile_metadata)
  );
  const [isEditingWhatsappTemplate, setIsEditingWhatsappTemplate] = useState(false);
  const [whatsappTemplateDraft, setWhatsappTemplateDraft] = useState('');
  const [isSavingWhatsappTemplate, setIsSavingWhatsappTemplate] = useState(false);
  const whatsappTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const meta = user?.profile_metadata;
    if (!meta) return;
    const merged = getSavedCustomTemplates(meta);
    if (Object.keys(merged).length > 0) {
      setCustomWhatsappTemplates(merged);
      try {
        localStorage.setItem(WHATSAPP_CUSTOM_TEMPLATES_KEY, JSON.stringify(merged));
      } catch { }
    }
    if (meta.whatsapp_report_preset && !localStorage.getItem('nec_whatsapp_report_preset')) {
      setSavedWhatsAppShareFormat(meta.whatsapp_report_preset);
      setWhatsappReportPreset(meta.whatsapp_report_preset);
    }
  }, [user?.profile_metadata]);

  const activePreset = useMemo(
    () => WHATSAPP_REPORT_PRESETS.find((p) => p.id === whatsappReportPreset) || WHATSAPP_REPORT_PRESETS[0],
    [whatsappReportPreset]
  );

  const savedCustomForActive = customWhatsappTemplates[activePreset.id];
  const isCustomized = Boolean(savedCustomForActive && savedCustomForActive.trim());

  const previewText = useMemo(
    () =>
      buildPresetSamplePreview(
        activePreset,
        user,
        isEditingWhatsappTemplate ? whatsappTemplateDraft : savedCustomForActive
      ),
    [activePreset, user, isEditingWhatsappTemplate, whatsappTemplateDraft, savedCustomForActive]
  );

  const handleInsertToken = (token: string) => {
    const el = whatsappTextareaRef.current;
    if (!el) {
      setWhatsappTemplateDraft((prev) => prev + token);
      return;
    }
    const start = el.selectionStart ?? whatsappTemplateDraft.length;
    const end = el.selectionEnd ?? whatsappTemplateDraft.length;
    const updated = whatsappTemplateDraft.slice(0, start) + token + whatsappTemplateDraft.slice(end);
    setWhatsappTemplateDraft(updated);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const handleSaveTemplate = async () => {
    setIsSavingWhatsappTemplate(true);
    const nextMap = saveCustomTemplateForFormat(activePreset.id, whatsappTemplateDraft);
    setCustomWhatsappTemplates(nextMap);
    try {
      await api.put('/auth/profile', {
        profile_metadata: {
          whatsapp_report_preset: activePreset.id,
          whatsapp_custom_templates: nextMap,
        },
      });
    } catch {
      // Local persistence still applies immediately
    } finally {
      setIsSavingWhatsappTemplate(false);
      setIsEditingWhatsappTemplate(false);
      triggerHaptic('selection');
      notify.success(
        'Custom Format Saved',
        `${activePreset.title} saved. All future shared reports in this mode will use your edited format.`,
        { category: 'SHARE', duration: 2800 }
      );
    }
  };

  const handleResetTemplate = async () => {
    const nextMap = resetCustomTemplateForFormat(activePreset.id);
    setCustomWhatsappTemplates(nextMap);
    setWhatsappTemplateDraft(activePreset.defaultTemplate);
    setIsEditingWhatsappTemplate(false);
    try {
      await api.put('/auth/profile', {
        profile_metadata: { whatsapp_custom_templates: nextMap },
      });
    } catch { }
    triggerHaptic('selection');
    notify.info('Default Format Restored', `${activePreset.title} reset to built-in template.`, {
      category: 'SHARE',
      duration: 2200,
    });
  };

  return (
    <div className="bg-white dark:bg-navy-900 rounded-2xl p-4 sm:p-6 border border-slate-200/90 dark:border-navy-800 shadow-xs space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap border-b border-slate-100 dark:border-navy-800/80 pb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-200/60 dark:border-emerald-800/60 shadow-2xs">
            <Share2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              WhatsApp Report Format (5 Types)
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Select the default report message style used across all reports
            </p>
          </div>
        </div>
        <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
          {activePreset.shortLabel}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {WHATSAPP_REPORT_PRESETS.map((preset) => {
          const isSelected = whatsappReportPreset === preset.id;
          const hasCustom = Boolean(customWhatsappTemplates[preset.id]?.trim());
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                setWhatsappReportPreset(preset.id);
                setSavedWhatsAppShareFormat(preset.id);
                if (isEditingWhatsappTemplate) {
                  setWhatsappTemplateDraft(customWhatsappTemplates[preset.id] || preset.defaultTemplate);
                }
                triggerHaptic('selection');
                try {
                  api.put('/auth/profile', {
                    profile_metadata: { whatsapp_report_preset: preset.id },
                  }).catch(() => { });
                } catch { }
                notify.success(
                  'Report Format Updated',
                  `${preset.title} is now active for all shared reports.`,
                  { category: 'SHARE', duration: 2200 }
                );
              }}
              className={`p-3 rounded-xl border-2 text-left transition-colors cursor-pointer active:scale-98 flex flex-col justify-between gap-1.5 ${
                isSelected
                  ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/40 ring-2 ring-emerald-500/20 shadow-xs'
                  : 'border-slate-200 dark:border-navy-800 bg-slate-50/50 dark:bg-navy-950/50 hover:border-emerald-300 dark:hover:border-emerald-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="text-xs font-black text-slate-900 dark:text-white leading-snug">
                  {preset.title}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {hasCustom && (
                    <span className="text-[8.5px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 border border-amber-300/70 dark:border-amber-700">
                      EDITED
                    </span>
                  )}
                  {isSelected ? (
                    <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 stroke-[3]" />
                  ) : (
                    <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-navy-800 text-slate-600 dark:text-slate-400 shrink-0">
                      {preset.badge}
                    </span>
                  )}
                </div>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                {preset.description}
              </p>
            </button>
          );
        })}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-navy-800 bg-slate-50 dark:bg-navy-950 p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-200/80 dark:border-navy-800/80 pb-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
              {isEditingWhatsappTemplate ? `Editing: ${activePreset.title}` : 'Selected Format Preview'}
            </span>
            {isCustomized && (
              <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 border border-amber-300/70">
                CUSTOM SAVED
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {!isEditingWhatsappTemplate ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setWhatsappTemplateDraft(savedCustomForActive || activePreset.defaultTemplate);
                    setIsEditingWhatsappTemplate(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer active:scale-95 transition-transform shadow-2xs"
                >
                  <Edit3 className="w-3 h-3" />
                  <span>Edit Format</span>
                </button>
                {isCustomized && (
                  <button
                    type="button"
                    onClick={handleResetTemplate}
                    className="px-2 py-1 rounded-lg bg-white dark:bg-navy-900 border border-rose-200 dark:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[10px] font-bold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1 cursor-pointer active:scale-95"
                  >
                    <RotateCw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await copyToClipboard(previewText);
                    triggerHaptic('selection');
                    notify.success('Sample Copied', `${activePreset.title} sample copied to clipboard.`, {
                      category: 'SHARE',
                      duration: 1800,
                    });
                  }}
                  className="px-2 py-1 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 hover:border-emerald-400 text-[10px] font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer active:scale-95"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy Sample</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isSavingWhatsappTemplate}
                  onClick={handleSaveTemplate}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer active:scale-95 shadow-2xs"
                >
                  {isSavingWhatsappTemplate ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                  <span>Save Format</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetTemplate}
                  className="px-2 py-1 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 hover:border-amber-400 text-[10px] font-bold text-amber-700 dark:text-amber-300 inline-flex items-center gap-1 cursor-pointer active:scale-95"
                >
                  <RotateCw className="w-3 h-3" />
                  <span>Reset Default</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditingWhatsappTemplate(false)}
                  className="px-2 py-1 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 text-[10px] font-bold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer active:scale-95"
                >
                  <X className="w-3 h-3" />
                  <span>Cancel</span>
                </button>
              </>
            )}
          </div>
        </div>

        {isEditingWhatsappTemplate && (
          <div className="space-y-2.5">
            <div className="space-y-1">
              <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block">
                Tap any field below to insert at cursor:
              </span>
              <div className="flex flex-wrap gap-1">
                {TEMPLATE_VARIABLES.map((v) => (
                  <button
                    key={v.token}
                    type="button"
                    onClick={() => handleInsertToken(v.token)}
                    className="px-2 py-0.5 rounded-md bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 hover:border-brand-400 text-[10px] font-mono font-bold text-brand-700 dark:text-brand-300 cursor-pointer active:scale-95"
                    title={`Insert ${v.token}`}
                  >
                    + {v.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              ref={whatsappTextareaRef}
              rows={12}
              value={whatsappTemplateDraft}
              onChange={(e) => setWhatsappTemplateDraft(e.target.value)}
              className="w-full p-3 rounded-xl border-2 border-brand-300 dark:border-brand-700 bg-white dark:bg-navy-900 text-[11.5px] font-mono text-slate-900 dark:text-white outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 leading-relaxed"
              placeholder="Customize your WhatsApp report format using {placeholders}..."
            />
            <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Live Rendered Preview
            </div>
          </div>
        )}

        <pre className="text-[11px] font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed max-h-72 overflow-y-auto pr-1">
          {previewText}
        </pre>
      </div>
    </div>
  );
});

const LiveContestAutomationCard: React.FC = React.memo(() => {
  const { notify } = useNotification();
  const [liveSyncInterval, setLiveSyncInterval] = useState<number>(() =>
    (typeof window !== 'undefined' && Number(localStorage.getItem('nec_live_sync_interval'))) || 30
  );
  const [autoVerifyContest, setAutoVerifyContest] = useState<boolean>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('nec_auto_verify_contest') !== 'false' : true
  );
  const [autoSundayReports, setAutoSundayReports] = useState<boolean>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('nec_auto_sunday_reports') !== 'false' : true
  );

  return (
    <div className="bg-white dark:bg-navy-900 rounded-2xl p-4 sm:p-6 border border-slate-200/90 dark:border-navy-800 shadow-xs space-y-4">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-navy-800/80 pb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-200/60 dark:border-emerald-800/60 shadow-2xs">
            <Activity className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Live Contest Updates
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Settings for Sunday live contest tracking and report automation
            </p>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
          Active
        </span>
      </div>

      <div>
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-2">
          Live Sync Frequency
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {[
            { sec: 15, label: 'Fast (15s)', desc: 'Best during active contest' },
            { sec: 30, label: 'Balanced (30s)', desc: 'Recommended default' },
            { sec: 60, label: 'Power Saver (60s)', desc: 'Low data usage' },
          ].map((cad) => (
            <button
              key={cad.sec}
              type="button"
              onClick={() => {
                setLiveSyncInterval(cad.sec);
                try { localStorage.setItem('nec_live_sync_interval', String(cad.sec)); } catch { }
                triggerHaptic('selection');
              }}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer active:scale-95 ${
                liveSyncInterval === cad.sec
                  ? 'border-brand-500 bg-brand-50/40 dark:bg-brand-950/40 ring-2 ring-brand-500/20'
                  : 'border-slate-200 dark:border-navy-800 bg-slate-50/50 dark:bg-navy-950/50 hover:border-slate-300'
              }`}
            >
              <div className="text-xs font-bold text-slate-900 dark:text-white">{cad.label}</div>
              <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">{cad.desc}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="pt-2 space-y-2.5 border-t border-slate-100 dark:border-navy-800/80">
        <div className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50/80 dark:bg-navy-950/60 border border-slate-200/80 dark:border-navy-800">
          <div className="min-w-0 pr-3">
            <div className="text-xs font-bold text-slate-900 dark:text-white">Auto-verify contest solvers</div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300">
              Verifies finish timestamps directly against LeetCode contest rankings
            </div>
          </div>
          <div
            role="switch"
            aria-checked={autoVerifyContest}
            onClick={() => {
              const next = !autoVerifyContest;
              setAutoVerifyContest(next);
              try {
                localStorage.setItem('nec_auto_verify_contest', String(next));
                if (next) {
                  notify.success('Auto-Verification Enabled', 'Contest solver timings will be verified against LeetCode.');
                } else {
                  notify.info('Auto-Verification Paused', 'Manual verification mode enabled.');
                }
              } catch { }
              triggerHaptic('selection');
            }}
            className={`w-12 h-7 rounded-full p-1 transition-colors duration-200 ease-in-out shrink-0 cursor-pointer ${
              autoVerifyContest ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-navy-700'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform duration-200 ease-in-out ${
                autoVerifyContest ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </div>
        </div>

        <div className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50/80 dark:bg-navy-950/60 border border-slate-200/80 dark:border-navy-800">
          <div className="min-w-0 pr-3">
            <div className="text-xs font-bold text-slate-900 dark:text-white">Auto-generate Sunday 10:00 AM reports</div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300">
              Prepares all department Excel and PDF performance reports right after contest closing
            </div>
          </div>
          <div
            role="switch"
            aria-checked={autoSundayReports}
            onClick={() => {
              const next = !autoSundayReports;
              setAutoSundayReports(next);
              try {
                localStorage.setItem('nec_auto_sunday_reports', String(next));
                if (next) {
                  notify.success('Sunday Reports Enabled', 'All department reports will be prepared every Sunday morning.');
                } else {
                  notify.info('Sunday Reports Disabled', 'Automatic report generation disabled.');
                }
              } catch { }
              triggerHaptic('selection');
            }}
            className={`w-12 h-7 rounded-full p-1 transition-colors duration-200 ease-in-out shrink-0 cursor-pointer ${
              autoSundayReports ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-navy-700'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform duration-200 ease-in-out ${
                autoSundayReports ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </div>
        </div>
      </div>
    </div>
  );
});

const DisplayPrivacyCard: React.FC = React.memo(() => {
  const { notify } = useNotification();
  const [presentationShield, setPresentationShield] = useState<boolean>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('nec_presentation_shield') === 'true' : false
  );
  const [hapticEnabled, setHapticEnabled] = useState<boolean>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('nec_haptics_enabled') !== 'false' : true
  );

  return (
    <div className="bg-white dark:bg-navy-900 rounded-2xl p-4 sm:p-6 border border-slate-200/90 dark:border-navy-800 shadow-xs space-y-4">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-navy-800/80 pb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-sky-50 text-sky-600 dark:bg-sky-950/70 dark:text-sky-400 flex items-center justify-center shrink-0 border border-sky-200/60 dark:border-sky-800/60 shadow-2xs">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Display &amp; Privacy
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Classroom smartboard safeguards and mobile haptic feedback
            </p>
          </div>
        </div>
        {presentationShield && (
          <span className="px-2.5 py-1 rounded-full text-[10px] font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
            Shield Active
          </span>
        )}
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50/80 dark:bg-navy-950/60 border border-slate-200/80 dark:border-navy-800">
          <div className="min-w-0 pr-3">
            <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <EyeOff className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
              Auditorium &amp; Projector Mode
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300">
              Hides student phone numbers and emails when presenting on projectors or shared screens
            </div>
          </div>
          <div
            role="switch"
            aria-checked={presentationShield}
            onClick={() => {
              const next = !presentationShield;
              setPresentationShield(next);
              try {
                localStorage.setItem('nec_presentation_shield', String(next));
                if (typeof document !== 'undefined') {
                  if (next) {
                    document.body.classList.add('presentation-shield-active');
                    document.documentElement.setAttribute('data-presentation-shield', 'true');
                    notify.success('Projector Shield Active', 'Student contact details are blurred for screen sharing.');
                  } else {
                    document.body.classList.remove('presentation-shield-active');
                    document.documentElement.removeAttribute('data-presentation-shield');
                    notify.info('Projector Shield Disabled', 'Contact details are visible again.');
                  }
                }
              } catch { }
              triggerHaptic('selection');
            }}
            className={`w-12 h-7 rounded-full p-1 transition-colors duration-200 ease-in-out shrink-0 cursor-pointer ${
              presentationShield ? 'bg-brand-600' : 'bg-slate-300 dark:bg-navy-700'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform duration-200 ease-in-out ${
                presentationShield ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </div>
        </div>

        <div
          onClick={() => {
            const next = !hapticEnabled;
            setHapticEnabled(next);
            try { localStorage.setItem('nec_haptics_enabled', String(next)); } catch { }
            triggerHaptic('selection');
          }}
          className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50/80 dark:bg-navy-950/60 border border-slate-200/80 dark:border-navy-800 hover:bg-slate-100/60 dark:hover:bg-navy-900/60 transition-colors cursor-pointer select-none"
        >
          <div className="min-w-0 pr-3">
            <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-indigo-500" />
              Touch Haptics (Mobile &amp; Tablet)
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300">
              Provides subtle vibration feedback when tapping buttons and toggles
            </div>
          </div>
          <div
            role="switch"
            aria-checked={hapticEnabled}
            className={`w-12 h-7 rounded-full p-1 transition-colors duration-200 ease-in-out shrink-0 ${
              hapticEnabled ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-navy-700'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform duration-200 ease-in-out ${
                hapticEnabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </div>
        </div>
      </div>
    </div>
  );
});

interface PlannerTask {
  id: string;
  text: string;
  completed: boolean;
  priority: 'urgent' | 'high' | 'normal';
  badge?: string;
}

const DEFAULT_PLANNER_TASKS: PlannerTask[] = [
  { id: 't1', text: 'Sync Weekly Contest authentic rankings & live finish timings', completed: true, priority: 'urgent', badge: 'WC LIVE' },
  { id: 't2', text: 'Verify 686 enrolled student profiles across all departments', completed: true, priority: 'high', badge: 'ROSTER' },
  { id: 't3', text: 'Compile & Export 17 Executive Departmental Reports', completed: false, priority: 'urgent', badge: 'REPORTS' },
  { id: 't4', text: 'Audit inactive student profiles with 5+ days dormancy', completed: false, priority: 'high', badge: 'AUDIT' },
  { id: 't5', text: 'Stage Weekly Directives for Department HODs & Staff Mentors', completed: false, priority: 'normal', badge: 'HOD HUB' },
];

const DEFAULT_NOTES =
  '• Review Weekly Contest solving roster\n• Prepare Data Structures lab problem set\n• Follow up on pending mentees submissions';

const ChecklistNotesCard: React.FC = React.memo(() => {
  const { notify } = useNotification();
  const [plannerTasks, setPlannerTasks] = useState<PlannerTask[]>(() => {
    try {
      const stored = localStorage.getItem('nec_institutional_planner_tasks');
      if (stored) return JSON.parse(stored);
    } catch { }
    return DEFAULT_PLANNER_TASKS;
  });
  const [newPlannerInput, setNewPlannerInput] = useState('');
  const [checklistNotesTab, setChecklistNotesTab] = useState<'checklist' | 'notes'>('checklist');
  const [taskFilter, setTaskFilter] = useState<'all' | 'pending' | 'done'>('all');
  const [newTaskPriority, setNewTaskPriority] = useState<'urgent' | 'high' | 'normal'>('high');
  const [showTaskTemplates, setShowTaskTemplates] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskText, setEditingTaskText] = useState('');

  const [facultyNotes, setFacultyNotes] = useState<string>(
    () => localStorage.getItem('nec_faculty_notes') ?? DEFAULT_NOTES
  );
  const [notesSaveStatus, setNotesSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [notesCopied, setNotesCopied] = useState(false);
  const [showClearNotesConfirm, setShowClearNotesConfirm] = useState(false);
  const notesSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestNotesRef = useRef(facultyNotes);
  latestNotesRef.current = facultyNotes;

  useEffect(() => {
    return () => {
      if (notesSaveTimerRef.current) {
        clearTimeout(notesSaveTimerRef.current);
        try {
          localStorage.setItem('nec_faculty_notes', latestNotesRef.current);
        } catch { }
      }
    };
  }, []);

  const handleToggleTask = (taskId: string) => {
    setPlannerTasks((prev) => {
      const updated = prev.map((t) => (t.id === taskId ? { ...t, completed: !t.completed } : t));
      try { localStorage.setItem('nec_institutional_planner_tasks', JSON.stringify(updated)); } catch { }
      return updated;
    });
    playChimeSound();
    triggerHaptic('selection');
  };

  const handleAddTask = (textToAdd?: string, priorityOverride?: 'urgent' | 'high' | 'normal', badgeOverride?: string) => {
    const text = (textToAdd || newPlannerInput).trim();
    if (!text) return;
    const priority = priorityOverride ?? newTaskPriority;
    const newTask: PlannerTask = {
      id: 'task_' + Date.now(),
      text,
      completed: false,
      priority,
      badge: badgeOverride,
    };
    setPlannerTasks((prev) => {
      const updated = [newTask, ...prev];
      try { localStorage.setItem('nec_institutional_planner_tasks', JSON.stringify(updated)); } catch { }
      return updated;
    });
    if (!textToAdd) setNewPlannerInput('');
    if (taskFilter === 'done') setTaskFilter('all');
    playChimeSound();
    triggerHaptic('success');
  };

  const handleDeleteTask = (taskId: string) => {
    setPlannerTasks((prev) => {
      const updated = prev.filter((t) => t.id !== taskId);
      try { localStorage.setItem('nec_institutional_planner_tasks', JSON.stringify(updated)); } catch { }
      return updated;
    });
    if (editingTaskId === taskId) {
      setEditingTaskId(null);
      setEditingTaskText('');
    }
    triggerHaptic('warning');
  };

  const handleSaveEditTask = () => {
    if (!editingTaskId) return;
    const trimmed = editingTaskText.trim();
    if (!trimmed) {
      handleDeleteTask(editingTaskId);
      return;
    }
    setPlannerTasks((prev) => {
      const updated = prev.map((t) => (t.id === editingTaskId ? { ...t, text: trimmed } : t));
      try { localStorage.setItem('nec_institutional_planner_tasks', JSON.stringify(updated)); } catch { }
      return updated;
    });
    setEditingTaskId(null);
    setEditingTaskText('');
    triggerHaptic('selection');
  };

  const handleClearCompletedTasks = () => {
    setPlannerTasks((prev) => {
      const updated = prev.filter((t) => !t.completed);
      try { localStorage.setItem('nec_institutional_planner_tasks', JSON.stringify(updated)); } catch { }
      return updated;
    });
    triggerHaptic('warning');
    notify.success('Cleared completed tasks.', '', { category: 'ADMIN' });
  };

  const handleRestoreDefaultTasks = () => {
    setPlannerTasks(DEFAULT_PLANNER_TASKS);
    try { localStorage.setItem('nec_institutional_planner_tasks', JSON.stringify(DEFAULT_PLANNER_TASKS)); } catch { }
    triggerHaptic('selection');
  };

  const handleFacultyNotesChange = (val: string, immediate?: boolean) => {
    setFacultyNotes(val);
    setNotesSaveStatus('saving');
    if (notesSaveTimerRef.current) clearTimeout(notesSaveTimerRef.current);
    if (immediate) {
      try { localStorage.setItem('nec_faculty_notes', val); } catch { }
      setNotesSaveStatus('saved');
      return;
    }
    notesSaveTimerRef.current = setTimeout(() => {
      try { localStorage.setItem('nec_faculty_notes', val); } catch { }
      setNotesSaveStatus('saved');
      notesSaveTimerRef.current = null;
    }, 250);
  };

  const handleCopyNotes = async () => {
    if (!facultyNotes.trim()) {
      notify.info('Quick notes are empty.', '', { category: 'ADMIN' });
      return;
    }
    const ok = await copyToClipboard(facultyNotes);
    if (ok) {
      setNotesCopied(true);
      notify.success('Notes copied to clipboard.', '', { category: 'ADMIN', duration: 2000 });
      setTimeout(() => setNotesCopied(false), 2000);
    } else {
      notify.error('Copy Failed', 'Unable to copy notes to clipboard.', { category: 'ADMIN' });
    }
  };

  const handleConfirmClearNotes = () => {
    handleFacultyNotesChange('', true);
    setShowClearNotesConfirm(false);
    notify.success('Scratchpad cleared.', '', { category: 'ADMIN' });
  };

  const handleInsertNoteTemplate = (template: string) => {
    const updated = facultyNotes.trim() ? `${facultyNotes}\n${template}` : template;
    handleFacultyNotesChange(updated, true);
    notify.success('Added note item to scratchpad.', '', { category: 'ADMIN' });
  };

  const { completedCount, pendingCount, totalCount, pct, filteredTasks } = useMemo(() => {
    const completed = plannerTasks.filter((t) => t.completed).length;
    const total = plannerTasks.length;
    const pending = total - completed;
    const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
    const filtered = plannerTasks.filter((t) => {
      if (taskFilter === 'pending') return !t.completed;
      if (taskFilter === 'done') return t.completed;
      return true;
    });
    return { completedCount: completed, pendingCount: pending, totalCount: total, pct: percent, filteredTasks: filtered };
  }, [plannerTasks, taskFilter]);

  const noteLines = useMemo(
    () => (facultyNotes.trim() ? facultyNotes.trim().split(/\r?\n/).length : 0),
    [facultyNotes]
  );
  const noteChars = facultyNotes.length;

  return (
    <>
      <div className="bg-white dark:bg-navy-900 rounded-2xl p-4 sm:p-6 border border-slate-200/90 dark:border-navy-800 shadow-xs space-y-4">
        <div className="flex items-start sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-navy-800/80 pb-3.5 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-violet-50 text-violet-600 dark:bg-violet-950/70 dark:text-violet-400 flex items-center justify-center shrink-0 border border-violet-200/60 dark:border-violet-800/60 shadow-2xs">
              <CheckSquare className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white font-display">
                Checklist &amp; Notes
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Organize your weekly action items and personal reminders
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 bg-slate-50 dark:bg-navy-950/70 px-3 py-1.5 rounded-full border border-slate-200/80 dark:border-navy-800">
            <div className="w-16 sm:w-20 bg-slate-200/80 dark:bg-navy-800 rounded-full h-1.5 overflow-hidden">
              <div
                className="bg-gradient-to-r from-brand-500 to-emerald-500 h-full rounded-full transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap tabular-nums">
              {completedCount}/{totalCount} Done
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 p-1 rounded-2xl bg-slate-100 dark:bg-navy-950 border border-slate-200/80 dark:border-navy-800 gap-1">
          <button
            type="button"
            onClick={() => {
              setChecklistNotesTab('checklist');
              triggerHaptic('selection');
            }}
            className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              checklistNotesTab === 'checklist'
                ? 'bg-white dark:bg-navy-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <CheckSquare className={`w-3.5 h-3.5 ${checklistNotesTab === 'checklist' ? 'text-brand-600 dark:text-brand-400' : ''}`} />
            <span>Checklist</span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                pendingCount > 0
                  ? 'bg-brand-500/12 text-brand-700 dark:text-brand-300'
                  : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {pendingCount > 0 ? `${pendingCount} left` : 'All done'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setChecklistNotesTab('notes');
              triggerHaptic('selection');
            }}
            className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              checklistNotesTab === 'notes'
                ? 'bg-white dark:bg-navy-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FileText className={`w-3.5 h-3.5 ${checklistNotesTab === 'notes' ? 'text-violet-600 dark:text-violet-400' : ''}`} />
            <span>Quick Notes</span>
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 tabular-nums">
              <span className={`w-1.5 h-1.5 rounded-full ${notesSaveStatus === 'saving' ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'}`} />
              {notesSaveStatus === 'saving' ? 'Saving' : `${noteLines || 0}L`}
            </span>
          </button>
        </div>

        {checklistNotesTab === 'checklist' && (
          <div className="space-y-3.5">
            <div className="p-2 rounded-2xl border border-slate-200 dark:border-navy-700 bg-slate-50/80 dark:bg-navy-950/70 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/15 transition-colors space-y-2 sm:space-y-0 sm:flex sm:items-center sm:gap-2">
              <input
                type="text"
                value={newPlannerInput}
                onChange={(e) => setNewPlannerInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddTask();
                  }
                }}
                placeholder="Add a task and press Enter..."
                className="w-full sm:flex-1 px-2.5 py-1.5 bg-transparent text-xs sm:text-[13px] font-semibold text-slate-900 dark:text-white outline-none placeholder:text-slate-500"
              />

              <div className="flex items-center justify-between sm:justify-end gap-2 pt-1.5 sm:pt-0 border-t sm:border-t-0 border-slate-200/70 dark:border-navy-800">
                <div className="flex items-center gap-1 bg-white dark:bg-navy-900 px-2 py-1 rounded-xl border border-slate-200/80 dark:border-navy-800" title="Task priority">
                  {[
                    { id: 'urgent' as const, label: 'Urgent', dot: 'bg-rose-500' },
                    { id: 'high' as const, label: 'Priority', dot: 'bg-amber-500' },
                    { id: 'normal' as const, label: 'Normal', dot: 'bg-brand-500' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setNewTaskPriority(p.id)}
                      className={`px-1.5 py-0.5 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                        newTaskPriority === p.id
                          ? 'bg-slate-100 dark:bg-navy-800 text-slate-900 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${p.dot}`} />
                      <span className="hidden xs:inline">{p.label}</span>
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => handleAddTask()}
                  disabled={!newPlannerInput.trim()}
                  className="px-3.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-45 disabled:pointer-events-none text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer active:scale-95 shadow-xs shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Add</span>
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="inline-flex items-center gap-1 bg-slate-100/80 dark:bg-navy-950/70 p-1 rounded-xl border border-slate-200/70 dark:border-navy-800">
                {([
                  { id: 'all', label: `All (${totalCount})` },
                  { id: 'pending', label: `To Do (${pendingCount})` },
                  { id: 'done', label: `Done (${completedCount})` },
                ] as const).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setTaskFilter(f.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                      taskFilter === f.id
                        ? 'bg-white dark:bg-navy-800 text-slate-900 dark:text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowTaskTemplates((prev) => !prev)}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border inline-flex items-center gap-1 cursor-pointer active:scale-95 ${
                    showTaskTemplates
                      ? 'bg-brand-50 dark:bg-brand-950/50 text-brand-700 dark:text-brand-300 border-brand-300 dark:border-brand-700'
                      : 'bg-slate-50 dark:bg-navy-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-800 hover:border-slate-300'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Templates</span>
                </button>
                {completedCount > 0 && (
                  <button
                    type="button"
                    onClick={handleClearCompletedTasks}
                    className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-rose-50/70 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 border border-rose-200/70 dark:border-rose-900/50 hover:bg-rose-100/70 dark:hover:bg-rose-950/50 cursor-pointer active:scale-95"
                  >
                    Clear Done
                  </button>
                )}
              </div>
            </div>

            {showTaskTemplates && (
              <div className="p-3 rounded-2xl bg-slate-50/90 dark:bg-navy-950/60 border border-slate-200/80 dark:border-navy-800 space-y-2">
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  Tap to add a quick preset task:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: '+ Contest Solvers Roster Sync', text: 'Sync Weekly Contest solvers roster & verify timings', priority: 'urgent' as const },
                    { label: '+ Export Department Reports', text: 'Export weekly department PDF & Word performance reports', priority: 'high' as const },
                    { label: '+ Follow Up Inactive Students', text: 'Follow up with students who have not solved this week', priority: 'normal' as const },
                  ].map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => {
                        handleAddTask(tpl.text, tpl.priority);
                        setShowTaskTemplates(false);
                      }}
                      className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-navy-700 hover:border-brand-400 hover:text-brand-700 dark:hover:text-brand-300 cursor-pointer active:scale-95 shadow-2xs"
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              {filteredTasks.length > 0 ? (
                filteredTasks.map((task) => {
                  const isEditing = editingTaskId === task.id;
                  const priorityMeta =
                    task.priority === 'urgent'
                      ? { dot: 'bg-rose-500', pill: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300', label: 'Urgent' }
                      : task.priority === 'high'
                        ? { dot: 'bg-amber-500', pill: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300', label: 'Priority' }
                        : { dot: 'bg-brand-500', pill: '', label: '' };

                  return (
                    <div
                      key={task.id}
                      className={`group p-3 rounded-xl border flex items-start sm:items-center justify-between gap-3 transition-colors ${
                        task.completed
                          ? 'bg-slate-50/90 dark:bg-navy-950/45 border-slate-200/70 dark:border-navy-800/60'
                          : 'bg-white dark:bg-navy-950 border-slate-200 dark:border-navy-800 shadow-2xs hover:border-brand-400/60 dark:hover:border-brand-600/60'
                      }`}
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <input
                            type="text"
                            value={editingTaskText}
                            onChange={(e) => setEditingTaskText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveEditTask();
                              }
                              if (e.key === 'Escape') {
                                setEditingTaskId(null);
                                setEditingTaskText('');
                              }
                            }}
                            autoFocus
                            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-brand-400 dark:border-brand-600 bg-white dark:bg-navy-900 text-xs font-semibold text-slate-900 dark:text-white outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleSaveEditTask}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTaskId(null);
                              setEditingTaskText('');
                            }}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer shrink-0"
                            title="Cancel"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => handleToggleTask(task.id)}
                            className="flex items-start sm:items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <span
                              className={`w-5 h-5 rounded-lg flex items-center justify-center shrink-0 transition-colors border mt-0.5 sm:mt-0 ${
                                task.completed
                                  ? 'bg-emerald-500 border-emerald-500 text-white shadow-2xs'
                                  : 'border-slate-300 dark:border-navy-700 bg-white dark:bg-navy-900 group-hover:border-brand-500'
                              }`}
                            >
                              {task.completed && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                            </span>
                            <span
                              className={`text-xs sm:text-[13px] font-semibold leading-snug break-words whitespace-normal ${
                                task.completed ? 'line-through text-slate-500 dark:text-slate-400' : 'text-slate-800 dark:text-slate-100'
                              }`}
                            >
                              {task.text}
                            </span>
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {!task.completed && priorityMeta.label && (
                              <span className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${priorityMeta.pill}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${priorityMeta.dot}`} />
                                {priorityMeta.label}
                              </span>
                            )}
                            {!task.completed && !priorityMeta.label && (
                              <span className={`w-2 h-2 rounded-full ${priorityMeta.dot} mr-1 hidden sm:inline-block`} />
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTaskId(task.id);
                                setEditingTaskText(task.text);
                              }}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-950/40 transition-colors cursor-pointer"
                              title="Edit task"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteTask(task.id)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                              title="Delete task"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="py-7 px-4 text-center rounded-2xl border border-dashed border-slate-200 dark:border-navy-800 bg-slate-50/50 dark:bg-navy-950/30 space-y-2">
                  <CheckCircle className="w-6 h-6 mx-auto text-emerald-500" />
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {taskFilter === 'pending'
                      ? 'All tasks completed! Great job.'
                      : taskFilter === 'done'
                        ? 'No completed tasks yet.'
                        : 'Your checklist is empty. Add a task above!'}
                  </p>
                  {totalCount === 0 && (
                    <button
                      type="button"
                      onClick={handleRestoreDefaultTasks}
                      className="px-3 py-1.5 rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:border-brand-400 cursor-pointer"
                    >
                      Load Starter Checklist
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {checklistNotesTab === 'notes' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap px-1">
              <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-bold">
                  <span className={`w-2 h-2 rounded-full ${notesSaveStatus === 'saving' ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'}`} />
                  {notesSaveStatus === 'saving' ? 'Saving...' : 'Saved locally'}
                </span>
                <span className="text-slate-400">•</span>
                <span className="tabular-nums">{noteLines} lines · {noteChars} chars</span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    handleInsertNoteTemplate(
                      `• [${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}] `
                    )
                  }
                  className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-slate-50 dark:bg-navy-950 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-navy-800 hover:border-brand-400 flex items-center gap-1 cursor-pointer active:scale-95"
                >
                  <Plus className="w-3 h-3" />
                  <span>Date Bullet</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyNotes}
                  className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-slate-50 dark:bg-navy-950 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-navy-800 hover:border-brand-400 flex items-center gap-1 cursor-pointer active:scale-95"
                >
                  {notesCopied ? <CheckCheck className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{notesCopied ? 'Copied' : 'Copy'}</span>
                </button>
                {facultyNotes && (
                  <button
                    type="button"
                    onClick={() => setShowClearNotesConfirm(true)}
                    className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-rose-50/70 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 border border-rose-200/70 dark:border-rose-900/50 hover:bg-rose-100/70 flex items-center gap-1 cursor-pointer active:scale-95"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                )}
              </div>
            </div>

            <textarea
              rows={6}
              value={facultyNotes}
              onChange={(e) => handleFacultyNotesChange(e.target.value)}
              placeholder="Write meeting reminders, student follow-ups, or contest observations here..."
              className="w-full p-4 rounded-2xl border border-slate-200 dark:border-navy-700 bg-slate-50/80 dark:bg-navy-950/70 text-[13px] leading-relaxed font-medium text-slate-900 dark:text-slate-100 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 resize-y placeholder:text-slate-500"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mr-1">
                Quick add:
              </span>
              {[
                '• Weekly Contest review: ',
                '• Mentee follow-up: ',
                '• Lab preparation: ',
              ].map((snippet) => (
                <button
                  key={snippet}
                  type="button"
                  onClick={() => handleInsertNoteTemplate(snippet)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-navy-950 dark:hover:bg-navy-800 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-navy-800 cursor-pointer active:scale-95"
                >
                  {snippet.replace('• ', '+ ').replace(': ', '')}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {showClearNotesConfirm && (
        <GlobalModalBackdrop
          isOpen={showClearNotesConfirm}
          onClose={() => setShowClearNotesConfirm(false)}
          className="flex items-center justify-center p-4 z-[9999]"
        >
          <div className="relative w-full max-w-sm bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-2xl space-y-5 text-center animate-in fade-in zoom-in-95 duration-200">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-100 dark:bg-rose-950/80 border border-rose-300 dark:border-rose-800 flex items-center justify-center text-rose-600 dark:text-rose-400 shadow-sm">
              <Trash2 className="w-7 h-7" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                Clear Scratchpad Notes?
              </h3>
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400 leading-relaxed">
                Are you sure you want to delete all notes from your private faculty scratchpad? This action cannot be undone.
              </p>
            </div>

            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowClearNotesConfirm(false)}
                className="flex-1 py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmClearNotes}
                className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black shadow-md shadow-rose-600/20 flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Notes</span>
              </button>
            </div>
          </div>
        </GlobalModalBackdrop>
      )}
    </>
  );
});

export const AppPreferencesTab: React.FC<AppPreferencesTabProps> = React.memo(
  ({ user, lastLocalAppearanceEditRef, lastLocalTimezoneEditRef, onTimezoneSynced }) => {
    return (
      <div className="space-y-4 sm:space-y-6 animate-fade-in">
        <IdentityTimezoneHeader
          user={user}
          lastLocalTimezoneEditRef={lastLocalTimezoneEditRef}
          onTimezoneSynced={onTimezoneSynced}
        />
        <AppearanceThemeCard lastLocalAppearanceEditRef={lastLocalAppearanceEditRef} />
        <WhatsappReportFormatCard user={user} />
        <LiveContestAutomationCard />
        <DisplayPrivacyCard />
        <ChecklistNotesCard />
      </div>
    );
  }
);

export default AppPreferencesTab;
