import React from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { LayoutDashboard, Users, BarChart3, CheckCircle2, FileSpreadsheet, Settings, ShieldAlert, Globe, Layers, Calendar, TrendingUp, Activity, Cpu, AlertOctagon, X, MessageSquare, Briefcase, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { CollegeLogo } from './CollegeLogo';
import { useScrollLock } from '../hooks/useScrollLock';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { prefetchRoute, prefetchRouteData } from '../utils/pagePrefetch';
import { triggerHaptic } from '../utils/haptics';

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
  const { user } = useAuth();
  const touchStartXRef = React.useRef(0);
  const touchStartYRef = React.useRef(0);
  const touchClosedRef = React.useRef(false);
  const roleClean = (user?.role || '').trim().toLowerCase();
  const isPrincipalOrManagement = ['principal', 'management', 'director'].includes(roleClean);
  const isFaculty = ['staff', 'faculty', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes(roleClean);
  const isPlacement = ['placement coordinator', 'placement_coordinator', 'placement officer', 'placement_officer'].includes(roleClean);
  const isHOD = isPlacement || ['hod', 'department hod', 'department_hod'].includes(roleClean);
  const isAdmin = ['admin', 'administrator', 'super admin', 'super_admin'].includes(roleClean);

  useScrollLock(isOpen);
  useEscapeKey(onClose, isOpen);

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

  const sections: NavSection[] = isAdmin
    ? adminSections
    : isPrincipalOrManagement
      ? executiveSections
      : isHOD
        ? hodSections
        : isFaculty
          ? facultySections
          : studentSections;


  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Navigation Menu"
          data-modal-active="true"
          className="fixed inset-0 z-[100000] flex"
        >
          {/* Solid Scrim Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 bg-slate-950/65 dark:bg-black/75"
            onClick={onClose}
          />

          {/* Drawer */}
          <motion.div
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ ease: [0.16, 1, 0.3, 1], duration: 0.18 }}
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
            className="relative w-[82vw] max-w-[296px] h-full bg-white dark:bg-[#111827] pt-[max(0.75rem,env(safe-area-inset-top,0.75rem))] pb-[max(0.75rem,env(safe-area-inset-bottom,0.75rem))] px-4 flex flex-col justify-between overflow-hidden z-10 border-r border-slate-200 dark:border-slate-800 shadow-lg"
          >
            {/* Region 1: Fixed Header */}
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800 shrink-0 mb-2">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('dashboard');
                  onClose();
                }}
                className="flex items-center gap-2.5 py-1 px-1.5 -ml-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-left cursor-pointer min-w-0 flex-1"
                aria-label="Return to Dashboard"
              >
                <div className="shrink-0">
                  <CollegeLogo size={32} className="w-8 h-8" />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-sm font-bold text-slate-900 dark:text-white tracking-tight leading-snug font-display truncate">
                    LeetCode <span className="text-brand-600 dark:text-brand-400">Tracker</span>
                  </span>
                  <span className="text-[10.5px] font-bold tracking-wider text-brand-600 dark:text-brand-400 uppercase truncate mt-0.5">
                    Institutional Platform
                  </span>
                </div>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 hover:text-slate-900 hover:bg-slate-200 dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-700 cursor-pointer min-w-[40px] min-h-[40px] flex items-center justify-center transition-colors shrink-0 border border-slate-200 dark:border-slate-700"
                aria-label="Close Navigation Menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Region 2: Scrollable Menu */}
            <div
              className="space-y-4 overflow-y-auto pr-0.5 flex-1 min-h-0 pt-1 pb-4 touch-pan-y [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              style={{
                WebkitOverflowScrolling: 'touch',
                overscrollBehaviorY: 'contain'
              }}
            >
              {sections.map((section, sIdx) => (
                <div key={section.title} className={`space-y-1 ${sIdx > 0 ? 'pt-3 border-t border-slate-200 dark:border-slate-800' : ''}`}>
                  <div className="px-2 pb-1 select-none">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {section.title}
                    </span>
                  </div>

                  <nav className="space-y-1">
                    {section.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      const badgeCls = isActive
                        ? 'bg-white/20 text-white border-white/25'
                        : item.badgeColor === 'rose'
                          ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60'
                          : item.badgeColor === 'emerald'
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                            : 'bg-blue-50 dark:bg-blue-950/50 text-brand-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/60';
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-current={isActive ? 'page' : undefined}
                          onMouseEnter={() => { prefetchRoute(item.id); prefetchRouteData(item.id); }}
                          onTouchStart={() => { prefetchRoute(item.id); prefetchRouteData(item.id); }}
                          onClick={() => {
                            setActiveTab(item.id);
                            if (window.innerWidth < 1024) onClose();
                          }}
                          className={`relative w-full min-h-[40px] flex items-center justify-between px-2.5 py-2 rounded-lg text-left cursor-pointer select-none transition-colors ${isActive
                            ? 'bg-brand-600 text-white font-semibold'
                            : 'text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1 pr-1">
                            <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500 dark:text-slate-400'}`} />
                            <span className="text-sm tracking-tight leading-tight truncate">
                              {item.label}
                            </span>
                          </div>

                          {item.badge && (
                            <span className={`px-2 py-0.5 text-[11px] font-semibold rounded-md shrink-0 inline-flex items-center border ${badgeCls}`}>
                              {item.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </nav>
                </div>
              ))}
            </div>

            {/* Region 3: Sunday Session Window Card (Pinned at bottom) */}
            <div className="shrink-0 relative z-10 border-t border-slate-200/80 dark:border-white/[0.08] pt-2 mt-auto">
              <div className="p-2.5 rounded-xl bg-slate-900/95 dark:bg-navy-900/90 text-white border border-emerald-500/25 shadow-xs text-xs space-y-1 relative overflow-hidden cursor-default">
                <div className="flex items-center space-x-2 relative z-10">
                  <Calendar className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="text-white text-[11px] font-bold tracking-wide">Sunday Session Window</span>
                </div>
                <p className="text-[10px] text-slate-300 leading-snug font-medium relative z-10">
                  Official Window: <b className="text-emerald-400 font-bold">08:00 AM – 09:30 AM IST</b>.<br />
                  Continuous tracking &amp; live sync.
                </p>
                <div className="pt-1 border-t border-slate-800/80 relative z-10">
                  <p className="text-[9px] text-slate-400 font-medium tracking-wide truncate">
                    Nandha Engineering College | Erode
                  </p>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export default Sidebar;
