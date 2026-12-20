import React, { useEffect, useRef, useState, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { LayoutDashboard, Users, BarChart3, CheckCircle2, FileSpreadsheet, Settings, ShieldAlert, Globe, Layers, Calendar, TrendingUp, Activity, Cpu, AlertOctagon, X, MessageSquare, Briefcase, User, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { CollegeLogo } from './CollegeLogo';
import { useScrollLock } from '../hooks/useScrollLock';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { prefetchRoute, prefetchRouteData } from '../utils/pagePrefetch';
import { triggerHaptic } from '../utils/haptics';
import { EXTRA_NAV_PAGES, isPageAllowedForUser } from '../utils/roleAccess';

const SignOutConfirmModal = lazy(() => import('./SignOutConfirmModal').then(m => ({ default: m.SignOutConfirmModal })));

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  isOpen: boolean;
  onClose: () => void;
}

interface NavItem {
  id: string;
  label: string;
  icon: React.ElementType;
  badge?: string;
  badgeColor?: 'amber' | 'emerald' | 'indigo' | 'purple' | 'rose';
  pulse?: boolean;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, setActiveTab, isOpen, onClose }) => {
  const { user, logout, isAuthenticated } = useAuth();
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const touchStartXRef = useRef(0);
  const touchStartYRef = useRef(0);
  const touchClosedRef = useRef(false);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const roleClean = (user?.role || '').trim().toLowerCase();
  const isPrincipalOrManagement = ['principal', 'management', 'director'].includes(roleClean);
  const isFaculty = ['staff', 'faculty', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes(roleClean);
  const isPlacement = ['placement coordinator', 'placement_coordinator', 'placement officer', 'placement_officer'].includes(roleClean);
  const isHOD = isPlacement || ['hod', 'department hod', 'department_hod'].includes(roleClean);
  const isAdmin = ['admin', 'administrator', 'super admin', 'super_admin'].includes(roleClean);

  useScrollLock(isOpen);
  useEscapeKey(onClose, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      activeItemRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [isOpen, activeTab]);

  // PRINCIPAL & MANAGEMENT: Institutional Command, All HODs oversight, Faculty actions, Master reports
  const executiveSections: NavSection[] = [
    {
      title: 'EXECUTIVE COMMAND',
      items: [
        { id: 'dashboard', label: 'Executive Dashboard', icon: LayoutDashboard, badge: 'CAMPUS', badgeColor: 'indigo' },
        { id: 'hod-command-center', label: 'Department Leadership', icon: Cpu, badge: 'ALL DEPTS', badgeColor: 'purple' },
        { id: 'faculty-action-center', label: 'Faculty & Staff Portal', icon: Activity, badge: 'STAFF', badgeColor: 'rose', pulse: true },
        { id: 'hr-candidate-finder', label: 'Placement Portal', icon: Briefcase, badge: 'HIRE', badgeColor: 'purple' },
        { id: 'growth', label: 'Growth Intelligence', icon: TrendingUp },
        { id: 'messages', label: 'Messages', icon: MessageSquare, badge: 'NEW', badgeColor: 'indigo' },
      ]
    },
    {
      title: 'ACADEMIC & CONTEST TRACKING',
      items: [
        { id: 'departments', label: 'Departments & Sections', icon: Layers },
        { id: 'weekly-contest', label: 'Weekly Contest Tracker', icon: Calendar, pulse: true, badge: 'LIVE', badgeColor: 'emerald' },
        { id: 'students', label: 'Student Leaderboard', icon: Users },
        { id: 'compare', label: 'Student Comparison', icon: BarChart3 },
        { id: 'quality', label: 'Data Quality Board', icon: CheckCircle2 },
        { id: 'data-issues', label: 'Student Data Issues', icon: AlertOctagon, badge: 'RECOVERY', badgeColor: 'rose' },
      ]
    },
    {
      title: 'INSTITUTIONAL OPERATIONS',
      items: [
        { id: 'system-health', label: 'Institutional Operations', icon: Activity, badge: 'PROD', badgeColor: 'emerald' },
        { id: 'reports', label: 'Executive Reports & Export', icon: FileSpreadsheet, badge: 'EXECUTIVE', badgeColor: 'emerald' },
        { id: 'public', label: 'Public Shareable View', icon: Globe },
        { id: 'account-settings', label: 'Account Settings', icon: User },
        ...(user?.allow_management_admin_settings
          ? [{ id: 'settings', label: 'Admin Settings', icon: Settings, badge: 'CONFIG' as const, badgeColor: 'purple' as const }]
          : []),
        ...(user?.allow_management_audit_access
          ? [{ id: 'audit', label: 'Audit Log', icon: ShieldAlert, badge: 'AUDIT' as const, badgeColor: 'rose' as const }]
          : []),
      ]
    }
  ];

  // FACULTY / STAFF MENTOR: Full Academic, Contest & Mentoring Access 
  const facultySections: NavSection[] = [
    {
      title: 'FACULTY & MENTOR PORTAL',
      items: [
        { id: 'dashboard', label: 'My Dashboard', icon: LayoutDashboard, badge: 'MENTOR', badgeColor: 'indigo' },
        { id: 'messages', label: 'Messages', icon: MessageSquare, badge: 'NEW', badgeColor: 'indigo' },
        { id: 'faculty-action-center', label: 'Faculty Portal', icon: Activity, badge: 'LIVE', badgeColor: 'rose', pulse: true },
        { id: 'hr-candidate-finder', label: 'Placement Portal', icon: Briefcase, badge: 'HIRE', badgeColor: 'purple' },
        { id: 'growth', label: 'Growth Intelligence', icon: TrendingUp },
      ]
    },
    {
      title: 'ACADEMIC & CONTEST TRACKING',
      items: [
        { id: 'departments', label: 'Departments & Sections', icon: Layers },
        { id: 'weekly-contest', label: 'Weekly Contest Tracker', icon: Calendar, pulse: true, badge: 'LIVE', badgeColor: 'emerald' },
        { id: 'students', label: 'Student Leaderboard', icon: Users },
        { id: 'compare', label: 'Student Comparison', icon: BarChart3 },
        { id: 'quality', label: 'Data Quality Board', icon: CheckCircle2 },
        { id: 'data-issues', label: 'Student Data Issues', icon: AlertOctagon, badge: 'RECOVERY', badgeColor: 'rose' },
      ]
    },
    {
      title: 'REPORTS & PREFERENCES',
      items: [
        { id: 'reports', label: 'Reports & Export', icon: FileSpreadsheet },
        { id: 'public', label: 'Public Shareable View', icon: Globe },
        { id: 'account-settings', label: 'Account Settings', icon: User },
      ]
    }
  ];

  // HOD / PLACEMENT COORDINATOR: Command center + faculty tools + mentee cohort access
  const hodSections: NavSection[] = [
    {
      title: isPlacement ? 'PLACEMENT & MENTORING' : 'EXECUTIVE INTELLIGENCE',
      items: [
        { id: 'dashboard', label: isPlacement ? 'Placement Command Center' : 'Department Leadership', icon: LayoutDashboard },
        ...(isPlacement
          ? [{ id: 'staff-dashboard', label: 'My Mentee Cohort', icon: Users, badge: 'MY STUDENTS' as const, badgeColor: 'emerald' as const }]
          : []),
        { id: 'messages', label: 'Messages', icon: MessageSquare, badge: 'NEW', badgeColor: 'indigo' },
        { id: 'hr-candidate-finder', label: 'Placement Portal (HR)', icon: Briefcase, badge: 'HIRE', badgeColor: 'purple' },
        { id: 'faculty-action-center', label: 'Faculty Portal', icon: Activity, badge: 'FACULTY', badgeColor: 'indigo' },
        { id: 'growth', label: 'Growth Intelligence', icon: TrendingUp },
      ]
    },
    {
      title: 'ACADEMIC & CONTEST TRACKING',
      items: [
        { id: 'departments', label: 'Departments & Sections', icon: Layers },
        { id: 'weekly-contest', label: 'Weekly Contest Tracker', icon: Calendar, pulse: true, badge: 'LIVE', badgeColor: 'emerald' },
        { id: 'students', label: 'Student Leaderboard', icon: Users },
        { id: 'compare', label: 'Student Comparison', icon: BarChart3 },
        { id: 'quality', label: 'Data Quality Board', icon: CheckCircle2 },
        { id: 'data-issues', label: 'Student Data Issues', icon: AlertOctagon, badge: 'RECOVERY', badgeColor: 'rose' },
      ]
    },
    {
      title: 'REPORTS & PREFERENCES',
      items: [
        { id: 'reports', label: 'Reports & Export', icon: FileSpreadsheet },
        { id: 'public', label: 'Public Shareable View', icon: Globe },
        { id: 'account-settings', label: 'Account Settings', icon: User },
      ]
    }
  ];

  // ADMIN / SUPER ADMIN: Full system access 
  const adminSections: NavSection[] = [
    {
      title: 'EXECUTIVE INTELLIGENCE',
      items: [
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'messages', label: 'Messages', icon: MessageSquare, badge: 'NEW', badgeColor: 'indigo' },
        { id: 'hod-command-center', label: 'Department Leadership', icon: Cpu, badge: 'HOD', badgeColor: 'purple' },
        { id: 'faculty-action-center', label: 'Faculty Portal', icon: Activity, badge: 'STAFF', badgeColor: 'indigo' },
        { id: 'hr-candidate-finder', label: 'Placement Portal', icon: Briefcase, badge: 'HIRE', badgeColor: 'purple' },
        { id: 'growth', label: 'Growth Intelligence', icon: TrendingUp },
      ]
    },
    {
      title: 'ACADEMIC & CONTEST TRACKING',
      items: [
        { id: 'departments', label: 'Departments & Sections', icon: Layers },
        { id: 'weekly-contest', label: 'Weekly Contest Tracker', icon: Calendar, pulse: true, badge: 'LIVE', badgeColor: 'emerald' },
        { id: 'students', label: 'Student Leaderboard', icon: Users },
        { id: 'compare', label: 'Student Comparison', icon: BarChart3 },
        { id: 'quality', label: 'Data Quality Board', icon: CheckCircle2 },
        { id: 'data-issues', label: 'Student Data Issues', icon: AlertOctagon, badge: 'RECOVERY', badgeColor: 'rose' },
      ]
    },
    {
      title: 'INSTITUTIONAL OPERATIONS',
      items: [
        { id: 'system-health', label: 'Institutional Operations', icon: Activity, badge: 'PROD', badgeColor: 'emerald' },
        { id: 'reports', label: 'Reports & Export', icon: FileSpreadsheet },
        { id: 'public', label: 'Public Shareable View', icon: Globe },
        { id: 'account-settings', label: 'Account Settings', icon: User },
        { id: 'settings', label: 'Admin Settings', icon: Settings },
        { id: 'audit', label: 'Audit Log', icon: ShieldAlert },
        ...(isAdmin
          ? [{ id: 'dev-studio', label: 'Developer Studio', icon: Cpu, badge: 'LIVE' as const, badgeColor: 'emerald' as const }]
          : []),
      ]
    }
  ];

  // STUDENT: Minimal access 
  const studentSections: NavSection[] = [
    {
      title: 'MY PORTAL',
      items: [
        { id: 'dashboard', label: 'My Dashboard', icon: LayoutDashboard },
        { id: 'messages', label: 'Messages', icon: MessageSquare, badge: 'NEW', badgeColor: 'indigo' },
        { id: 'public', label: 'Public Leaderboard', icon: Globe },
        { id: 'account-settings', label: 'Account Settings', icon: User },
      ]
    }
  ];

  const baseSections: NavSection[] = isAdmin
    ? adminSections
    : isPrincipalOrManagement
      ? executiveSections
      : isHOD
        ? hodSections
        : isFaculty
          ? facultySections
          : studentSections;

  const EXTRA_ICON_MAP: Record<string, React.ElementType> = {
    'hod-command-center': Cpu,
    'staff-dashboard': Users,
    'faculty-action-center': Activity,
    'hr-candidate-finder': Briefcase,
    growth: TrendingUp,
    messages: MessageSquare,
    departments: Layers,
    'weekly-contest': Calendar,
    'integrity-monitor': ShieldAlert,
    students: Users,
    compare: BarChart3,
    quality: CheckCircle2,
    'data-issues': AlertOctagon,
    reports: FileSpreadsheet,
    public: Globe,
    'system-health': Activity,
    audit: ShieldAlert,
    'ai-control': Cpu,
    settings: Settings,
    'dev-studio': Cpu,
  };

  const filteredSections: NavSection[] = baseSections
    .map((sec) => ({
      ...sec,
      items: sec.items.filter((item) => isPageAllowedForUser(user, item.id)),
    }))
    .filter((sec) => sec.items.length > 0);

  const existingIds = new Set(filteredSections.flatMap((s) => s.items.map((i) => i.id)));
  const extraEnabledItems: NavItem[] = Array.isArray(user?.allowed_pages)
    ? EXTRA_NAV_PAGES.filter((meta) => !existingIds.has(meta.id) && isPageAllowedForUser(user, meta.id)).map((meta) => ({
        id: meta.id,
        label: meta.label,
        icon: EXTRA_ICON_MAP[meta.id] || LayoutDashboard,
        badge: meta.badge,
        badgeColor: meta.badgeColor,
      }))
    : [];

  const sections: NavSection[] = extraEnabledItems.length > 0
    ? [...filteredSections, { title: 'ENABLED MODULES', items: extraEnabledItems }]
    : filteredSections;


  const isNavItemActive = (itemId: string) => {
    if (activeTab === itemId) return true;
    if (itemId === 'dashboard' && (activeTab === 'landing' || activeTab === '')) return true;
    if (itemId === 'hod-command-center' && (activeTab === 'hod' || activeTab === 'command-center')) return true;
    if (itemId === 'faculty-action-center' && activeTab === 'faculty') return true;
    if (itemId === 'weekly-contest' && activeTab === 'contests') return true;
    if (itemId === 'students' && (activeTab === 'roster' || activeTab === 'leaderboard')) return true;
    if (itemId === 'account-settings' && (activeTab === 'account' || activeTab === 'profile-settings')) return true;
    return false;
  };

  const getBadgeClasses = (badgeColor: NavItem['badgeColor'], isActive: boolean) => {
    if (isActive) return 'bg-white/20 text-white border-white/25';
    switch (badgeColor) {
      case 'rose':
        return 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60';
      case 'emerald':
        return 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60';
      case 'purple':
        return 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800/60';
      case 'amber':
        return 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60';
      case 'indigo':
      default:
        return 'bg-blue-50 dark:bg-blue-950/50 text-brand-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/60';
    }
  };

  const displayName = user?.full_name || user?.displayName || user?.name || user?.username || 'User';
  const displayRole = (user?.role || 'Member').replace(/_/g, ' ').toLowerCase();

  if (typeof document === 'undefined') return null;

  return (
    <>
      {createPortal(
        <AnimatePresence>
          {isOpen && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Navigation Menu"
              data-modal-active="true"
              className="fixed inset-0 z-[100000] flex overflow-hidden"
            >
              {/* Solid Scrim Backdrop */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="absolute inset-0 bg-slate-950/60 dark:bg-black/75"
                onClick={onClose}
              />

              {/* Full-Height Edge-Anchored Drawer */}
              <motion.aside
                initial={{ x: '-100%' }}
                animate={{ x: 0 }}
                exit={{ x: '-100%' }}
                transition={{ ease: [0.16, 1, 0.3, 1], duration: 0.2 }}
                style={{ willChange: 'transform' }}
                onTouchStart={(e) => {
                  touchStartXRef.current = e.touches[0].clientX;
                  touchStartYRef.current = e.touches[0].clientY;
                  touchClosedRef.current = false;
                }}
                onTouchMove={(e) => {
                  if (touchClosedRef.current) return;
                  const deltaX = touchStartXRef.current - e.touches[0].clientX;
                  const deltaY = Math.abs(touchStartYRef.current - e.touches[0].clientY);
                  if (deltaX > 28 && deltaX > deltaY * 0.8) {
                    touchClosedRef.current = true;
                    onClose();
                    triggerHaptic('light');
                  }
                }}
                onTouchEnd={(e) => {
                  if (touchClosedRef.current) return;
                  const deltaX = touchStartXRef.current - e.changedTouches[0].clientX;
                  const deltaY = Math.abs(touchStartYRef.current - e.changedTouches[0].clientY);
                  if (deltaX > 24 && deltaX > deltaY * 0.7) {
                    touchClosedRef.current = true;
                    onClose();
                    triggerHaptic('light');
                  }
                }}
                className="relative w-[84vw] max-w-[304px] h-full max-h-[100dvh] bg-white dark:bg-[#111827] pt-[max(0.75rem,env(safe-area-inset-top,0.75rem))] pb-[max(0.75rem,env(safe-area-inset-bottom,0.75rem))] flex flex-col overflow-hidden z-10 border-r border-slate-200 dark:border-slate-800 shadow-2xl rounded-r-2xl"
              >
                {/* Region 1: Fixed Header */}
                <div className="flex items-center justify-between gap-2 px-4 pb-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('dashboard');
                      onClose();
                    }}
                    className="flex items-center gap-2.5 py-1 px-1.5 -ml-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-left cursor-pointer min-w-0 flex-1"
                    aria-label="Return to Dashboard"
                  >
                    <div className="shrink-0">
                      <CollegeLogo size={32} className="w-8 h-8" />
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="text-[14.5px] font-bold text-slate-900 dark:text-white tracking-tight leading-snug font-display truncate">
                        LeetCode <span className="text-brand-600 dark:text-brand-400">Tracker</span>
                      </span>
                      <span className="text-[10px] font-bold tracking-wider text-brand-600 dark:text-brand-400 uppercase truncate mt-0.5">
                        Institutional Platform
                      </span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 hover:text-slate-900 hover:bg-slate-200 dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-700 cursor-pointer w-9 h-9 flex items-center justify-center transition-colors shrink-0 border border-slate-200 dark:border-slate-700"
                    aria-label="Close Navigation Menu"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Region 2: Scrollable Menu */}
                <div
                  className="flex-1 min-h-0 overflow-y-auto px-3.5 pt-3 pb-4 space-y-4 touch-pan-y [scrollbar-width:thin]"
                  style={{
                    WebkitOverflowScrolling: 'touch',
                    overscrollBehaviorY: 'contain'
                  }}
                >
                  {sections.map((section, sIdx) => (
                    <div key={section.title} className={`space-y-1 ${sIdx > 0 ? 'pt-3 border-t border-slate-200/80 dark:border-slate-800' : ''}`}>
                      <div className="px-2 pb-1 select-none">
                        <span className="text-[11px] font-bold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
                          {section.title}
                        </span>
                      </div>

                      <nav className="space-y-1">
                        {section.items.map((item) => {
                          const Icon = item.icon;
                          const isActive = isNavItemActive(item.id);
                          const badgeCls = getBadgeClasses(item.badgeColor, isActive);
                          return (
                            <button
                              key={item.id}
                              ref={isActive ? activeItemRef : undefined}
                              type="button"
                              aria-current={isActive ? 'page' : undefined}
                              onMouseEnter={() => { prefetchRoute(item.id); prefetchRouteData(item.id); }}
                              onTouchStart={() => { prefetchRoute(item.id); prefetchRouteData(item.id); }}
                              onClick={() => {
                                setActiveTab(item.id);
                                if (window.innerWidth < 1024) onClose();
                              }}
                              className={`relative w-full min-h-[40px] flex items-center justify-between px-2.5 py-2 rounded-xl text-left cursor-pointer select-none transition-colors ${isActive
                                ? 'bg-brand-600 text-white font-semibold shadow-sm'
                                : 'text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/80'
                                }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0 flex-1 pr-1.5">
                                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500 dark:text-slate-400'}`} />
                                <span className="text-[13.5px] tracking-tight leading-tight truncate">
                                  {item.label}
                                </span>
                              </div>

                              {item.badge && (
                                <span className={`px-1.5 py-0.5 text-[10px] font-bold tracking-wide rounded-md shrink-0 inline-flex items-center gap-1 border ${badgeCls}`}>
                                  {item.pulse && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0" />
                                  )}
                                  <span>{item.badge}</span>
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </nav>
                    </div>
                  ))}
                </div>

                {/* Region 3: Pinned Account & Session Footer */}
                <div className="shrink-0 relative z-10 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3.5 pt-2.5 space-y-2">
                  {isAuthenticated && user && (
                    <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('account-settings');
                          if (window.innerWidth < 1024) onClose();
                        }}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left rounded-lg cursor-pointer hover:opacity-90 transition-opacity"
                        title="Open Account Settings"
                      >
                        {(user.photoURL || user.profile_photo) ? (
                          <img
                            src={user.photoURL || user.profile_photo || ''}
                            alt={displayName}
                            className="w-8 h-8 rounded-full border border-slate-300 dark:border-slate-600 object-cover shrink-0 bg-white dark:bg-slate-900"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-brand-600 text-white font-bold text-xs flex items-center justify-center uppercase shrink-0">
                            {displayName[0]}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate leading-tight">
                            {displayName}
                          </div>
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 capitalize truncate">
                            {displayRole}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowLogoutConfirm(true)}
                        className="p-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 border border-transparent hover:border-rose-200 dark:hover:border-rose-800/50 transition-colors cursor-pointer shrink-0 w-8 h-8 flex items-center justify-center"
                        title="Sign Out"
                        aria-label="Sign Out"
                      >
                        <LogOut className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  <div className="px-3 py-2 rounded-xl bg-slate-900 dark:bg-slate-950/90 text-white border border-emerald-500/25 text-xs space-y-1 cursor-default">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Calendar className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="text-white text-[11px] font-bold tracking-wide truncate">Sunday Session Window</span>
                      </div>
                    </div>
                    <p className="text-[10.5px] text-slate-300 leading-snug font-medium">
                      <b className="text-emerald-400 font-bold">08:00 AM – 09:30 AM IST</b> · Live sync
                    </p>
                    <p className="text-[9.5px] text-white font-medium tracking-wide truncate pt-0.5 border-t border-slate-800/80">
                      Nandha Engineering College · Erode
                    </p>
                  </div>
                </div>
              </motion.aside>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {showLogoutConfirm && (
        <Suspense fallback={null}>
          <SignOutConfirmModal
            isOpen={showLogoutConfirm}
            onClose={() => setShowLogoutConfirm(false)}
            onConfirm={() => {
              setShowLogoutConfirm(false);
              onClose();
              logout();
            }}
            user={user}
          />
        </Suspense>
      )}
    </>
  );
};

export default Sidebar;
