import React, { useState, useEffect, useMemo } from 'react';
import {
  Sparkles, ChevronRight, ChevronLeft, X, Check,
  BarChart3, Bell, Smartphone, ShieldCheck, KeyRound,
  LayoutDashboard, Calendar, FileSpreadsheet, MessageSquare,
  Users, Settings, Sun, Moon, Monitor, ArrowRight, CheckCircle2,
  Compass, Volume2, Fingerprint
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { GlobalModalBackdrop } from './GlobalModalBackdrop';
import { SwipeHandle } from './SwipeHandle';
import { CollegeLogo } from './CollegeLogo';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useTheme } from '../context/ThemeContext';
import { isPageAllowedForUser } from '../utils/roleAccess';
import { triggerHaptic } from '../utils/haptics';

export const APP_RELEASE_VERSION = '4.9.0';
export const APP_RELEASE_BUILD = 128;
const WHATS_NEW_SEEN_KEY = 'nec_whats_new_seen_version';

interface WhatsNewTourModalProps {
  user?: any;
  isAuthenticated?: boolean;
  isAppLocked?: boolean;
  onNavigateTab?: (tab: string) => void;
}

interface HighlightFeature {
  id: string;
  title: string;
  where: string;
  tabId: string;
  description: string;
  icon: React.ElementType;
  accent: string;
}

const RELEASE_HIGHLIGHTS: HighlightFeature[] = [
  {
    id: 'analytics_graphs',
    title: 'Clearer Analytics & Contest Graphs',
    where: 'Student Profile -> Analytics tab',
    tabId: 'students',
    description: 'Clean integer axes, Start/Peak/Net pills, non-zero #1+ rank scale, direct bar solve labels, and Daily Gains vs unstacked Difficulty curves.',
    icon: BarChart3,
    accent: 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/15 border-indigo-200/80 dark:border-indigo-500/25',
  },
  {
    id: 'daily_digest',
    title: 'Deep 10 AM Daily Mentees Intelligence',
    where: 'Top-Right Bell Icon -> Notifications',
    tabId: 'dashboard',
    description: '24h vs 7-day solve momentum, Easy/Med/Hard breakdown, 100-solved target tracker, latest Weekly Contest standings & named follow-ups.',
    icon: Bell,
    accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200/80 dark:border-emerald-500/25',
  },
  {
    id: 'mobile_kpi_dark',
    title: 'Compact Mobile Deck & Graphite Dark Mode',
    where: 'My Dashboard & Side Menu Drawer',
    tabId: 'dashboard',
    description: 'Balanced 3x2 mobile KPI grid + full-width progress bar so student lists appear above the fold, paired with a calm graphite dark theme.',
    icon: Smartphone,
    accent: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/15 border-blue-200/80 dark:border-blue-500/25',
  },
  {
    id: 'staff_onboarding',
    title: 'Staff ID, Password Email & Account Setup',
    where: 'Admin Settings -> Staff Management',
    tabId: 'settings',
    description: 'New staff welcome emails deliver their assigned Staff ID, temporary login password, and verified /setup-account activation link.',
    icon: KeyRound,
    accent: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/15 border-amber-200/80 dark:border-amber-500/25',
  },
];

const FEATURE_DIRECTORY = [
  {
    id: 'dashboard',
    label: 'Home Dashboard',
    where: 'Menu -> My Dashboard / Bottom Home',
    desc: 'Your main workspace: live synced student metrics, priority alerts, and daily overview.',
    icon: LayoutDashboard,
  },
  {
    id: 'weekly-contest',
    label: 'Weekly Contest Tracker',
    where: 'Menu -> Weekly Contest Tracker',
    desc: 'Sunday WC 510–533+ attendance, official vs virtual standings, Q1–Q4 solve breakdown.',
    icon: Calendar,
  },
  {
    id: 'students',
    label: 'Student Leaderboard & Profiles',
    where: 'Menu -> Student Leaderboard',
    desc: 'Tap any student to open their 360° profile, DSA radar, contest history & Analytics tab.',
    icon: Users,
  },
  {
    id: 'reports',
    label: 'Reports & Instant Exports',
    where: 'Menu -> Reports & Export',
    desc: 'Download 8-sheet Excel, Executive PDF & Word contest dossiers with zero fake values.',
    icon: FileSpreadsheet,
  },
  {
    id: 'messages',
    label: 'Messages & Intelligence Hub',
    where: 'Menu -> Messages',
    desc: 'Direct staff-admin messaging, mentorship notifications, and AI query assistant.',
    icon: MessageSquare,
  },
  {
    id: 'account-settings',
    label: 'Account Settings & Preferences',
    where: 'Menu -> Account Settings',
    desc: 'Switch Dark/Light mode, timezone, biometric lock, WhatsApp format, and replay this tour.',
    icon: Settings,
  },
];

const TOUR_STEPS = [
  { num: 1, label: "What's New" },
  { num: 2, label: 'Where It Lives' },
  { num: 3, label: 'Quick Settings' },
  { num: 4, label: 'Home' },
];

export const WhatsNewTourModal: React.FC<WhatsNewTourModalProps> = ({
  user,
  isAuthenticated = false,
  isAppLocked = false,
  onNavigateTab,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState(1);
  const { themeMode, setTheme, setSystemTheme } = useTheme();
  const [biometricEnabled, setBiometricEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('biometric_app_lock') !== 'false';
    } catch {
      return true;
    }
  });
  const [soundAlertsEnabled, setSoundAlertsEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pref_toast_audio') !== 'false';
    } catch {
      return true;
    }
  });

  // Auto-show on first open / fresh install for v4.9.0 once authenticated & unlocked
  useEffect(() => {
    if (!isAuthenticated || isAppLocked) return;
    try {
      const seen = localStorage.getItem(WHATS_NEW_SEEN_KEY);
      if (seen !== APP_RELEASE_VERSION) {
        const timer = window.setTimeout(() => {
          setStep(1);
          setIsOpen(true);
        }, 420);
        return () => window.clearTimeout(timer);
      }
    } catch {
      // Ignore storage failures
    }
  }, [isAuthenticated, isAppLocked]);

  // Allow manual replay anytime via Account Settings / Command Palette
  useEffect(() => {
    const handleOpenManual = () => {
      setStep(1);
      setIsOpen(true);
    };
    window.addEventListener('open_whats_new_tour', handleOpenManual);
    return () => window.removeEventListener('open_whats_new_tour', handleOpenManual);
  }, []);

  const markSeenAndClose = (navigateHome: boolean) => {
    try {
      localStorage.setItem(WHATS_NEW_SEEN_KEY, APP_RELEASE_VERSION);
    } catch {
      // Ignore storage failures
    }
    triggerHaptic('light');
    setIsOpen(false);
    if (navigateHome && onNavigateTab) {
      onNavigateTab('dashboard');
    }
  };

  useEscapeKey(() => markSeenAndClose(false), isOpen);

  const visibleHighlights = useMemo(() => {
    return RELEASE_HIGHLIGHTS.filter((item) => isPageAllowedForUser(user, item.tabId));
  }, [user]);

  const visibleDirectory = useMemo(() => {
    return FEATURE_DIRECTORY.filter((item) => item.id === 'account-settings' || isPageAllowedForUser(user, item.id));
  }, [user]);

  const handleToggleBiometric = () => {
    const next = !biometricEnabled;
    setBiometricEnabled(next);
    try {
      localStorage.setItem('biometric_app_lock', String(next));
    } catch { }
    triggerHaptic('selection');
  };

  const handleToggleSound = () => {
    const next = !soundAlertsEnabled;
    setSoundAlertsEnabled(next);
    try {
      localStorage.setItem('pref_toast_audio', String(next));
    } catch { }
    triggerHaptic('selection');
  };

  if (!isOpen) return null;

  const displayName = user?.full_name || user?.name || user?.username || 'Member';
  const displayRole = (user?.role || 'Institutional User').replace(/_/g, ' ');
  const isNative = Capacitor.isNativePlatform();

  return (
    <GlobalModalBackdrop
      isOpen={isOpen}
      onClose={() => markSeenAndClose(false)}
      zIndex={100000}
      className="flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/65 dark:bg-black/80 overflow-hidden"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`What's New in v${APP_RELEASE_VERSION}`}
        data-modal-active="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-white dark:bg-[#16191F] rounded-t-3xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200 dark:border-white/[0.1] flex flex-col max-h-[92dvh] sm:max-h-[88vh] overflow-hidden"
      >
        <SwipeHandle
          onClose={() => markSeenAndClose(false)}
          className="sm:hidden pt-2.5 pb-1 bg-white dark:bg-[#16191F] shrink-0"
          pillClassName="bg-slate-300 dark:bg-zinc-700"
        />

        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0 bg-white dark:bg-[#16191F]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="shrink-0">
              <CollegeLogo size={36} className="w-9 h-9" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
                  Nandha LeetCode Tracker
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-blue-300 border border-brand-200 dark:border-brand-500/30">
                  v{APP_RELEASE_VERSION} &middot; Build {APP_RELEASE_BUILD}
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                Welcome, <strong className="text-slate-700 dark:text-zinc-200">{displayName}</strong> ({displayRole})
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => markSeenAndClose(false)}
            className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.1] text-slate-600 dark:text-zinc-300 flex items-center justify-center transition-colors cursor-pointer shrink-0 border border-slate-200 dark:border-white/[0.08]"
            aria-label="Close release tour"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 4-Step Progress Bar */}
        <div className="px-4 sm:px-6 py-2.5 bg-slate-50 dark:bg-[#12151A] border-b border-slate-200 dark:border-white/[0.07] shrink-0">
          <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
            {TOUR_STEPS.map((s) => {
              const isCurrent = step === s.num;
              const isDone = step > s.num;
              return (
                <button
                  key={s.num}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setStep(s.num);
                  }}
                  className={`flex items-center justify-center sm:justify-start gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer border ${
                    isCurrent
                      ? 'bg-white dark:bg-[#1C2028] text-brand-700 dark:text-white border-brand-300 dark:border-white/[0.15] shadow-2xs'
                      : isDone
                        ? 'bg-emerald-50/80 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25'
                        : 'bg-transparent text-slate-500 dark:text-zinc-400 border-transparent hover:bg-white/60 dark:hover:bg-white/[0.04]'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 ${
                      isCurrent
                        ? 'bg-brand-600 text-white'
                        : isDone
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-zinc-700 text-slate-700 dark:text-zinc-300'
                    }`}
                  >
                    {isDone ? <Check className="w-2.5 h-2.5 stroke-[3]" /> : s.num}
                  </span>
                  <span className="truncate hidden sm:inline">{s.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4 bg-white dark:bg-[#16191F]">
          {/* STEP 1: WHAT'S NEW */}
          {step === 1 && (
            <div className="space-y-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-brand-600 dark:text-blue-400">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>New Features Added in v{APP_RELEASE_VERSION}</span>
                  </div>
                  <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                    Here is what was upgraded &amp; where to find it
                  </h3>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {visibleHighlights.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.id}
                      className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/90 dark:border-white/[0.08] space-y-2 flex flex-col justify-between"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${item.accent}`}>
                            <Icon className="w-4 h-4" />
                          </div>
                          <h4 className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white leading-snug">
                            {item.title}
                          </h4>
                        </div>
                        <p className="text-[11.5px] text-slate-600 dark:text-zinc-300 leading-relaxed">
                          {item.description}
                        </p>
                      </div>
                      <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[10.5px]">
                        <span className="font-semibold text-brand-700 dark:text-blue-400 truncate">
                          {item.where}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 2: FEATURE MAP (WHERE EVERYTHING IS) */}
          {step === 2 && (
            <div className="space-y-3.5">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-brand-600 dark:text-blue-400">
                  <Compass className="w-3.5 h-3.5" />
                  <span>Navigation Guide</span>
                </div>
                <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                  Where every key feature lives in the app
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Tap <strong>Next</strong> to review quick settings, or tap any feature card to open it directly.
                </p>
              </div>

              <div className="space-y-2">
                {visibleDirectory.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        markSeenAndClose(false);
                        onNavigateTab?.(item.id);
                      }}
                      className="w-full p-3 rounded-xl bg-slate-50/70 dark:bg-white/[0.03] hover:bg-blue-50/70 dark:hover:bg-white/[0.06] border border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer group"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-white dark:bg-[#1E222A] border border-slate-200 dark:border-white/[0.08] flex items-center justify-center text-brand-600 dark:text-blue-400 shrink-0 mt-0.5">
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-slate-900 dark:text-white">
                              {item.label}
                            </span>
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-white/[0.08] text-slate-600 dark:text-zinc-300">
                              {item.where}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-zinc-400 mt-0.5 leading-snug">
                            {item.desc}
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-brand-600 dark:group-hover:text-blue-400 shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 3: QUICK SETTINGS BEFORE HOME */}
          {step === 3 && (
            <div className="space-y-4">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-brand-600 dark:text-blue-400">
                  <Settings className="w-3.5 h-3.5" />
                  <span>Quick Preferences</span>
                </div>
                <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">
                  Customize your workspace before opening Home
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Changes take effect immediately and can be adjusted anytime in Account Settings.
                </p>
              </div>

              {/* Theme Selector */}
              <div className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/90 dark:border-white/[0.08] space-y-2.5">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  App Theme Appearance
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'light', label: 'Light', icon: Sun, onSelect: () => setTheme('light') },
                    { id: 'dark', label: 'Dark', icon: Moon, onSelect: () => setTheme('dark') },
                    { id: 'system', label: 'System', icon: Monitor, onSelect: () => setSystemTheme() },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const active = themeMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          opt.onSelect();
                        }}
                        className={`p-2.5 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-brand-600 text-white border-brand-600 shadow-xs'
                            : 'bg-white dark:bg-[#1E222A] text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-white/[0.08] hover:border-brand-300'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Sound & Biometric Toggles */}
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleToggleSound}
                  className="w-full p-3.5 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/90 dark:border-white/[0.08] flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-white dark:bg-[#1E222A] border border-slate-200 dark:border-white/[0.08] flex items-center justify-center text-brand-600 dark:text-blue-400 shrink-0">
                      <Volume2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">Notification Chimes &amp; Live Alerts</div>
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400">Play subtle audio cues for contest updates and messages</div>
                    </div>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-[10.5px] font-bold shrink-0 ${
                    soundAlertsEnabled
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                      : 'bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300'
                  }`}>
                    {soundAlertsEnabled ? 'ON' : 'OFF'}
                  </span>
                </button>

                {isNative && (
                  <button
                    type="button"
                    onClick={handleToggleBiometric}
                    className="w-full p-3.5 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/90 dark:border-white/[0.08] flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-white dark:bg-[#1E222A] border border-slate-200 dark:border-white/[0.08] flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                        <Fingerprint className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white">Biometric / PIN App Lock</div>
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400">Protect institutional student &amp; contest data on app launch</div>
                      </div>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full text-[10.5px] font-bold shrink-0 ${
                      biometricEnabled
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                        : 'bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-zinc-300'
                    }`}>
                      {biometricEnabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* STEP 4: ALL SET -> GO TO HOME PAGE */}
          {step === 4 && (
            <div className="py-4 sm:py-6 flex flex-col items-center text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8" />
              </div>

              <div className="max-w-md space-y-1.5">
                <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                  You&apos;re ready for v{APP_RELEASE_VERSION}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
                  Everything is synced and configured. Tap <strong>Go to Home Page</strong> to start exploring your live institutional workspace.
                </p>
              </div>

              <div className="w-full max-w-md p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] grid grid-cols-3 gap-2 text-xs">
                <div>
                  <div className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400 uppercase">Version</div>
                  <div className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">v{APP_RELEASE_VERSION}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400 uppercase">Theme</div>
                  <div className="font-bold text-slate-900 dark:text-white capitalize mt-0.5">{themeMode}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400 uppercase">Build</div>
                  <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">#{APP_RELEASE_BUILD}</div>
                </div>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>Replay anytime from Account Settings -&gt; Preferences.</span>
              </p>
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="px-4 sm:px-6 py-3.5 bg-slate-50 dark:bg-[#12151A] border-t border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom,0.875rem))] sm:pb-3.5">
          {step === 1 ? (
            <button
              type="button"
              onClick={() => markSeenAndClose(true)}
              className="px-3.5 h-10 rounded-xl text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              Skip to Home
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setStep((prev) => Math.max(1, prev - 1));
              }}
              className="px-4 h-10 rounded-xl text-xs font-semibold text-slate-700 dark:text-zinc-200 bg-white dark:bg-[#1E222A] border border-slate-300 dark:border-white/[0.1] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors inline-flex items-center gap-1 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
          )}

          {step < 4 ? (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setStep((prev) => Math.min(4, prev + 1));
              }}
              className="px-5 h-10 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 transition-colors inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <span>{step === 3 ? 'Next: Finish' : 'Next'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => markSeenAndClose(true)}
              className="px-5 h-10 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 transition-colors inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <span>Go to Home Page</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </GlobalModalBackdrop>
  );
};

export default WhatsNewTourModal;
