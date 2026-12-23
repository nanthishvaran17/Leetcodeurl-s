// million-ignore
import React, { useState, useEffect, lazy, Suspense, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { ChevronDown } from 'lucide-react';
import type { StudentData } from './components/LeaderboardTable';
import api, { logActivity, clearApiCache } from './services/api';
import { PRODUCTION_BACKEND_URL } from './config/apiConfig';
import { useQueryClient } from '@tanstack/react-query';
import { clearAllStudentCaches } from './utils/rosterCache';
import { clearContestCache } from './services/contestCache';
import { useGlobalData } from './context/GlobalDataContext';
import { getCachedSummary, saveCachedSummary } from './utils/rosterCache';
import { ErrorBoundary } from './ErrorBoundary';
import { useAuth } from './context/AuthContext';
import { useKeyboardContext } from './context/KeyboardContext';
import { useGlobalKeyboardShortcuts } from './hooks/useGlobalKeyboardShortcuts';
import { useScrollLock, forceUnlockScroll } from './hooks/useScrollLock';
import { StudentProfileSkeleton } from './components/StudentProfileSkeleton';
import { isAdminOtpVerified } from './utils/adminOtpAuth';
import { triggerHaptic } from './utils/haptics';
import { warmupPriorityRoutes, prefetchRoute } from './utils/pagePrefetch';
import { AnimatedAppSplashScreen } from './components/AnimatedAppSplashScreen';
const Navbar = safeLazy(() => import('./components/Navbar').then(m => ({ default: m.Navbar })));
const Sidebar = safeLazy(() => import('./components/Sidebar').then(m => ({ default: m.Sidebar })));
const MobileBottomNav = safeLazy(() => import('./components/MobileBottomNav').then(m => ({ default: m.MobileBottomNav })));
const BackToTopButton = safeLazy(() => import('./components/BackToTopButton').then(m => ({ default: m.BackToTopButton })));
const PullToRefresh = safeLazy(() => import('./components/PullToRefresh').then(m => ({ default: m.PullToRefresh })));
const SwipeHandle = safeLazy(() => import('./components/SwipeHandle').then(m => ({ default: m.SwipeHandle })));
const OfflineIndicatorBanner = safeLazy(() => import('./components/OfflineIndicatorBanner').then(m => ({ default: m.OfflineIndicatorBanner })));
import { useEscapeKey, executeTopBackHandler } from './hooks/useEscapeKey';
import { ExitAppConfirmModal, ExitBackHintToast } from './components/ExitAppConfirmModal';
import { isPageAllowedForUser } from './utils/roleAccess';

// Safe lazy import wrapper with automatic chunk reload on Vercel deployment update
function safeLazy<T extends React.ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(() =>
    factory().catch((error) => {
      const msg = String(error?.message || error);
      if (
        msg.includes('Failed to fetch dynamically imported module') ||
        msg.includes('Importing a module script failed') ||
        error?.name === 'ChunkLoadError'
      ) {
        const reloadKey = 'app_chunk_reload_' + window.location.pathname;
        if (!sessionStorage.getItem(reloadKey)) {
          sessionStorage.setItem(reloadKey, '1');
          window.location.reload();
          return new Promise(() => { });
        }
      }
      throw error;
    })
  );
}

const InstallAppPrompt = safeLazy(() => import('./components/InstallAppPrompt').then(m => ({ default: m.InstallAppPrompt })));
const AppUpdateNotifier = safeLazy(() => import('./components/AppUpdateNotifier').then(m => ({ default: m.AppUpdateNotifier })));
const WhatsNewTourModal = safeLazy(() => import('./components/WhatsNewTourModal').then(m => ({ default: m.WhatsNewTourModal })));
const SundayReportApprovalModal = safeLazy(() => import('./components/SundayReportApprovalModal').then(m => ({ default: m.SundayReportApprovalModal })));
const StudentShareCardModal = safeLazy(() => import('./components/StudentShareCardModal').then(m => ({ default: m.StudentShareCardModal })));
const MobileFilterDrawer = safeLazy(() => import('./components/MobileFilterDrawer').then(m => ({ default: m.MobileFilterDrawer })));

const LandingPage = safeLazy(() => import('./pages/LandingPage').then(m => ({ default: m.LandingPage })));
const LoginPage = safeLazy(() => import('./pages/LoginPage').then(m => ({ default: m.LoginPage })));
const CertificateVerificationPage = safeLazy(() => import('./pages/CertificateVerificationPage').then(m => ({ default: m.CertificateVerificationPage })));
const AdminLoginPage = safeLazy(() => import('./pages/AdminLoginPage').then(m => ({ default: m.AdminLoginPage })));
const CommandPalette = safeLazy(() => import('./components/CommandPalette').then(m => ({ default: m.CommandPalette })));
const KeyboardShortcutsModal = safeLazy(() => import('./components/KeyboardShortcutsModal').then(m => ({ default: m.KeyboardShortcutsModal })));

const DashboardPage = safeLazy(() => import('./pages/DashboardPage').then(m => ({ default: m.DashboardPage })));


const preloadStudentProfilePage = () => {
  import('./pages/StudentProfilePage');
};

const StudentMasterPage = safeLazy(() => import('./pages/StudentMasterPage').then(m => ({ default: m.StudentMasterPage })));
const StudentProfilePage = safeLazy(() => import('./pages/StudentProfilePage').then(m => ({ default: m.StudentProfilePage })));
// Heavy modals — lazy, only mounted on demand
const AlertCenterModal = safeLazy(() => import('./components/AlertCenterModal').then(m => ({ default: m.AlertCenterModal })));
const ImportModal = safeLazy(() => import('./components/ImportModal').then(m => ({ default: m.ImportModal })));
const AIAssistantWidget = safeLazy(() => import('./components/AIAssistantWidget').then(m => ({ default: m.AIAssistantWidget })));
// Already-lazy-loaded heavy page modules for 60%+ smaller initial bundle size & ultra-fast initial load
const ComparePage = safeLazy(() => import('./pages/ComparePage').then(m => ({ default: m.ComparePage })));
const DataQualityPage = safeLazy(() => import('./pages/DataQualityPage').then(m => ({ default: m.DataQualityPage })));
const ReportsPage = safeLazy(() => import('./pages/ReportsPage').then(m => ({ default: m.ReportsPage })));
const DepartmentDashboard = safeLazy(() => import('./pages/DepartmentDashboard').then(m => ({ default: m.DepartmentDashboard })));
const PublicLeaderboardPage = safeLazy(() => import('./pages/PublicLeaderboardPage').then(m => ({ default: m.PublicLeaderboardPage })));
const AccountSettingsPage = safeLazy(() => import('./pages/AccountSettingsPage').then(m => ({ default: m.AccountSettingsPage })));
const SettingsPage = safeLazy(() => import('./pages/SettingsPage').then(m => ({ default: m.SettingsPage })));
const AuditLogPage = safeLazy(() => import('./pages/AuditLogPage').then(m => ({ default: m.AuditLogPage })));
const WeeklyContestPage = safeLazy(() => import('./pages/WeeklyContestPage').then(m => ({ default: m.WeeklyContestPage })));
const StudentDashboardView = safeLazy(() => import('./pages/StudentDashboardView').then(m => ({ default: m.StudentDashboardView })));
const StaffDashboardView = safeLazy(() => import('./pages/StaffDashboardView').then(m => ({ default: m.StaffDashboardView })));
const GrowthIntelligencePage = safeLazy(() => import('./pages/GrowthIntelligencePage').then(m => ({ default: m.GrowthIntelligencePage })));
const MessagesPage = safeLazy(() => import('./pages/MessagesPage').then(m => ({ default: m.MessagesPage })));
const SystemHealthPage = safeLazy(() => import('./pages/SystemHealthPage').then(m => ({ default: m.SystemHealthPage })));
const AIControlCenterPage = safeLazy(() => import('./pages/AIControlCenterPage').then(m => ({ default: m.AIControlCenterPage })));
const HODCommandCenter = safeLazy(() => import('./pages/HODCommandCenter').then(m => ({ default: m.HODCommandCenter })));
const FacultyActionCenter = safeLazy(() => import('./pages/FacultyActionCenter').then(m => ({ default: m.FacultyActionCenter })));
const StudentDataIssuesPage = safeLazy(() => import('./pages/StudentDataIssuesPage').then(m => ({ default: m.StudentDataIssuesPage })));
const HallOfFameKioskPage = safeLazy(() => import('./pages/HallOfFameKioskPage').then(m => ({ default: m.HallOfFameKioskPage })));
const AccreditationStudioPage = safeLazy(() => import('./pages/AccreditationStudioPage').then(m => ({ default: m.AccreditationStudioPage })));
const AccessDeniedPage = safeLazy(() => import('./pages/AccessDeniedPage').then(m => ({ default: m.AccessDeniedPage })));
const ContestIntegrityMonitor = safeLazy(() => import('./pages/ContestIntegrityMonitor').then(m => ({ default: m.ContestIntegrityMonitor })));
const PrivacyPolicyPage = safeLazy(() => import('./pages/PrivacyPolicyPage').then(m => ({ default: m.PrivacyPolicyPage })));
const TermsOfServicePage = safeLazy(() => import('./pages/TermsOfServicePage').then(m => ({ default: m.TermsOfServicePage })));
const HRCandidateFinderPage = safeLazy(() => import('./pages/HRCandidateFinderPage').then(m => ({ default: m.HRCandidateFinderPage })));
const DeveloperStudio = safeLazy(() => import('./pages/DeveloperStudio').then(m => ({ default: m.DeveloperStudio })));
const Post930SolversView = safeLazy(() => import('./pages/Post930SolversView').then(m => ({ default: m.Post930SolversView })));
const ForCollegesPage = safeLazy(() => import('./pages/ForCollegesPage').then(m => ({ default: m.ForCollegesPage })));
const SetupAccountPage = safeLazy(() => import('./pages/SetupAccountPage'));

const PageSkeleton = () => (
  <div className="w-full max-w-[1600px] mx-auto space-y-6 p-4 sm:p-6 animate-pulse">
    {/* Skeleton Top Bar */}
    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-slate-200/60 dark:border-navy-800/60">
      <div className="space-y-2">
        <div className="h-7 w-48 bg-slate-200 dark:bg-navy-800 rounded-xl"></div>
        <div className="h-3.5 w-72 bg-slate-200/70 dark:bg-navy-800/70 rounded-lg"></div>
      </div>
      <div className="flex gap-2">
        <div className="h-9 w-24 bg-slate-200 dark:bg-navy-800 rounded-xl"></div>
        <div className="h-9 w-32 bg-slate-200 dark:bg-navy-800 rounded-xl"></div>
      </div>
    </div>

    {/* Metric Cards Skeleton Grid */}
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="p-5 rounded-2xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-navy-800/80 shadow-sm space-y-3">
          <div className="flex justify-between items-center">
            <div className="h-3.5 w-24 bg-slate-200 dark:bg-navy-800 rounded"></div>
            <div className="h-7 w-7 bg-slate-200 dark:bg-navy-800 rounded-xl"></div>
          </div>
          <div className="h-8 w-20 bg-slate-300 dark:bg-navy-700 rounded-lg"></div>
          <div className="h-3 w-32 bg-slate-200/60 dark:bg-navy-800/60 rounded"></div>
        </div>
      ))}
    </div>

    {/* Main Table/Chart Area Skeleton */}
    <div className="p-6 rounded-3xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-navy-800/80 shadow-sm space-y-4">
      <div className="flex justify-between items-center pb-4 border-b border-slate-100 dark:border-navy-800">
        <div className="h-5 w-40 bg-slate-200 dark:bg-navy-800 rounded-lg"></div>
        <div className="h-8 w-48 bg-slate-200 dark:bg-navy-800 rounded-xl"></div>
      </div>
      <div className="space-y-3 pt-2">
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-12 w-full bg-slate-100 dark:bg-navy-950/60 rounded-xl flex items-center justify-between px-4">
            <div className="h-4 w-36 bg-slate-200 dark:bg-navy-800 rounded"></div>
            <div className="h-4 w-24 bg-slate-200 dark:bg-navy-800 rounded"></div>
            <div className="h-4 w-16 bg-slate-200 dark:bg-navy-800 rounded"></div>
          </div>
        ))}
      </div>
    </div>
  </div>
);

const MainAppContent: React.FC = () => {
  const { user, isAuthenticated, login } = useAuth();

  // Initialize System & Download Notification listeners on native boot (deferred off critical first paint)
  useEffect(() => {
    if (!Capacitor.isNativePlatform() && !isAuthenticated) return;
    const timer = setTimeout(() => {
      import('./services/systemNotification').then(({ initSystemNotificationListeners }) => {
        initSystemNotificationListeners();
      }).catch(err => console.warn('[SystemNotification] Init note:', err));

      import('./services/download/downloadNotification').then(({ downloadNotification }) => {
        downloadNotification.initNotificationListeners();
      }).catch(err => console.warn('[DownloadNotification] Init note:', err));
    }, Capacitor.isNativePlatform() ? 900 : 100);
    return () => clearTimeout(timer);
  }, [isAuthenticated]);

  // Initialize Native Mobile & Web Push Notifications
  useEffect(() => {
    const timer = setTimeout(() => {
      // 1. Setup listeners early on native mobile boot, or on web only once authenticated
      if (Capacitor.isNativePlatform() || isAuthenticated) {
        import('./services/pushNotifications').then(({ listenForForegroundMessages }) => {
          listenForForegroundMessages();
        }).catch(err => console.warn('[PUSH] Listener init note:', err));
      }

      // 2. Register & bind push token once authenticated
      if (isAuthenticated && user) {
        import('./services/pushNotifications').then(({ requestPushPermissionAndSync }) => {
          const isStudent = Boolean((user as any).reg_no || (user as any).registerNo || String(user.role || '').toLowerCase().includes('student'));
          const fallbackId = user.id ? (isStudent ? `STUDENT_${user.id}` : `STAFF_${user.id}`) : user.uid;
          const primaryIdentifier = String(
            user.email ||
            (user as any).reg_no ||
            (user as any).registerNo ||
            user.username ||
            fallbackId ||
            ''
          );
          if (primaryIdentifier) {
            requestPushPermissionAndSync(primaryIdentifier);
          }
        }).catch(err => console.warn('[PUSH] Push registration note:', err));
      }
    }, Capacitor.isNativePlatform() ? 1100 : 200);
    return () => clearTimeout(timer);
  }, [isAuthenticated, user]);

  // Instant 0ms Route & Data Warmup Engine: Staggered preloading only when authenticated
  useEffect(() => {
    if (isAuthenticated) {
      warmupPriorityRoutes(user?.role);
    }
  }, [isAuthenticated, user?.role]);
  const queryClient = useQueryClient();
  const { refreshAllData } = useGlobalData();
  const [showSplashScreen, setShowSplashScreen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname;
    if (p.startsWith('/admin') || p.startsWith('/verify')) return false;
    try {
      const isNative = Boolean((window as any).Capacitor?.isNativePlatform?.() || window.location.protocol === 'capacitor:' || window.location.protocol === 'app:');
      // Native APK already renders Android SplashScreen during WebView init — skip redundant JS overlay
      if (isNative) return false;
      if (sessionStorage.getItem('nec_splash_seen') === '1') {
        return false;
      }
    } catch { }
    return true;
  });
  const handleSplashComplete = useCallback(() => {
    try {
      sessionStorage.setItem('nec_splash_seen', '1');
    } catch { }
    setShowSplashScreen(false);
  }, []);
  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window !== 'undefined') {
      if (sessionStorage.getItem('admin_login_portal') === 'true' || localStorage.getItem('admin_login_portal') === 'true' || window.location.hash.includes('dev-studio')) {
        return 'dev-studio';
      }
    }
    return 'landing';
  });
  const [previousTab, setPreviousTab] = useState<string | null>(null);
  const tabHistoryRef = useRef<string[]>([]);
  const isPoppingTabRef = useRef<boolean>(false);
  const activeTabRef = useRef<string>(activeTab);
  activeTabRef.current = activeTab;
  const [isNavigating, setIsNavigating] = useState(false);
  const [isAppLocked, setIsAppLocked] = useState(false);
  const [isBiometricError, setIsBiometricError] = useState(false);
  const skipNextBiometricLockRef = useRef(false);

  useEffect(() => {
    if (isAuthenticated) {
      const skipOnce = sessionStorage.getItem('nec_skip_bio_lock_once') === '1';
      if (skipOnce) {
        sessionStorage.removeItem('nec_skip_bio_lock_once');
      }
      if (skipNextBiometricLockRef.current || skipOnce) {
        skipNextBiometricLockRef.current = false;
        setIsAppLocked(false);
        return;
      }
      if (localStorage.getItem('biometric_app_lock') === 'false') return;
      import('@capacitor/core').then(({ Capacitor }) => {
        if (Capacitor.isNativePlatform()) {
          import('@capgo/capacitor-native-biometric').then(({ NativeBiometric }) => {
            NativeBiometric.isAvailable({ useFallback: true }).then(result => {
              if (result.isAvailable) {
                setIsAppLocked(true);
                NativeBiometric.verifyIdentity({
                  reason: 'Unlock Nandha LeetCode Tracker',
                  title: 'Biometric Unlock',
                  subtitle: 'Use Fingerprint, Face ID, or Device PIN',
                  useFallback: true,
                  maxAttempts: 5
                }).then(() => {
                  setIsAppLocked(false);
                  setIsBiometricError(false);
                }).catch(err => {
                  console.error('Biometric failed:', err);
                  setIsBiometricError(true);
                });
              }
            }).catch(console.warn);
          });
        }
      });
    }
  }, [isAuthenticated]);

  useEffect(() => {
    isPoppingTabRef.current = false;
    setIsNavigating(true);
    const timer = setTimeout(() => setIsNavigating(false), 120);
    return () => clearTimeout(timer);
  }, [activeTab]);
  const [selectedStudent, setSelectedStudent] = useState<StudentData | null>(null);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showAlertCenterModal, setShowAlertCenterModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showExitConfirmModal, setShowExitConfirmModal] = useState(false);
  const [showExitBackHint, setShowExitBackHint] = useState(false);
  const exitBackTimerRef = useRef<number | null>(null);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [summaryData, setSummaryData] = useState<any>(() => getCachedSummary());
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [showAiWidget, setShowAiWidget] = useState(false);
  const [aiInitialQuery, setAiInitialQuery] = useState<string | null>(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showMobileFilterDrawer, setShowMobileFilterDrawer] = useState(false);

  useEscapeKey(() => {
    if (showExitConfirmModal) { setShowExitConfirmModal(false); return; }
    if (showShareModal) { setShowShareModal(false); return; }
    if (showMobileFilterDrawer) { setShowMobileFilterDrawer(false); return; }
    if (showShortcutsModal) { setShowShortcutsModal(false); return; }
    if (showAlertCenterModal) { setShowAlertCenterModal(false); return; }
    if (showImportModal) { setShowImportModal(false); return; }
    if (showLoginModal) { setShowLoginModal(false); return; }
    if (selectedStudent) { setSelectedStudent(null); return; }
  }, Boolean(showExitConfirmModal || showShareModal || showMobileFilterDrawer || showShortcutsModal || showAlertCenterModal || showImportModal || showLoginModal || selectedStudent));

  const handleCloseCommandPalette = useCallback(() => {
    setShowCommandPalette(false);
  }, []);

  const handleOpenAiWithQuery = useCallback((q: string) => {
    setAiInitialQuery(q);
    setShowAiWidget(true);
    window.dispatchEvent(new CustomEvent('force_open_ai_widget'));
    window.dispatchEvent(new CustomEvent('open_ai_assistant', { detail: { query: q } }));
  }, []);

  const handleOpenShortcutsModal = useCallback(() => {
    setShowShortcutsModal(true);
  }, []);

  useGlobalKeyboardShortcuts({
    onOpenCommandPalette: () => setShowCommandPalette(true),
    onFocusSearch: () => {
      const searchInputs = document.querySelectorAll('input[type="search"], input[placeholder*="Search"]');
      if (searchInputs.length > 0) {
        (searchInputs[0] as HTMLInputElement).focus();
      } else {
        setShowCommandPalette(true);
      }
    },
    onToggleShortcutsModal: () => setShowShortcutsModal(prev => !prev),
    onNavigateTab: (tab: string) => handleTabChange(tab),
    onToggleAiWidget: () => {
      setShowAiWidget(prev => !prev);
      window.dispatchEvent(new CustomEvent('toggle_ai_assistant'));
    },
    onToggleNotifications: () => window.dispatchEvent(new CustomEvent('toggle_notifications')),
    onToggleSidebar: () => setIsSidebarOpen(prev => !prev),
    onStudentQuickSearch: () => setShowCommandPalette(true),
    onGenerateReport: () => handleTabChange('dashboard'),
    isTabAllowed: (tab: string) => isTabAllowed(tab),
    userRole: user?.role,
  });

  const handleOpenShareModal = useCallback((e?: any) => {
    if (e?.detail?.student) {
      setSelectedStudent(e.detail.student);
    }
    setShowShareModal(true);
  }, []);

  useEffect(() => {
    const handleToggleSidebar = () => {
      setIsSidebarOpen(prev => !prev);
    };
    window.addEventListener('toggle_sidebar', handleToggleSidebar);
    const handleOpenAi = () => {
      setShowAiWidget(true);
      window.dispatchEvent(new CustomEvent('force_open_ai_widget'));
    };
    window.addEventListener('open_ai_widget', handleOpenAi);

    const handleOpenAiAssistant = (e: any) => {
      setShowAiWidget(true);
      if (e?.detail?.query) {
        setAiInitialQuery(e.detail.query);
      }
    };
    window.addEventListener('open_ai_assistant', handleOpenAiAssistant);

    const handleOpenFilterDrawer = () => {
      setShowMobileFilterDrawer(true);
    };
    window.addEventListener('open_mobile_filter_drawer', handleOpenFilterDrawer);

    const handleOpenCommandPalette = () => {
      setShowCommandPalette(true);
    };
    window.addEventListener('open_command_palette', handleOpenCommandPalette);

    window.addEventListener('open_share_card', handleOpenShareModal);

    return () => {
      window.removeEventListener('toggle_sidebar', handleToggleSidebar);
      window.removeEventListener('open_ai_widget', handleOpenAi);
      window.removeEventListener('open_ai_assistant', handleOpenAiAssistant);
      window.removeEventListener('open_mobile_filter_drawer', handleOpenFilterDrawer);
      window.removeEventListener('open_command_palette', handleOpenCommandPalette);
      window.removeEventListener('open_share_card', handleOpenShareModal);
    };
  }, [handleOpenShareModal]);



  const [isPresentationShieldOn, setIsPresentationShieldOn] = useState<boolean>(() => {
    return typeof window !== 'undefined' && localStorage.getItem('nec_presentation_shield') === 'true';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const savedAccent = localStorage.getItem('nec_accent_color') || 'indigo';
      document.documentElement.setAttribute('data-accent', savedAccent);
      if (document.body.hasAttribute('data-accent')) {
        document.body.removeAttribute('data-accent');
      }

      const isShield = localStorage.getItem('nec_presentation_shield') === 'true';
      setIsPresentationShieldOn(isShield);
      if (isShield) {
        document.body.classList.add('presentation-shield-active');
        document.documentElement.setAttribute('data-presentation-shield', 'true');
      } else {
        document.body.classList.remove('presentation-shield-active');
        document.documentElement.removeAttribute('data-presentation-shield');
      }
    } catch { }

    const handleStorageChange = () => {
      const isShield = localStorage.getItem('nec_presentation_shield') === 'true';
      setIsPresentationShieldOn(isShield);
      const savedAccent = localStorage.getItem('nec_accent_color') || 'indigo';
      document.documentElement.setAttribute('data-accent', savedAccent);
      if (document.body.hasAttribute('data-accent')) {
        document.body.removeAttribute('data-accent');
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  useEffect(() => {
    let handleRefresh: (() => void) | null = null;
    let handleVisibilityResume: (() => void) | null = null;
    let capListenerHandle: any = null;
    let preloadTimer: any = null;

    if (isAuthenticated) {
      fetchSummary();
      handleRefresh = () => fetchSummary();
      window.addEventListener('refresh_dashboard_summary', handleRefresh);

      // Gentle throttled resume check: avoid wiping API caches or firing duplicate requests on every focus/click
      let lastResumeRefreshAt = Date.now();
      handleVisibilityResume = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
          const now = Date.now();
          if (now - lastResumeRefreshAt > 60_000) {
            lastResumeRefreshAt = now;
            fetchSummary();
          }
        }
      };
      document.addEventListener('visibilitychange', handleVisibilityResume);

      try {
        import('@capacitor/app').then(({ App: CapApp }) => {
          CapApp.addListener('appStateChange', (state: any) => {
            if (state && state.isActive && handleVisibilityResume) {
              handleVisibilityResume();
            }
          }).then((h: any) => { capListenerHandle = h; }).catch(() => { });
        }).catch(() => { });
      } catch { }

      preloadTimer = setTimeout(() => {
        preloadStudentProfilePage();
      }, 6000);
    }

    let timer: any = null;
    const isAdminUser = ['admin', 'super admin', 'super_admin', 'administrator'].includes((user?.role || '').trim().toLowerCase());
    if (isAuthenticated && isAdminUser && typeof sessionStorage !== 'undefined' && !sessionStorage.getItem('cloud_sync_done')) {
      timer = setTimeout(() => {
        sessionStorage.setItem('cloud_sync_done', '1');
        triggerCloudSync();
      }, 12000);
    }

    const normalizeRouteAlias = (rawTab: string): string => {
      const [baseTab] = (rawTab || '').split('?');
      const t = baseTab.replace('#/', '').replace('/', '').trim();
      if (t === 'data-quality') return 'quality';
      if (t === 'account' || t === 'profile-settings') return 'account-settings';
      if (t === 'department') return 'departments';
      if (t === 'hod' || t === 'command-center') return 'hod-command-center';
      if (t === 'faculty') return 'faculty-action-center';
      if (t === 'hr' || t === 'candidate-finder') return 'hr-candidate-finder';
      if (t === 'contest' || t === 'contests') return 'weekly-contest';
      if (t === 'integrity') return 'integrity-monitor';
      if (t === 'issues' || t === 'student-data-issues') return 'data-issues';
      if (t === 'audit-log') return 'audit';
      if (t === 'ai-control-center') return 'ai-control';
      return t;
    };

    const handleHashChange = () => {
      const hash = window.location.hash;
      const isAdminPortal = typeof window !== 'undefined' && (
        sessionStorage.getItem('admin_login_portal') === 'true' ||
        localStorage.getItem('admin_login_portal') === 'true'
      );
      if (hash && hash.startsWith('#/')) {
        const [hashPath, hashQuery] = hash.replace('#/', '').split('?');
        const tab = normalizeRouteAlias((hashPath || '').trim());
        if (hashQuery) {
          try {
            const hParams = new URLSearchParams(hashQuery);
            const incId = hParams.get('incident_id') || hParams.get('emergency_broadcast');
            if (incId) {
              sessionStorage.setItem('emergency_broadcast_incident_id', incId);
              window.dispatchEvent(new CustomEvent('open_emergency_broadcast', { detail: { incidentId: incId } }));
            }
            if (hParams.get('openApproval') === '1') {
              window.dispatchEvent(new CustomEvent('open_sunday_report_approval_modal'));
            }
          } catch (_e) { }
        }
        if (tab && tab !== 'main-content') {
          if (isAdminPortal && (tab === 'dashboard' || tab === 'landing')) {
            setActiveTab('dev-studio');
            return;
          }
          setActiveTab(tab);
        }
      } else if (isAdminPortal) {
        setActiveTab('dev-studio');
      } else if (isAuthenticated) {
        setActiveTab('dashboard');
      }
    };

    const handleDeepLinkNav = (e: any) => {
      const routeStr = e?.detail?.route || '';
      if (!routeStr) return;
      const [pathOnly, queryPart] = routeStr.split('?');
      if (queryPart) {
        try {
          const params = new URLSearchParams(queryPart);
          const convId = params.get('conversationId') || params.get('conversation_id');
          if (convId) {
            sessionStorage.setItem('target_conversation_id', convId);
            window.dispatchEvent(new CustomEvent('open_conversation', { detail: { conversationId: convId } }));
          }
          const incId = params.get('incident_id') || params.get('emergency_broadcast');
          if (incId) {
            sessionStorage.setItem('emergency_broadcast_incident_id', incId);
            window.dispatchEvent(new CustomEvent('open_emergency_broadcast', { detail: { incidentId: incId } }));
          }
          if (params.get('openApproval') === '1') {
            window.dispatchEvent(new CustomEvent('open_sunday_report_approval_modal'));
          }
        } catch (_e) { }
      }
      const cleanRoute = normalizeRouteAlias(pathOnly.replace('/api', '').replace('#/', '').replace('/', '').trim());
      if (cleanRoute && cleanRoute !== 'main-content') {
        setActiveTab(cleanRoute);
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener('navigate_to_route', handleDeepLinkNav);
    window.addEventListener('nec_deep_link_navigate', handleDeepLinkNav);
    handleHashChange();

    return () => {
      if (timer) clearTimeout(timer);
      if (preloadTimer) clearTimeout(preloadTimer);
      if (handleRefresh) window.removeEventListener('refresh_dashboard_summary', handleRefresh);
      if (handleVisibilityResume) document.removeEventListener('visibilitychange', handleVisibilityResume);
      window.removeEventListener('navigate_to_route', handleDeepLinkNav);
      window.removeEventListener('nec_deep_link_navigate', handleDeepLinkNav);
      if (capListenerHandle && typeof capListenerHandle.remove === 'function') {
        try { capListenerHandle.remove(); } catch { }
      }
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, [isAuthenticated]);


  useEffect(() => {
    if (isAuthenticated) {
      if (showLoginModal) setShowLoginModal(false);
      const cleanHash = (window.location.hash || '').replace('#/', '').replace('#', '').trim();
      if (!cleanHash || cleanHash === 'landing' || cleanHash === 'main-content') {
        setActiveTab('dashboard');
        try {
          if (window.history && window.history.replaceState) {
            window.history.replaceState({ __necTab: 'dashboard' }, '', '#/dashboard');
          }
        } catch (_e) { }
      }
    }
  }, [isAuthenticated]);
  useScrollLock(showLoginModal || isSidebarOpen || showImportModal || showAlertCenterModal || showMobileFilterDrawer || showShareModal || showExitConfirmModal);


  // Handle Global Native Deep Link URLs (including Google OAuth callback)
  // Handles TWO delivery paths:
  //   1. COLD-START: app was closed — Android launches it fresh via the deep-link intent.
  //      getLaunchUrl() retrieves the URL that started the app before any listeners exist.
  //   2. WARM-START: app was already running — appUrlOpen fires when the deep link arrives.
  useEffect(() => {
    let urlListenerHandle: any = null;

    const processOAuthCallbackUrl = async (urlStr: string) => {
      if (!urlStr || !urlStr.includes('oauth-callback')) return;
      try {
        console.log('[DEEP_LINK] Processing OAuth callback URL');
        const { handleOAuthCallbackUrl } = await import('./services/googleAuth');
        const authResult = await handleOAuthCallbackUrl(urlStr);
        if (authResult && authResult.authenticated && authResult.user) {
          console.log('[DEEP_LINK] Auth successful — establishing session and navigating to dashboard');
          login(authResult.access_token || '', authResult.user);
          setShowLoginModal(false);
          setActiveTab('dashboard');
        }
      } catch (err) {
        console.warn('[DEEP_LINK_AUTH_ERR]', err);
      }
    };

    const initDeepLinkListener = async () => {
      try {
        // ── COLD-START: retrieve URL if app was launched by the deep-link intent ──
        // getLaunchUrl() returns the URL only once per launch and is null on normal starts.
        const launchData = await CapacitorApp.getLaunchUrl();
        if (launchData?.url) {
          console.log('[DEEP_LINK] Cold-start URL detected, processing...');
          await processOAuthCallbackUrl(launchData.url);
        }

        // ── WARM-START: register listener for when app is already running ──
        urlListenerHandle = await CapacitorApp.addListener('appUrlOpen', async (data: { url: string }) => {
          console.log('[DEEP_LINK] Warm-start appUrlOpen fired');
          await processOAuthCallbackUrl(data?.url || '');
        });
      } catch (_e) {
        // Not running in Capacitor (web browser) — listeners silently do nothing
      }
    };

    initDeepLinkListener();

    return () => {
      if (urlListenerHandle) {
        urlListenerHandle.remove();
      }
    };
  }, [login]);

  const { registerEscHandler, pushContext, popContext, executeEscHandler } = useKeyboardContext();
  const executeEscHandlerRef = useRef(executeEscHandler);
  executeEscHandlerRef.current = executeEscHandler;

  // Handle Capacitor Android Hardware Back Button & Gestures
  useEffect(() => {
    let backListenerHandle: any = null;

    const initBackButton = async () => {
      try {
        backListenerHandle = await CapacitorApp.addListener('backButton', () => {
          // If login page is in a sub-view (e.g. forgot password steps, OTP, 2FA, PIN), step back within login first
          if (typeof (window as any).__login_page_go_back__ === 'function') {
            const handled = (window as any).__login_page_go_back__();
            if (handled) return;
          }

          if (showExitConfirmModal) {
            setShowExitConfirmModal(false);
          } else if (executeTopBackHandler()) {
            // Handled by topmost open overlay/panel/modal on the LIFO stack (e.g. NotificationPanel, confirm dialog, drawers)
          } else if (executeEscHandlerRef.current?.()) {
            // Handled by KeyboardContext modal/drawer stack (e.g. HRCandidateFinder modal, CommandPalette, AI Assistant)
          } else if (showShareModal) {
            setShowShareModal(false);
          } else if (showMobileFilterDrawer) {
            setShowMobileFilterDrawer(false);
          } else if (showAiWidget) {
            setShowAiWidget(false);
          } else if (showShortcutsModal) {
            setShowShortcutsModal(false);
          } else if (isSidebarOpen) {
            setIsSidebarOpen(false);
          } else if (showCommandPalette) {
            setShowCommandPalette(false);
          } else if (selectedStudent) {
            setSelectedStudent(null);
          } else if (showLoginModal) {
            setShowLoginModal(false);
          } else if (showAlertCenterModal) {
            setShowAlertCenterModal(false);
          } else if (showImportModal) {
            setShowImportModal(false);
          } else if (tabHistoryRef.current.length > 0) {
            const prevTab = tabHistoryRef.current.pop()!;
            isPoppingTabRef.current = true;
            setActiveTab(prevTab);
            forceUnlockScroll();
            window.scrollTo(0, 0);
          } else if (isAuthenticated && activeTab !== 'landing' && activeTab !== 'dashboard') {
            isPoppingTabRef.current = true;
            setActiveTab(isAuthenticated ? 'dashboard' : 'landing');
            forceUnlockScroll();
            window.scrollTo(0, 0);
          } else if (!isAuthenticated && activeTab !== 'landing') {
            isPoppingTabRef.current = true;
            setActiveTab('landing');
            forceUnlockScroll();
            window.scrollTo(0, 0);
          } else {
            // User is on ROOT/HOME screen (dashboard or landing) and NO modal is open
            // Two-back-click flow: 1st tap shows sleek floating pill, 2nd tap opens centered Exit popup
            if (exitBackTimerRef.current !== null) {
              window.clearTimeout(exitBackTimerRef.current);
              exitBackTimerRef.current = null;
              setShowExitBackHint(false);
              triggerHaptic('medium');
              setShowExitConfirmModal(true);
            } else {
              triggerHaptic('light');
              setShowExitBackHint(true);
              exitBackTimerRef.current = window.setTimeout(() => {
                exitBackTimerRef.current = null;
                setShowExitBackHint(false);
              }, 2500);
            }
          }
        });
      } catch (e) {
        // Not running in capacitor, ignore
      }
    };
    initBackButton();
    return () => {
      if (exitBackTimerRef.current !== null) {
        window.clearTimeout(exitBackTimerRef.current);
        exitBackTimerRef.current = null;
      }
      if (backListenerHandle && typeof backListenerHandle.remove === 'function') {
        backListenerHandle.remove();
      }
    };
  }, [
    showExitConfirmModal,
    showShareModal,
    showMobileFilterDrawer,
    showAiWidget,
    showShortcutsModal,
    isSidebarOpen,
    showCommandPalette,
    selectedStudent,
    showLoginModal,
    showAlertCenterModal,
    showImportModal,
    activeTab,
    isAuthenticated
  ]);

  // Web/Mobile Browser Back Navigation Sync: syncs React activeTab when Chrome/PWA Back pops #/<tab>
  useEffect(() => {
    if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return;
    const handleWebTabPopState = (e: PopStateEvent) => {
      const stateTab = e.state && typeof e.state.__necTab === 'string' ? e.state.__necTab : null;
      const hashMatch = window.location.hash.match(/^#\/([a-z0-9-]+)/i);
      const hashTab = hashMatch ? hashMatch[1] : null;
      const targetTab = stateTab || hashTab || (isAuthenticated ? 'dashboard' : 'landing');
      if (targetTab && targetTab !== activeTabRef.current) {
        if (!isAuthenticated && targetTab !== 'landing' && targetTab !== 'public' && targetTab !== 'profile') {
          setActiveTab('landing');
          return;
        }
        isPoppingTabRef.current = true;
        setActiveTab(targetTab);
        window.scrollTo(0, 0);
      }
    };
    window.addEventListener('popstate', handleWebTabPopState);
    return () => window.removeEventListener('popstate', handleWebTabPopState);
  }, [isAuthenticated]);

  // Native Edge Swipe to Open Sidebar (Left-to-Right swipe) & Swipe Left to Close on Mobile
  const isSidebarOpenRef = useRef(isSidebarOpen);
  isSidebarOpenRef.current = isSidebarOpen;

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let lastClientX = 0;
    let lastClientY = 0;
    let isTracking = false;

    const handleStart = (clientX: number, clientY: number, target: HTMLElement | null) => {
      // Only enable touch edge swipe on mobile/tablet screens (< 1024px)
      if (window.innerWidth >= 1024) return;

      // Disable edge swipe completely if any modal, drawer, or dialog is open in DOM
      if (
        typeof document !== 'undefined' &&
        document.querySelector(
          '[role="dialog"], [aria-modal="true"], .no-drawer-swipe, [data-drawer], .fixed.inset-0.z-\\[999999\\], .fixed.z-\\[999999\\]'
        )
      ) {
        isTracking = false;
        return;
      }

      if (target) {
        const tag = target.tagName?.toLowerCase();
        if (
          ['input', 'textarea', 'select'].includes(tag) ||
          target.getAttribute('role') === 'slider' ||
          target.closest(
            'input, textarea, select, [role="slider"], .no-drawer-swipe, [role="dialog"], [aria-modal="true"], [data-drawer], .fixed.inset-0, .overflow-y-auto'
          )
        ) {
          isTracking = false;
          return;
        }
      }

      const isOpen = isSidebarOpenRef.current;
      if (!isOpen) {
        // Generous left-side zone on mobile: anywhere in the left 90px-130px (or left ~28% of screen)
        const edgeThreshold = Math.max(90, Math.min(130, window.innerWidth * 0.28));
        if (clientX <= edgeThreshold) {
          startX = clientX;
          startY = clientY;
          lastClientX = clientX;
          lastClientY = clientY;
          startTime = Date.now();
          isTracking = true;
        }
      } else {
        // Sidebar is open: allow swiping left from anywhere to close
        startX = clientX;
        startY = clientY;
        lastClientX = clientX;
        lastClientY = clientY;
        startTime = Date.now();
        isTracking = true;
      }
    };

    const handleMove = (clientX: number, clientY: number) => {
      if (!isTracking) return;
      lastClientX = clientX;
      lastClientY = clientY;
      const currentDeltaX = clientX - startX;
      const absDeltaX = Math.abs(currentDeltaX);
      const absDeltaY = Math.abs(clientY - startY);
      const elapsed = Date.now() - startTime;
      const isOpen = isSidebarOpenRef.current;

      // Only cancel if vertical scrolling is overwhelmingly dominant before any horizontal motion
      if (absDeltaY > 35 && absDeltaY > absDeltaX * 1.8 && absDeltaX < 12) {
        isTracking = false;
        return;
      }

      if (!isOpen) {
        // Ultra-responsive light swipe / quick flick to open (even light 15px swipe triggers smoothly)
        const isQuickFlick = elapsed < 350 && currentDeltaX >= 15 && currentDeltaX > absDeltaY * 0.55;
        const isDistanceSwipe = currentDeltaX >= 22 && currentDeltaX > absDeltaY * 0.65;
        if (isQuickFlick || isDistanceSwipe) {
          setIsSidebarOpen(true);
          isTracking = false;
          triggerHaptic('light');
        }
      } else {
        // Small light leftward swipe to close
        const isQuickClose = elapsed < 350 && currentDeltaX <= -15 && absDeltaX > absDeltaY * 0.55;
        const isDistanceClose = currentDeltaX <= -22 && absDeltaX > absDeltaY * 0.65;
        if (isQuickClose || isDistanceClose) {
          setIsSidebarOpen(false);
          isTracking = false;
          triggerHaptic('light');
        }
      }
    };

    const handleEnd = (clientX?: number, clientY?: number) => {
      if (!isTracking) return;
      const endX = clientX !== undefined ? clientX : lastClientX;
      const endY = clientY !== undefined ? clientY : lastClientY;
      const currentDeltaX = endX - startX;
      const absDeltaX = Math.abs(currentDeltaX);
      const absDeltaY = Math.abs(endY - startY);
      const elapsed = Date.now() - startTime;
      const isOpen = isSidebarOpenRef.current;

      if (!isOpen) {
        const isQuickFlick = elapsed < 400 && currentDeltaX >= 12 && currentDeltaX > absDeltaY * 0.5;
        const isDistanceSwipe = currentDeltaX >= 18 && currentDeltaX > absDeltaY * 0.55;
        if (isQuickFlick || isDistanceSwipe) {
          setIsSidebarOpen(true);
          triggerHaptic('light');
        }
      } else {
        const isQuickClose = elapsed < 400 && currentDeltaX <= -12 && absDeltaX > absDeltaY * 0.5;
        const isDistanceClose = currentDeltaX <= -18 && absDeltaX > absDeltaY * 0.55;
        if (isQuickClose || isDistanceClose) {
          setIsSidebarOpen(false);
          triggerHaptic('light');
        }
      }
      isTracking = false;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      handleStart(e.touches[0].clientX, e.touches[0].clientY, e.target as HTMLElement | null);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!isTracking || e.touches.length !== 1) return;
      handleMove(e.touches[0].clientX, e.touches[0].clientY);
    };
    const onTouchEnd = (e: TouchEvent) => {
      const touch = e.changedTouches && e.changedTouches[0];
      handleEnd(touch?.clientX, touch?.clientY);
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
    };
  }, []);

  const fetchSummary = async () => {
    try {
      const res = await api.get('/sessions/dashboard-summary');
      if (res.data) {
        setSummaryData(res.data);
        saveCachedSummary(res.data);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleGlobalPullToRefresh = useCallback(async () => {
    try {
      // 1. Fetch fresh global summary and background-revalidate queries without destructive cache clearing to prevent layout flicker
      await Promise.allSettled([
        fetchSummary(),
        refreshAllData ? refreshAllData(true) : Promise.resolve(),
        queryClient.invalidateQueries(),
        queryClient.refetchQueries({ type: 'active' }),
      ]);

      // 3. Dispatch targeted sync events to every active sub-page
      window.dispatchEvent(new CustomEvent('pull_to_refresh', { detail: { activeTab } }));
      window.dispatchEvent(new CustomEvent('refresh_dashboard_summary'));
      window.dispatchEvent(new CustomEvent('reload_active_tab_data', { detail: { activeTab } }));

      await new Promise(resolve => setTimeout(resolve, 500));
    } catch (err) {
      console.warn('Global pull-to-refresh error:', err);
    }
  }, [activeTab, fetchSummary, refreshAllData, queryClient]);

  // Intelligent Background Route & Data Pre-fetching on Idle (authenticated users only)
  useEffect(() => {
    if (!user) return;
    const prefetchLikelyRoutes = () => {
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        (window as any).requestIdleCallback(() => {
          import('./pages/DashboardPage');
          import('./pages/StudentMasterPage');
          import('./pages/GrowthIntelligencePage');
          import('./pages/WeeklyContestPage');
        });
      } else if (typeof window !== 'undefined') {
        setTimeout(() => {
          import('./pages/DashboardPage');
          import('./pages/StudentMasterPage');
          import('./pages/GrowthIntelligencePage');
          import('./pages/WeeklyContestPage');
        }, 2500);
      }
    };
    prefetchLikelyRoutes();
  }, [user]);

  const triggerCloudSync = async () => {
    try {
      const res = await api.get('/students');
      if (res.data && res.data.length > 0) {
        const { syncAllStudentsToFirestoreWeb } = await import('./services/firebaseSync');
        await syncAllStudentsToFirestoreWeb(res.data);
      }
    } catch (err) {
      console.warn("Auto Cloud Sync notice:", err);
    }
  };

  const TAB_DESCRIPTIONS = useRef<Record<string, string>>({
    landing: 'Visited Landing Page & College Leaderboard',
    dashboard: 'Visited Executive Dashboard & Performance Matrix',
    public: 'Visited Public Leaderboard',
    profile: 'Inspected Student Profile Details',
    compare: 'Opened Student Performance Comparison Tool',
    'audit-log': 'Inspected Admin Identity & Audit Logs',
    'ai-control-center': 'Opened AI Operations Control Center',
    'system-health': 'Visited System Health & Data Quality Board',
    reports: 'Opened Executive Reports & Data Exporters',
    'hod-command-center': 'Visited HOD Dashboard',
    'faculty-action-center': 'Visited Faculty Action Center',
    'student-data-issues': 'Visited Student Data Issues & Reconciliation',
    certificates: 'Opened Certificate Verification Engine',
    settings: 'Visited Institutional System Settings'
  });

  const handleTabChange = useCallback((tab: string) => {
    const pageDesc = TAB_DESCRIPTIONS.current[tab] || `Visited ${tab.toUpperCase()} page`;
    const roleSnap = user?.role;
    // Defer non-critical activity telemetry off the navigation frame so UI switches instantaneously
    setTimeout(() => {
      logActivity('PAGE_NAVIGATE', pageDesc, { page: tab, role: roleSnap });
    }, 150);
    if (tab === 'alert-center') {
      setShowAlertCenterModal(true);
      return;
    }
    if (tab === 'login') {
      setShowLoginModal(true);
      return;
    }
    if (!isAuthenticated && tab !== 'landing' && tab !== 'public' && tab !== 'profile') {
      setShowLoginModal(true);
      return;
    }
    if (tab !== 'profile' && selectedStudent) {
      setSelectedStudent(null);
    }
    // Warm target route chunk immediately on navigation intent so lazy Suspense resolves fast
    prefetchRoute(tab);
    const prev = activeTabRef.current;
    if (prev && prev !== tab && !isPoppingTabRef.current) {
      if (tab === 'dashboard' || tab === 'landing') {
        tabHistoryRef.current = [];
      } else {
        const last = tabHistoryRef.current[tabHistoryRef.current.length - 1];
        if (last !== prev) {
          tabHistoryRef.current = [...tabHistoryRef.current.slice(-19), prev];
        }
      }
    }
    isPoppingTabRef.current = false;
    setActiveTab(tab);
    try {
      if (!Capacitor.isNativePlatform() && window.history && window.history.pushState) {
        if (prev !== tab) {
          window.history.pushState({ __necTab: tab }, '', `#/${tab}`);
        }
      } else if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', `#/${tab}`);
      } else {
        window.location.hash = `#/${tab}`;
      }
    } catch (_e) { }
    // Robust scroll-to-top: covers window, html, and any scrollable main container
    forceUnlockScroll();
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    // Also fire after React re-render / framer-motion animation starts
    requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    });
  }, [isAuthenticated, user?.role]);

  const handleSelectStudent = useCallback((student: StudentData) => {
    if (!student) return;
    setPreviousTab(activeTab);
    setSelectedStudent(student);
  }, [activeTab]);

  const handleCloseProfile = useCallback(() => {
    if (activeTab === 'profile') {
      setActiveTab(previousTab || (isAuthenticated ? 'dashboard' : 'landing'));
    }
    setPreviousTab(null);
    setSelectedStudent(null);
  }, [activeTab, previousTab, isAuthenticated]);

  // Lock body scroll securely preserving exact viewport scroll position when selectedStudent modal is open
  useScrollLock(Boolean(selectedStudent));

  useEffect(() => {
    if (selectedStudent) {
      window.dispatchEvent(new CustomEvent('hide_mobile_bottom_nav'));
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') setSelectedStudent(null);
      };
      window.addEventListener('keydown', onKey);

      return () => {
        window.removeEventListener('keydown', onKey);
        window.dispatchEvent(new CustomEvent('show_mobile_bottom_nav'));
      };
    }
  }, [selectedStudent]);

  // Register App-level modals with KeyboardContext

  useEffect(() => {
    let unregister: (() => void) | null = null;
    let contextPushed = false;

    if (selectedStudent || showLoginModal || showImportModal || showAlertCenterModal || showExitConfirmModal) {
      pushContext('MODAL');
      contextPushed = true;
      unregister = registerEscHandler(() => {
        if (showExitConfirmModal) setShowExitConfirmModal(false);
        if (selectedStudent) setSelectedStudent(null);
        if (showLoginModal) setShowLoginModal(false);
        if (showImportModal) setShowImportModal(false);
        if (showAlertCenterModal) setShowAlertCenterModal(false);
      });
    }

    return () => {
      if (unregister) unregister();
      if (contextPushed) popContext('MODAL');
    };
  }, [selectedStudent, showLoginModal, showImportModal, showAlertCenterModal, showExitConfirmModal, pushContext, popContext, registerEscHandler]);

  const handleOpenImport = useCallback(() => setShowImportModal(true), []);
  const handleOpenLogin = useCallback(() => setShowLoginModal(true), []);

  // Determine main dashboard component based on role
  const renderDashboardComponent = useCallback(() => {
    const roleClean = (user?.role || '').trim().toLowerCase();
    if (roleClean === 'student') {
      return <StudentDashboardView />;
    }
    if (['staff', 'faculty', 'professor', 'faculty mentor', 'faculty_mentor', 'staff mentor', 'staff_mentor'].includes(roleClean)) {
      return <StaffDashboardView />;
    }
    if (roleClean.includes('hod') || ['head of department', 'head_of_department', 'department hod', 'department_hod', 'placement coordinator', 'placement_coordinator', 'placement officer', 'placement_officer'].includes(roleClean)) {
      return <HODCommandCenter />;
    }
    return (
      <DashboardPage
        onSelectStudent={handleSelectStudent}
        onOpenImport={handleOpenImport}
        onNavigateTab={handleTabChange}
      />
    );
  }, [user?.role, handleSelectStudent, handleOpenImport, handleTabChange]);

  // CENTRALIZED ROLE PERMISSION MATRIX 
  // Single source of truth for all role-based tab access.
  // NEVER duplicate this logic across components.
  const ALL_ACADEMIC_TABS = useMemo(() => ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'reports', 'staff-dashboard', 'student-dashboard', 'messages', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'post930', 'post-930'], []);

  const ROLE_PERMISSIONS = useMemo<Record<string, string[]>>(() => ({
    // Super admin / admin: full system access
    admin: ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'audit', 'settings', 'system-health', 'ai-control', 'staff-dashboard', 'student-dashboard', 'messages', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'dev-studio', 'post930', 'post-930'],
    administrator: ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'audit', 'settings', 'system-health', 'ai-control', 'staff-dashboard', 'student-dashboard', 'messages', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'dev-studio', 'post930', 'post-930'],
    super_admin: ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'audit', 'settings', 'system-health', 'ai-control', 'staff-dashboard', 'student-dashboard', 'messages', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'dev-studio', 'post930', 'post-930'],
    'super admin': ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'audit', 'settings', 'system-health', 'ai-control', 'staff-dashboard', 'student-dashboard', 'messages', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'dev-studio', 'post930', 'post-930'],
    // HOD: command center + faculty tools + staff dashboard (for mentee monitoring)
    hod: ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'messages', 'staff-dashboard', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'post930', 'post-930'],
    'department hod': ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'messages', 'staff-dashboard', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'post930', 'post-930'],
    'placement coordinator': ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'messages', 'staff-dashboard', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'post930', 'post-930'],
    placement_coordinator: ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'messages', 'staff-dashboard', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'post930', 'post-930'],
    'placement officer': ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'messages', 'staff-dashboard', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'post930', 'post-930'],
    placement_officer: ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'messages', 'staff-dashboard', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'post930', 'post-930'],
    department_hod: ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'messages', 'staff-dashboard', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'post930', 'post-930'],
    principal: ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'system-health', 'messages', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'post930', 'post-930'],
    management: ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'system-health', 'messages', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'post930', 'post-930'],
    director: ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'students', 'hod-command-center', 'faculty-action-center', 'departments', 'compare', 'growth', 'quality', 'data-issues', 'weekly-contest', 'integrity-monitor', 'reports', 'system-health', 'messages', 'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'post930', 'post-930'],
    // FACULTY / STAFF MENTOR: full academic & contest tools
    faculty: ALL_ACADEMIC_TABS,
    'faculty mentor': ALL_ACADEMIC_TABS,
    faculty_mentor: ALL_ACADEMIC_TABS,
    staff: ALL_ACADEMIC_TABS,
    'staff mentor': ALL_ACADEMIC_TABS,
    staff_mentor: ALL_ACADEMIC_TABS,
    professor: ALL_ACADEMIC_TABS,
    // COORDINATOR ROLES: Full multi-department & year analytics
    'student coordinator': ALL_ACADEMIC_TABS,
    student_coordinator: ALL_ACADEMIC_TABS,
    coordinator: ALL_ACADEMIC_TABS,
    'academic coordinator': ALL_ACADEMIC_TABS,
    // Student: minimal access
    student: ['dashboard', 'landing', 'public', 'profile', 'account-settings', 'messages', 'post930', 'post-930'],
  }), [ALL_ACADEMIC_TABS]);

  const roleClean = useMemo(() => (user?.role || '').trim().toLowerCase(), [user?.role]);

  const isTabAllowed = useCallback((tab: string): boolean => {
    if (!isAuthenticated) return ['landing', 'public', 'profile'].includes(tab);
    return isPageAllowedForUser(user, tab, (normalized) => {
      if (tab === 'dev-studio' || normalized === 'dev-studio') {
        return ['admin', 'administrator', 'super admin', 'super_admin'].includes(roleClean);
      }
      const isHodRole = roleClean.includes('hod') || ['head of department', 'head_of_department', 'department hod', 'department_hod', 'placement coordinator', 'placement_coordinator', 'placement officer', 'placement_officer'].includes(roleClean);
      const allowed = ROLE_PERMISSIONS[roleClean] || (isHodRole ? ROLE_PERMISSIONS['hod'] : ALL_ACADEMIC_TABS);
      return allowed.includes(normalized) || allowed.includes(tab);
    });
  }, [isAuthenticated, user, roleClean, ROLE_PERMISSIONS, ALL_ACADEMIC_TABS]);

  // Legacy compatibility — used by a few other components
  const isTabAuthorized = useCallback((allowedRoles: string[]): boolean => {
    if (!isAuthenticated) return false;
    if (['admin', 'administrator', 'super admin', 'super_admin'].includes(roleClean)) return true;
    return allowedRoles.some(r => r.toLowerCase() === roleClean);
  }, [isAuthenticated, roleClean]);

  const isFacultyRole = useCallback((): boolean => {
    return ['faculty', 'staff', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes(roleClean);
  }, [roleClean]);

  const renderAccessDenied = useCallback((resourceTitle: string) => (
    <Suspense fallback={null}>
      <AccessDeniedPage
        restrictedResource={resourceTitle}
        onGoBack={() => handleTabChange(isFacultyRole() ? 'dashboard' : (isAuthenticated ? 'dashboard' : 'landing'))}
      />
    </Suspense>
  ), [isFacultyRole, isAuthenticated, handleTabChange]);

  const { logout } = useAuth();

  // Sync dynamic document title per route
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const TAB_TITLES: Record<string, string> = {
      landing: 'Overview',
      dashboard: 'Dashboard',
      public: 'Public Leaderboard',
      profile: 'Student Profile',
      compare: 'Compare',
      students: 'Student Roster',
      'weekly-contest': 'Weekly Contest',
      post930: 'Post-9:30 Activity',
      'post-930': 'Post-9:30 Activity',
      departments: 'Departments',
      growth: 'Growth Intelligence',
      quality: 'Data Quality',
      'data-issues': 'Student Data Issues',
      'hod-command-center': 'Department Leadership',
      'faculty-action-center': 'Faculty Portal',
      'hr-candidate-finder': 'Placement Finder',
      'integrity-monitor': 'Contest Integrity',
      reports: 'Reports',
      messages: 'Messages',
      'account-settings': 'Account Settings',
      settings: 'Admin Settings',
      'system-health': 'System Operations',
      audit: 'Audit Log',
      'ai-control': 'AI Control Center',
      'for-colleges': 'For Colleges',
    };
    const label = TAB_TITLES[activeTab];
    const nextTitle = label ? `${label} | Nandha LeetCode Tracker` : 'Nandha LeetCode Tracker';
    document.documentElement.dataset.pageTitle = nextTitle;
    document.title = nextTitle;
  }, [activeTab]);

  // Main view renderer with unified root splash screen
  return (
    <>
      {/* Signature Persistent Launch Splash Screen (Single Instance at App Root) */}
      {showSplashScreen && (
        <AnimatedAppSplashScreen onComplete={handleSplashComplete} />
      )}

      {isAppLocked ? (
        <div className="min-h-screen bg-slate-50 dark:bg-navy-950 flex flex-col items-center justify-center p-4">
          <div className="bg-white dark:bg-navy-900 rounded-2xl shadow-xl p-8 max-w-sm w-full text-center flex flex-col items-center">
            <div className="w-16 h-16 bg-brand-50 dark:bg-brand-500/10 rounded-full flex items-center justify-center mb-6">
              <svg className="w-8 h-8 text-brand-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-2">App Locked</h2>
            <p className="text-slate-500 dark:text-slate-400 mb-8 text-sm">
              {isBiometricError ? "Authentication failed or was cancelled. Please try again." : "Unlock to continue your session"}
            </p>
            <div className="flex flex-col gap-3 w-full">
              <button
                onClick={() => {
                  import('@capgo/capacitor-native-biometric').then(({ NativeBiometric }) => {
                    NativeBiometric.verifyIdentity({
                      reason: 'Unlock Nandha LeetCode Tracker',
                      title: 'Biometric Unlock',
                      subtitle: 'Use Fingerprint, Face ID, or Device PIN',
                      useFallback: true,
                      maxAttempts: 5
                    }).then(() => {
                      setIsAppLocked(false);
                      setIsBiometricError(false);
                    }).catch(() => setIsBiometricError(true));
                  });
                }}
                className="w-full py-3 bg-brand-600 hover:bg-brand-700 text-white rounded-xl font-medium transition-colors"
              >
                Use Biometrics / Device PIN
              </button>
              <button
                onClick={() => {
                  setIsAppLocked(false);
                  logout();
                }}
                className="w-full py-3 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-navy-800 rounded-xl font-medium transition-colors"
              >
                Sign In with Password
              </button>
            </div>
          </div>
        </div>
      ) : !isAuthenticated ? (
        <Suspense fallback={<PageSkeleton />}>
          <LoginPage
            onSuccess={() => {
              // Ensure splash screen never triggers after entering login credentials
              skipNextBiometricLockRef.current = true;
              setShowSplashScreen(false);

              // Role-aware redirect after login.
              // IMPORTANT: user state from useAuth() is async — it hasn't updated yet here.
              // Read role directly from localStorage where AuthContext writes it synchronously.
              let localRoleClean = '';
              try {
                const stored = localStorage.getItem('user');
                if (stored) {
                  const parsed = JSON.parse(stored);
                  localRoleClean = (parsed?.role || '').trim().toLowerCase();
                }
              } catch (_e) { }
              // Fallback to context if localStorage not yet written
              if (!localRoleClean) localRoleClean = (user?.role || '').trim().toLowerCase();

              if (['faculty', 'staff', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes(localRoleClean)) {
                setActiveTab('faculty-action-center');
              } else {
                setActiveTab('dashboard');
              }
            }}
          />
        </Suspense>
      ) : activeTab === 'dev-studio' ? (
        <ErrorBoundary>
          <Suspense fallback={<PageSkeleton />}>
            <DeveloperStudio onClose={() => {
              try {
                sessionStorage.removeItem('admin_login_portal');
                localStorage.removeItem('admin_login_portal');
                if (window.location.hash.includes('dev-studio')) {
                  window.history.replaceState(null, '', window.location.pathname);
                }
              } catch { }
              handleTabChange(isAuthenticated ? 'dashboard' : 'landing');
            }} />
          </Suspense>
        </ErrorBoundary>
      ) : (
        <Suspense fallback={<PageSkeleton />}>
          <div className={`overflow-x-clip max-w-full min-w-0 box-border bg-[#F8FAFC] dark:bg-transparent text-slate-900 dark:text-slate-100 flex flex-col font-sans transition-colors duration-200 w-full relative ${activeTab === 'messages' ? 'h-[100dvh] max-h-[100dvh] overflow-hidden' : 'min-h-[100dvh]'
            }`}>
            {/* Top Page Transition Progress Loader */}
            {isNavigating && (
              <div className="fixed top-0 left-0 right-0 z-[100050] h-[2px] bg-brand-100 dark:bg-brand-950 pointer-events-none">
                <div className="h-full bg-brand-600 animate-top-loader" />
              </div>
            )}

            <a
              href="#main-content"
              className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[100000] focus:px-4 focus:py-2 focus:bg-blue-600 focus:text-white focus:rounded-md shadow-lg"
            >
              Skip to main content
            </a>

            {/* COMMAND PALETTE */}
            <CommandPalette
              isOpen={showCommandPalette}
              onClose={handleCloseCommandPalette}
              onNavigate={handleTabChange}
              onSelectStudent={handleSelectStudent}
              onOpenAiWithQuery={handleOpenAiWithQuery}
              onOpenShortcutsModal={handleOpenShortcutsModal}
            />

            {/* Native Offline & Cached Roster Indicator Banner */}
            <OfflineIndicatorBanner />

            {/* Mobile Left Edge Swipe Guard Removed to Prevent Vertical Scroll Lock */}

            {/* Floating Presentation Shield Active Pill */}
            {isPresentationShieldOn && (
              <div className="fixed top-14 right-3.5 z-[100060] pointer-events-none">
                <div className="px-2.5 py-1 rounded-md bg-amber-500 text-slate-950 font-semibold text-xs flex items-center gap-1.5 border border-amber-600">
                  <span>Shield Active: Projector Mode</span>
                </div>
              </div>
            )}

            {/* Top Navbar */}
            <Navbar
              currentSessionStatus={summaryData?.sync?.is_running ? "RUNNING" : (summaryData?.session?.current_session?.status || "UPCOMING")}
              onOpenLogin={handleOpenLogin}
              activeTab={activeTab}
              setActiveTab={handleTabChange}
              isSidebarOpen={isSidebarOpen}
              setIsSidebarOpen={setIsSidebarOpen}
            />

            <div className={`w-full max-w-full min-w-0 mx-auto relative flex flex-col overflow-x-clip box-border ${activeTab === 'messages'
              ? 'flex-1 min-h-0 pt-0 pb-0 px-0 max-w-full overflow-hidden h-full'
              : 'pt-3 sm:pt-4 pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] sm:pb-8 md:pb-12 px-3 sm:px-6 lg:px-8 w-full max-w-full mx-auto'
              }`}>

              {/* Slide-out Sidebar Drawer */}
              {(isAuthenticated || activeTab === 'public') && (
                <Sidebar
                  activeTab={activeTab}
                  setActiveTab={(tab) => {
                    handleTabChange(tab);
                    setIsSidebarOpen(false);
                  }}
                  isOpen={isSidebarOpen}
                  onClose={() => setIsSidebarOpen(false)}
                />
              )}

              {/* Main Content View Container with Native Mobile Pull-to-Refresh */}
              <PullToRefresh
                onRefresh={handleGlobalPullToRefresh}
                disabled={
                  isSidebarOpen ||
                  (Boolean(selectedStudent) && activeTab !== 'profile') ||
                  showLoginModal ||
                  showImportModal ||
                  showAlertCenterModal ||
                  showCommandPalette ||
                  showShareModal ||
                  showMobileFilterDrawer
                }
              >
                <main
                  id="main-content"
                  key={activeTab}
                  className={`app-main-viewport min-w-0 w-full max-w-full overflow-x-clip box-border animate-fade-in ${activeTab === 'messages' ? 'flex-1 min-h-0 h-full flex flex-col overflow-hidden' : ''}`}
                >

                  <ErrorBoundary>
                    <Suspense fallback={<PageSkeleton />}>
                      {activeTab === 'landing' && (
                        <LandingPage
                          summaryData={summaryData}
                          onViewDashboard={() => handleTabChange('dashboard')}
                          onOpenLogin={handleOpenLogin}
                          onSelectStudent={handleSelectStudent}
                          onViewForColleges={() => handleTabChange('for-colleges')}
                        />
                      )}

                      {activeTab === 'dashboard' && renderDashboardComponent()}

                      {(activeTab === 'hod-command-center' || activeTab === 'hod' || activeTab === 'command-center') && (
                        isTabAllowed('hod-command-center')
                          ? <HODCommandCenter />
                          : renderAccessDenied('HOD Dashboard')
                      )}

                      {(activeTab === 'faculty-action-center' || activeTab === 'faculty') && (
                        isTabAllowed('faculty-action-center')
                          ? <FacultyActionCenter />
                          : renderAccessDenied('Faculty Action Center')
                      )}

                      {activeTab === 'integrity-monitor' && (
                        isTabAllowed('integrity-monitor')
                          ? <ContestIntegrityMonitor />
                          : renderAccessDenied('Contest Integrity Monitor')
                      )}

                      {activeTab === 'growth' && (
                        isTabAllowed('growth')
                          ? <GrowthIntelligencePage />
                          : renderAccessDenied('Growth Intelligence')
                      )}

                      {activeTab === 'student-dashboard' && (
                        isTabAllowed('student-dashboard')
                          ? <StudentDashboardView />
                          : renderAccessDenied('Student Dashboard')
                      )}

                      {activeTab === 'staff-dashboard' && (
                        isTabAllowed('staff-dashboard')
                          ? <StaffDashboardView />
                          : renderAccessDenied('Staff Dashboard')
                      )}

                      {(activeTab === 'departments' || activeTab === 'department') && (
                        isTabAllowed('departments')
                          ? <DepartmentDashboard onSelectStudent={handleSelectStudent} />
                          : renderAccessDenied('Department Analytics')
                      )}

                      {activeTab === 'weekly-contest' && (
                        isTabAllowed('weekly-contest')
                          ? <WeeklyContestPage onSelectStudent={handleSelectStudent} />
                          : renderAccessDenied('Weekly Contest Tracker')
                      )}

                      {(activeTab === 'post930' || activeTab === 'post-930') && (
                        isTabAllowed('weekly-contest')
                          ? <WeeklyContestPage onSelectStudent={handleSelectStudent} />
                          : renderAccessDenied('Weekly Contest Tracker')
                      )}

                      {activeTab === 'students' && (
                        isTabAllowed('students')
                          ? <StudentMasterPage onSelectStudent={handleSelectStudent} onOpenImport={handleOpenImport} />
                          : renderAccessDenied('Student Master Management')
                      )}

                      {activeTab === 'profile' && selectedStudent && (
                        <ErrorBoundary>
                          <StudentProfilePage
                            student={selectedStudent}
                            onBack={handleCloseProfile}
                          />
                        </ErrorBoundary>
                      )}

                      {activeTab === 'compare' && (
                        isTabAllowed('compare')
                          ? <ComparePage />
                          : renderAccessDenied('Student Comparison')
                      )}

                      {(activeTab === 'quality' || activeTab === 'data-quality') && (
                        isTabAllowed('quality')
                          ? <DataQualityPage onNavigateTab={handleTabChange} onSelectStudent={handleSelectStudent} />
                          : renderAccessDenied('Data Quality Board')
                      )}

                      {(activeTab === 'data-issues' || activeTab === 'issues' || activeTab === 'student-data-issues' || activeTab === 'not-started-issues') && (
                        isTabAllowed('data-issues')
                          ? <StudentDataIssuesPage />
                          : renderAccessDenied('Student Data Issues & Recovery')
                      )}

                      {activeTab === 'system-health' && (
                        isTabAllowed('system-health')
                          ? <SystemHealthPage onNavigateTab={handleTabChange} />
                          : renderAccessDenied('System Operations — Admin Only')
                      )}

                      {activeTab === 'messages' && (
                        isTabAllowed('messages')
                          ? <MessagesPage onNavigateTab={handleTabChange} />
                          : renderAccessDenied('Messages')
                      )}

                      {activeTab === 'reports' && (
                        isTabAllowed('reports')
                          ? <ReportsPage />
                          : renderAccessDenied('Reports & Exports')
                      )}

                      {(activeTab === 'hr-candidate-finder' || activeTab === 'candidate-requirements' || activeTab === 'placement-finder' || activeTab === 'hr-finder' || activeTab === 'hr') && (
                        isTabAllowed('hr-candidate-finder') ? (
                          <Suspense fallback={<PageSkeleton />}>
                            <HRCandidateFinderPage />
                          </Suspense>
                        ) : renderAccessDenied('Placement & Hiring Portal')
                      )}

                      {activeTab === 'public' && (
                        <PublicLeaderboardPage onSelectStudent={handleSelectStudent} />
                      )}

                      {(activeTab === 'for-colleges' || activeTab === 'colleges' || activeTab === 'partner' || activeTab === 'institutional-demo') && (
                        <Suspense fallback={<PageSkeleton />}>
                          <ForCollegesPage />
                        </Suspense>
                      )}

                      {(activeTab === 'account-settings' || activeTab === 'account' || activeTab === 'profile-settings') && (
                        <AccountSettingsPage onBack={() => handleTabChange('dashboard')} />
                      )}

                      {activeTab === 'settings' && (
                        isTabAllowed('settings')
                          ? <SettingsPage initialSection="staff" />
                          : renderAccessDenied('Admin Settings — Admin Only')
                      )}

                      {activeTab === 'audit' && (
                        isTabAllowed('audit')
                          ? <AuditLogPage />
                          : renderAccessDenied('Audit Log — Admin Only')
                      )}

                      {activeTab === 'ai-control' && (
                        isTabAllowed('ai-control')
                          ? <AIControlCenterPage />
                          : renderAccessDenied('AI Control Center — Admin Only')
                      )}

                      {activeTab === 'dev-studio' && (
                        isTabAllowed('dev-studio')
                          ? <DeveloperStudio onClose={() => handleTabChange('dashboard')} />
                          : renderAccessDenied('Developer Studio — Restricted')
                      )}

                      {![
                        'landing', 'dashboard', 'hod-command-center', 'hod', 'command-center',
                        'faculty-action-center', 'faculty', 'integrity-monitor', 'integrity',
                        'growth', 'student-dashboard', 'staff-dashboard', 'departments', 'department',
                        'weekly-contest', 'contest', 'contests', 'post930', 'post-930',
                        'students', 'profile', 'compare', 'quality', 'data-quality',
                        'data-issues', 'issues', 'student-data-issues', 'not-started-issues',
                        'system-health', 'messages', 'reports',
                        'hr-candidate-finder', 'candidate-requirements', 'placement-finder', 'hr-finder', 'hr',
                        'public', 'for-colleges', 'colleges', 'partner', 'institutional-demo',
                        'account-settings', 'account', 'profile-settings',
                        'settings', 'audit', 'audit-log', 'ai-control', 'ai-control-center', 'dev-studio'
                      ].includes(activeTab) && (
                        <div className="max-w-lg mx-auto my-12 p-6 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-center space-y-4">
                          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">Page Not Found (404)</h1>
                          <p className="text-sm text-slate-600 dark:text-slate-300">
                            The requested view ({activeTab || 'unknown'}) does not exist or has moved.
                          </p>
                          <button
                            type="button"
                            onClick={() => handleTabChange(isAuthenticated ? 'dashboard' : 'landing')}
                            className="h-10 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium transition-colors"
                          >
                            Return to Dashboard
                          </button>
                        </div>
                      )}
                    </Suspense>
                  </ErrorBoundary>
                </main>
              </PullToRefresh>

            </div>


            {/* Keyboard Shortcuts Guide Modal */}
            <KeyboardShortcutsModal
              isOpen={showShortcutsModal}
              onClose={() => setShowShortcutsModal(false)}
              isTabAllowed={(tab) => isTabAllowed(tab)}
            />

            {/* Login Modal (used for re-authentication when already inside the app) */}
            {showLoginModal && (
              <Suspense fallback={null}>
                <LoginPage
                  onClose={() => setShowLoginModal(false)}
                  onSuccess={() => { setShowLoginModal(false); setActiveTab('dashboard'); }}
                />
              </Suspense>
            )}


            {/* Import Modal — only mount when open to avoid bundle weight on initial render */}
            {showImportModal && (
              <Suspense fallback={null}>
                <ImportModal
                  isOpen={showImportModal}
                  onClose={() => setShowImportModal(false)}
                  onSuccess={() => {
                    localStorage.removeItem('nec_leetcode_students_cache');
                    fetchSummary();
                    setActiveTab('students');
                    // No reload required, LiveEventRouter handles live cache updates
                  }}
                />
              </Suspense>
            )}

            {/* Automated Alert Center Modal — only mount when open */}
            {showAlertCenterModal && (
              <Suspense fallback={null}>
                <AlertCenterModal
                  isOpen={showAlertCenterModal}
                  onClose={() => setShowAlertCenterModal(false)}
                  onNavigate={handleTabChange}
                />
              </Suspense>
            )}

            {/* Global NEC Unified AI Assistant Drawer (Header-Triggered) */}
            {showAiWidget && (
              <Suspense fallback={null}>
                <AIAssistantWidget
                  initialQuery={aiInitialQuery || undefined}
                  onClearInitialQuery={() => setAiInitialQuery(null)}
                  onNavigateTab={handleTabChange}
                  onClose={() => {
                    setShowAiWidget(false);
                    setAiInitialQuery(null);
                  }}
                />
              </Suspense>
            )}

            {/* Viewport-Centered Student Profile Modal */}
            {selectedStudent && activeTab !== 'profile' && typeof document !== 'undefined' && (
              <div
                className="fixed inset-0 z-[999999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/75"
                style={{ zIndex: 999999 }}
                onClick={(e) => { if (e.target === e.currentTarget) setSelectedStudent(null); }}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label={`Student profile for ${selectedStudent.name}`}
                  className="w-full max-w-6xl rounded-t-[28px] sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden h-[94dvh] sm:h-[88vh] max-h-[94dvh] sm:max-h-[88vh] text-slate-900 dark:text-slate-100 animate-modal-content isolate bg-[#111622] dark:bg-navy-950 border-t sm:border border-white/10"
                >
                  <SwipeHandle onClose={() => setSelectedStudent(null)} className="pt-2.5 pb-1 block sm:hidden shrink-0 bg-[#111622]" pillClassName="bg-white/30 hover:bg-white/50" />
                  <Suspense fallback={<StudentProfileSkeleton studentName={selectedStudent.name} />}>
                    <PullToRefresh
                      fitParent
                      onRefresh={async () => {
                        clearApiCache();
                        window.dispatchEvent(new CustomEvent('pull_to_refresh'));
                      }}
                    >
                      <ErrorBoundary>
                        <StudentProfilePage
                          student={selectedStudent}
                          onBack={handleCloseProfile}
                        />
                      </ErrorBoundary>
                    </PullToRefresh>
                  </Suspense>
                </div>
              </div>
            )}

            {/* Touch-Friendly Mobile Filter Drawer */}
            {showMobileFilterDrawer && (
              <Suspense fallback={null}>
                <MobileFilterDrawer
                  isOpen={true}
                  onClose={() => setShowMobileFilterDrawer(false)}
                />
              </Suspense>
            )}

            {/* Modern Floating Back to Top Button (hidden on messages tab to prevent overlapping chat composer) */}
            {activeTab !== 'messages' && <BackToTopButton />}

            {/* Sleek Floating Island Mobile Bottom Navigation */}
            {isAuthenticated && activeTab !== 'messages' && (
              <MobileBottomNav
                activeTab={activeTab}
                setActiveTab={handleTabChange}
                onOpenShareCard={() => setShowShareModal(true)}
                onOpenAiWidget={() => {
                  setShowAiWidget(true);
                  window.dispatchEvent(new CustomEvent('force_open_ai_widget'));
                }}
                isAuthenticated={isAuthenticated}
                userRole={(user as any)?.role || ''}
              />
            )}

          </div>
        </Suspense>
      )}

      {/* Root-Level Back-Press Exit Hint & Confirmation Modal (Works on Login, Lock & Portal Screens) */}
      <ExitBackHintToast
        isOpen={showExitBackHint}
        onDismiss={() => {
          if (exitBackTimerRef.current !== null) {
            window.clearTimeout(exitBackTimerRef.current);
            exitBackTimerRef.current = null;
          }
          setShowExitBackHint(false);
        }}
        onQuickExit={() => {
          triggerHaptic('medium');
          setShowExitConfirmModal(true);
        }}
      />

      <ExitAppConfirmModal
        isOpen={showExitConfirmModal}
        onClose={() => setShowExitConfirmModal(false)}
        onConfirmExit={() => {
          setShowExitConfirmModal(false);
          try {
            CapacitorApp.exitApp();
          } catch (_e) {
            // Fallback for non-Capacitor environment
          }
        }}
      />

      {/* App Update & Share Banners (Root Level) */}
      <Suspense fallback={null}>
        <AppUpdateNotifier />
        <WhatsNewTourModal
          user={user}
          isAuthenticated={isAuthenticated}
          isAppLocked={isAppLocked}
          onNavigateTab={handleTabChange}
        />
        <SundayReportApprovalModal />
        {!Capacitor.isNativePlatform() && <InstallAppPrompt />}
        {isAuthenticated && showShareModal && (
          <StudentShareCardModal
            isOpen={showShareModal}
            onClose={() => setShowShareModal(false)}
            student={selectedStudent || summaryData?.top_student || (user ? {
              id: (user as any).id,
              reg_no: (user as any).reg_no || (user as any).username || '',
              name: (user as any).full_name || user.name || '',
              department: (user as any).department,
              batch: (user as any).batch,
              year_level: (user as any).year_level,
              college_rank: (user as any).college_rank || (user as any).rank,
              total_solved: (user as any).total_solved,
              easy_solved: (user as any).easy_solved,
              medium_solved: (user as any).medium_solved,
              hard_solved: (user as any).hard_solved,
              streak_count: (user as any).streak_count || (user as any).current_streak
            } : null)}
          />
        )}
      </Suspense>
    </>
  );
};


export const App: React.FC = () => {
  // Direct Public Route Interceptors with reactive routing state
  const [navLocation, setNavLocation] = useState(() => ({
    pathname: typeof window !== 'undefined' ? window.location.pathname : '',
    hash: typeof window !== 'undefined' ? window.location.hash : ''
  }));

  useEffect(() => {
    const onLocationChange = () => {
      setNavLocation({
        pathname: window.location.pathname,
        hash: window.location.hash
      });
    };
    window.addEventListener('popstate', onLocationChange);
    window.addEventListener('hashchange', onLocationChange);
    return () => {
      window.removeEventListener('popstate', onLocationChange);
      window.removeEventListener('hashchange', onLocationChange);
    };
  }, []);

  const pathname = navLocation.pathname;
  if (pathname === '/admin' || pathname === '/admin/') {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <AdminLoginPage />
      </Suspense>
    );
  }
  if (pathname === '/dev-studio' || pathname === '/dev-studio/') {
    return (
      <ErrorBoundary>
        <Suspense fallback={<PageSkeleton />}>
          <DeveloperStudio onClose={() => {
            try {
              sessionStorage.removeItem('admin_login_portal');
              localStorage.removeItem('admin_login_portal');
            } catch { }
            window.location.href = '/';
          }} />
        </Suspense>
      </ErrorBoundary>
    );
  }
  if (pathname === '/hall-of-fame' || pathname === '/hall-of-fame/' || pathname === '/kiosk' || pathname === '/tv') {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <HallOfFameKioskPage />
      </Suspense>
    );
  }
  if (pathname === '/accreditation-studio' || pathname === '/accreditation-studio/' || pathname === '/accreditation' || pathname === '/naac-nba') {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <AccreditationStudioPage />
      </Suspense>
    );
  }
  if (pathname === '/privacy' || pathname === '/privacy/') {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <PrivacyPolicyPage />
      </Suspense>
    );
  }
  if (pathname === '/terms' || pathname === '/terms/') {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <TermsOfServicePage />
      </Suspense>
    );
  }

  const verifyPrefixes = ['/verify/', '/verify-certificate/', '/certificate/verify/', '/certificates/verify/', '/verify-contest/'];
  const hashPath = navLocation.hash.startsWith('#/') ? navLocation.hash.slice(1) : '';
  const effectivePath = pathname.length > 1 ? pathname : hashPath;
  const isVerifyRoute = effectivePath === '/verify' || effectivePath.startsWith('/verify?') || verifyPrefixes.some(p => effectivePath.startsWith(p));
  if (isVerifyRoute) {
    // If loaded on Firebase Hosting (where there is no live Python backend or SQLite DB), redirect to authoritative production host
    if (typeof window !== 'undefined' && window.location.hostname.includes('web.app')) {
      const search = window.location.search || '';
      window.location.replace(`${PRODUCTION_BACKEND_URL}${effectivePath}${search}`);
      return null;
    }
    const matchedPrefix = verifyPrefixes.find(p => effectivePath.startsWith(p));
    const rawCode = matchedPrefix ? effectivePath.replace(matchedPrefix, '') : '';
    const certId = decodeURIComponent(rawCode).split('/')[0].split('?')[0].trim();
    return (
      <Suspense fallback={<PageSkeleton />}>
        <CertificateVerificationPage verificationId={certId} />
      </Suspense>
    );
  }

  if (pathname === '/setup-account' || pathname === '/setup-account/' || hashPath === '/setup-account') {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <SetupAccountPage />
      </Suspense>
    );
  }

  return <MainAppContent />;
};
