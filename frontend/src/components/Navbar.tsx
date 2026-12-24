import React, { useState, useEffect, lazy, Suspense } from 'react';
import { useAuth } from '../context/AuthContext';
import { User, LogOut, Activity, Menu, X, Bell, Search } from 'lucide-react';
import { getDataFreshness } from '../services/api';
const SyncStatusModal = lazy(() => import('./SyncStatusModal').then(m => ({ default: m.SyncStatusModal })));
const SignOutConfirmModal = lazy(() => import('./SignOutConfirmModal').then(m => ({ default: m.SignOutConfirmModal })));
import { NotificationPanel } from './NotificationPanel';
import { useGlobalNotifications } from '../context/GlobalNotificationContext';
import { CollegeLogo } from './CollegeLogo';

interface NavbarProps {
  currentSessionStatus?: string;
  onOpenLogin: () => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  isSidebarOpen: boolean;
  setIsSidebarOpen: (isOpen: boolean) => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentSessionStatus = 'ACTIVE',
  onOpenLogin,
  activeTab,
  setActiveTab,
  isSidebarOpen,
  setIsSidebarOpen
}) => {
  const { user, logout, isAuthenticated } = useAuth();

  const [freshness, setFreshness] = useState<any>(null);
  const [menteesCount, setMenteesCount] = useState<number | null>(null);
  const [showSyncModal, setShowSyncModal] = useState<boolean>(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState<boolean>(false);
  const [showNotifications, setShowNotifications] = useState<boolean>(false);
  const { unreadCount } = useGlobalNotifications();

  useEffect(() => {
    const isMentorRole = ['staff', 'faculty', 'staff mentor', 'faculty mentor', 'placement coordinator', 'placement_coordinator', 'placement officer', 'placement_officer'].includes((user?.role || '').toLowerCase());
    // Defer non-critical navbar badge requests slightly so critical dashboard API calls finish first
    const initTimer = setTimeout(() => {
      loadFreshness();
      if (isAuthenticated && isMentorRole) {
        loadMenteesCount();
      }
    }, 350);
    const interval = setInterval(() => {
      loadFreshness();
      if (isAuthenticated && isMentorRole) {
        loadMenteesCount();
      }
    }, 60000);
    const handleToggleNotifications = () => {
      setShowNotifications(prev => !prev);
    };
    window.addEventListener('toggle_notifications', handleToggleNotifications);
    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
      window.removeEventListener('toggle_notifications', handleToggleNotifications);
    };
  }, [isAuthenticated, user?.role]);

  const loadMenteesCount = async () => {
    try {
      const { default: api } = await import('../services/api');
      const res = await api.get('/faculty-assignments/my-students');
      if (res.data && res.data.total_assigned !== undefined) {
        setMenteesCount(res.data.total_assigned);
      }
    } catch (err) {
      console.warn("Mentees load warning:", err);
    }
  };

  const loadFreshness = async () => {
    try {
      const data = await getDataFreshness();
      setFreshness(data);
    } catch (err) {
      console.warn("Freshness load warning:", err);
    }
  };


  return (
    <>
      <header
        className="sticky top-0 z-40 bg-white dark:bg-[#16191F] border-b border-slate-200 dark:border-white/[0.08] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors pt-safe-top"
      >
        <div className="w-full max-w-full mx-auto px-3 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between min-h-[56px] sm:min-h-[60px] py-2 gap-2 sm:gap-4">

            {/* Left: Hamburger Button + Institutional Branding */}
            <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
              {(isAuthenticated || activeTab === "public") && (
                <button
                  type="button"
                  data-tour="menu"
                  onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                  className="p-2 flex-shrink-0 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-brand-600 dark:hover:text-brand-400 transition-colors cursor-pointer w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center border border-transparent hover:border-slate-200/80 dark:hover:border-slate-700"
                  title="Toggle Navigation Menu"
                  aria-label="Toggle Navigation Menu"
                  aria-expanded={isSidebarOpen}
                >
                  {isSidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveTab('landing')}
                className="flex items-center gap-2 sm:gap-2.5 cursor-pointer group min-w-0 select-none pl-0.5 text-left rounded-lg focus:outline-none"
                aria-label="Go to Home Overview"
              >
                <CollegeLogo size={30} className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />
                <div className="flex flex-col justify-center min-w-0">
                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                    <span className="font-bold text-[14.5px] sm:text-base leading-tight tracking-tight text-slate-900 dark:text-white group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors truncate font-display">
                      LeetCode <span className="text-brand-600 dark:text-brand-400">Tracker</span>
                    </span>
                    {(freshness?.total_students || menteesCount !== null) ? (
                      <span className="hidden sm:inline-flex px-2 py-0.5 text-[11px] font-semibold rounded-md bg-blue-50 dark:bg-blue-950/60 text-brand-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60 whitespace-nowrap flex-shrink-0 items-center">
                        {menteesCount !== null && menteesCount > 0
                          ? `${menteesCount} Mentees`
                          : `${freshness?.total_students || 0} Students`}
                      </span>
                    ) : null}
                  </div>
                  <span className="hidden sm:block text-xs leading-snug text-slate-600 dark:text-slate-300 font-medium truncate">
                    Nandha Engineering College (Autonomous), Erode
                  </span>
                </div>
              </button>
            </div>

            {/* Right: Actions */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 lg:gap-3 flex-shrink-0">

              {/* Quick Search Pill (Mobile & Desktop) */}
              <button
                type="button"
                data-tour="search"
                onClick={() => window.dispatchEvent(new CustomEvent('open_command_palette'))}
                className="group flex items-center justify-center gap-1.5 h-9 sm:h-10 w-9 min-[360px]:w-auto min-[360px]:px-3 sm:px-3.5 rounded-full bg-slate-100/80 dark:bg-slate-800/80 text-slate-600 dark:text-slate-200 hover:text-brand-700 dark:hover:text-blue-300 hover:bg-blue-50/90 dark:hover:bg-blue-950/50 border border-slate-200/80 dark:border-slate-700/80 hover:border-brand-300/80 dark:hover:border-blue-800/70 transition-all cursor-pointer touch-manipulation select-none flex-shrink-0 active:scale-95"
                title="Search Students & Commands (Ctrl+K)"
                aria-label="Quick Search"
              >
                <Search className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0 transition-transform group-hover:scale-105" />
                <span className="hidden min-[360px]:inline text-[11.5px] sm:text-xs font-semibold text-slate-600 dark:text-slate-200 group-hover:text-brand-700 dark:group-hover:text-blue-300">
                  Search
                </span>
                <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 bg-white/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-[10px] font-mono font-semibold text-slate-500 dark:text-slate-300 ml-0.5">
                  Ctrl+K
                </kbd>
              </button>

              {/* Sync Status Button (Tablet & Desktop) */}
              <button
                type="button"
                onClick={() => setShowSyncModal(true)}
                className="hidden md:flex items-center justify-center gap-2 px-3.5 h-10 rounded-full bg-slate-100/80 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 hover:bg-blue-50/90 dark:hover:bg-blue-950/50 hover:border-brand-300/80 dark:hover:border-blue-800/70 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-all cursor-pointer flex-shrink-0 active:scale-95"
                title="View Sync Engine Status"
                aria-label="Sync Status"
              >
                <Activity className={`w-4 h-4 ${currentSessionStatus === 'RUNNING' ? 'text-amber-500 animate-pulse' : currentSessionStatus === 'ACTIVE' ? 'text-emerald-600 dark:text-emerald-400' : 'text-brand-600 dark:text-brand-400'}`} />
                <span className="hidden lg:inline">Sync Status</span>
              </button>

              {/* Notifications */}
              {isAuthenticated && (
                <div className="relative flex-shrink-0">
                  <button
                    type="button"
                    data-tour="notifications"
                    data-notification-trigger="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowNotifications(prev => !prev);
                    }}
                    className={`relative flex-shrink-0 w-9 h-9 sm:w-10 sm:h-10 rounded-full border transition-all cursor-pointer flex items-center justify-center touch-manipulation select-none active:scale-95 ${
                      showNotifications
                        ? 'bg-blue-50 dark:bg-blue-950/60 border-brand-300 dark:border-blue-800 text-brand-700 dark:text-blue-300 shadow-xs'
                        : 'bg-slate-100/80 dark:bg-slate-800/80 border-slate-200/80 dark:border-slate-700/80 text-slate-600 dark:text-slate-200 hover:bg-blue-50/90 dark:hover:bg-blue-950/50 hover:text-brand-700 dark:hover:text-blue-300 hover:border-brand-300/80 dark:hover:border-blue-800/70'
                    }`}
                    title={`Notifications ${unreadCount > 0 ? `(${unreadCount} unread)` : ''}`}
                    aria-label={`Notifications ${unreadCount > 0 ? `(${unreadCount} unread)` : ''}`}
                    aria-expanded={showNotifications}
                  >
                    <Bell className={`w-4 h-4 sm:w-[18px] sm:h-[18px] ${showNotifications ? 'stroke-[2.2px]' : ''}`} />
                    {unreadCount > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 bg-rose-600 text-white text-[9.5px] font-bold leading-none tabular-nums rounded-full ring-2 ring-white dark:ring-[#16191F] shadow-xs flex items-center justify-center pointer-events-none">
                        {unreadCount > 9 ? '9+' : unreadCount}
                      </span>
                    )}
                  </button>
                  <NotificationPanel
                    isOpen={showNotifications}
                    onClose={() => setShowNotifications(false)}
                    onNavigateTab={(tab) => {
                      setActiveTab(tab);
                      setShowNotifications(false);
                    }}
                  />
                </div>
              )}

              {/* Auth Profile / Login (Desktop) */}
              {isAuthenticated && user ? (
                <div className="hidden sm:flex items-center space-x-2 pl-2 border-l border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    data-tour="account-settings"
                    onClick={() => setActiveTab('account-settings')}
                    className="flex items-center space-x-2 flex-shrink-0 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer px-2 py-1 rounded-lg text-left"
                    title="Open Account & Profile Settings"
                  >
                    {(user.photoURL || (user as any).profile_photo) ? (
                      <img
                        src={user.photoURL || (user as any).profile_photo}
                        alt={user.full_name || user.displayName || user.name || user.username}
                        className="w-8 h-8 rounded-full border border-slate-300 dark:border-slate-600 object-cover bg-white dark:bg-slate-900"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-brand-600 text-white font-semibold text-xs flex items-center justify-center uppercase">
                        {(user.full_name || user.displayName || user.name || user.username || 'U')[0]}
                      </div>
                    )}
                    <div className="hidden sm:block text-left">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate max-w-[130px]">
                        {user.full_name || user.displayName || user.name || user.username}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300 font-medium capitalize truncate max-w-[130px] whitespace-nowrap">
                        {(user.role || 'User').replace(/_/g, ' ').toLowerCase()}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLogoutConfirm(true)}
                    className="hidden sm:flex px-3 h-[40px] flex-shrink-0 rounded-lg text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-transparent hover:border-rose-200 dark:hover:border-rose-800/50 transition-colors items-center space-x-1.5 cursor-pointer justify-center"
                    title="Sign Out"
                  >
                    <LogOut className="w-4 h-4" />
                    <span className="hidden sm:inline font-semibold text-xs">Sign Out</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="px-3 sm:px-4 h-9 sm:h-[40px] rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs transition-colors flex items-center space-x-1.5 cursor-pointer flex-shrink-0 touch-manipulation"
                >
                  <User className="w-4 h-4" />
                  <span className="hidden sm:inline">Portal Sign In</span>
                  <span className="sm:hidden">Sign In</span>
                </button>
              )}


            </div>

          </div>
        </div>
      </header>

      {/* Sign Out Confirmation Modal */}
      {showLogoutConfirm && (
        <Suspense fallback={null}>
          <SignOutConfirmModal
            isOpen={showLogoutConfirm}
            onClose={() => setShowLogoutConfirm(false)}
            onConfirm={logout}
            user={user}
          />
        </Suspense>
      )}

      {/* Sync Engine Status Top-Level Portal Modal */}
      {showSyncModal && (
        <Suspense fallback={null}>
          <SyncStatusModal
            isOpen={showSyncModal}
            onClose={() => setShowSyncModal(false)}
          />
        </Suspense>
      )}
    </>
  );
};
