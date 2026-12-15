import React from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { LayoutDashboard, Users, BarChart3, CheckCircle2, FileSpreadsheet, Settings, ShieldAlert, Globe, Layers, Calendar, Clock, TrendingUp, Activity, ChevronRight, Cpu, Compass, AlertOctagon, Download, Radio, X, MessageSquare, Brain, Briefcase, User, Smartphone, ShieldCheck, QrCode } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { CollegeLogo } from './CollegeLogo';
import { getApiUrl } from '../services/api';
import { isAdminOtpVerified } from '../utils/adminOtpAuth';
import { useScrollLock } from '../hooks/useScrollLock';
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
  const roleClean = (user?.role || '').trim().toLowerCase();
  const isPrincipalOrManagement = ['principal', 'management', 'director'].includes(roleClean);
  const isFaculty = ['staff', 'faculty', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes(roleClean);
  const isPlacement = ['placement coordinator', 'placement_coordinator', 'placement officer', 'placement_officer'].includes(roleClean);
  const isHOD = isPlacement || ['hod', 'department hod', 'department_hod'].includes(roleClean);
  const isAdmin = ['admin', 'administrator', 'super admin', 'super_admin'].includes(roleClean);
  const isStudent = roleClean === 'student';

  useScrollLock(isOpen && typeof window !== 'undefined' && window.innerWidth < 1024);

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
          {/* Backdrop (high performance, GPU friendly) */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 bg-slate-950/65 dark:bg-black/75 backdrop-blur-xs"
            onClick={onClose}
          />

          {/* Drawer with Native Ultra-Smooth 120fps Touch-Aware Navigation */}
          <motion.div
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ ease: [0.16, 1, 0.3, 1], duration: 0.22 }}
            style={{ willChange: 'transform' }}
            onTouchStart={(e) => {
              touchStartXRef.current = e.touches[0].clientX;
              touchStartYRef.current = e.touches[0].clientY;
            }}
            onTouchMove={(e) => {
              const deltaX = touchStartXRef.current - e.touches[0].clientX;
              const deltaY = Math.abs(touchStartYRef.current - e.touches[0].clientY);
              if (deltaX > 20 && deltaX > deltaY * 0.6) {
                onClose();
                triggerHaptic('light');
              }
            }}
            onTouchEnd={(e) => {
              const deltaX = touchStartXRef.current - e.changedTouches[0].clientX;
              const deltaY = Math.abs(touchStartYRef.current - e.changedTouches[0].clientY);
              if (deltaX > 15 && deltaX > deltaY * 0.5) {
                onClose();
                triggerHaptic('light');
              }
            }}
            className="relative w-[80vw] max-w-[288px] sm:max-w-[304px] h-full shadow-2xl bg-white dark:bg-gradient-to-b dark:from-[#0b1020] dark:via-[#070b14] dark:to-[#04060d] pt-[max(0.75rem,env(safe-area-inset-top,0.75rem))] pb-[max(0.75rem,env(safe-area-inset-bottom,0.75rem))] px-3.5 sm:px-4 flex flex-col justify-between overflow-hidden z-10 border-r border-slate-200/80 dark:border-white/[0.08]"
          >
            {/* Dark Mode Ambient Brand Glow */}
            <div className="hidden dark:block pointer-events-none absolute -top-20 -left-16 w-56 h-56 rounded-full bg-indigo-500/15 blur-3xl" />
            <div className="hidden dark:block pointer-events-none absolute bottom-12 -right-20 w-48 h-48 rounded-full bg-violet-500/10 blur-3xl" />

            {/* Region 1: Fixed Header with clean breathing room */}
            <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-white/[0.07] shrink-0 mb-1.5 relative z-10">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('dashboard');
                  onClose();
                }}
                className="flex items-center gap-2.5 py-1 px-1.5 -ml-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-white/[0.05] active:scale-[0.98] transition-all text-left cursor-pointer min-w-0 flex-1 group"
                aria-label="Return to Institutional Dashboard"
              >
                <div className="shrink-0 transition-transform group-hover:scale-105">
                  <CollegeLogo size={32} className="w-8 h-8" />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-[11.5px] sm:text-[13px] font-extrabold text-slate-900 dark:text-white uppercase tracking-wider truncate leading-tight group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors font-display">
                    Nandha LeetCode Tracker
                  </span>
                  <span className="text-[9.5px] sm:text-[10.5px] font-bold tracking-wider text-brand-600 dark:text-indigo-400 uppercase truncate mt-0.5">
                    Institutional Platform
                  </span>
                </div>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-xl bg-slate-100/70 dark:bg-white/[0.06] text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:text-white dark:hover:bg-white/[0.12] cursor-pointer min-w-[34px] min-h-[34px] flex items-center justify-center transition-all shrink-0 active:scale-95 border border-slate-200/70 dark:border-white/[0.09]"
                aria-label="Close Navigation Menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Region 2: Independently Scrollable Menu with Clean Micro-Spacing & Hidden Scrollbar */}
            <div
              className="space-y-3 overflow-y-auto pr-0.5 flex-1 min-h-0 pt-1 pb-4 relative z-10 touch-pan-y [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              style={{
                WebkitOverflowScrolling: 'touch',
                overscrollBehaviorY: 'contain'
              }}
            >
              {sections.map((section, sIdx) => (
                <div key={sIdx} className={`space-y-1 ${sIdx > 0 ? 'pt-2 border-t border-slate-100/90 dark:border-white/[0.05]' : ''}`}>
                  {/* Clean Section Header */}
                  <div className="px-2 pt-1 pb-1 flex items-center justify-between select-none">
                    <span className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400/80 uppercase tracking-[0.12em]">
                      {section.title}
                    </span>
                  </div>

                  <nav className="space-y-1">
                    {section.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => { prefetchRoute(item.id); prefetchRouteData(item.id); }}
                          onTouchStart={() => { prefetchRoute(item.id); prefetchRouteData(item.id); }}
                          onClick={() => {
                            if (item.id === 'ai-copilot') {
                              window.dispatchEvent(new CustomEvent('open_ai_widget'));
                              if (window.innerWidth < 1024) onClose();
                              return;
                            }
                            setActiveTab(item.id);
                            if (window.innerWidth < 1024) onClose();
                          }}
                          className={`relative w-full min-h-[40px] flex items-center justify-between px-2.5 py-2 rounded-xl text-left cursor-pointer select-none transition-all duration-150 group active:scale-[0.98] ${isActive
                            ? 'bg-gradient-to-r from-brand-600 via-indigo-600 to-violet-600 text-white font-bold shadow-[0_6px_18px_-4px_rgba(79,70,229,0.55)] ring-1 ring-white/20'
                            : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.05] border border-transparent dark:hover:border-white/[0.06]'
                            }`}
                        >
                          {/* Left Icon + Label */}
                          <div className="flex items-center gap-2.5 min-w-0 flex-1 pr-1 relative z-10">
                            <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors ${isActive
                              ? 'bg-white/20 text-white shadow-inner'
                              : 'bg-slate-100 dark:bg-white/[0.05] text-slate-500 dark:text-slate-400 group-hover:text-brand-600 dark:group-hover:text-indigo-300 group-hover:bg-brand-50 dark:group-hover:bg-indigo-500/15'
                              }`}>
                              <Icon className="w-3.5 h-3.5 shrink-0" />
                            </div>
                            <span className={`text-[12.5px] tracking-tight leading-tight whitespace-nowrap truncate transition-colors ${isActive ? 'font-bold text-white' : 'font-semibold'
                              }`}>
                              {item.label}
                            </span>
                          </div>

                          {/* Badges & Consistent Right-Aligned Arrow */}
                          <div className="flex items-center space-x-1.5 shrink-0 ml-auto relative z-10">
                            {item.badge && (
                              <span className={`px-1.5 py-0.5 text-[8.5px] font-bold rounded-md uppercase tracking-wider transition-all duration-150 shrink-0 inline-flex items-center gap-1 border ${isActive
                                ? 'bg-white/20 text-white border-white/25 font-bold'
                                : item.badgeColor === 'purple'
                                  ? 'bg-purple-500/12 text-purple-700 dark:text-purple-300 border-purple-500/20 dark:border-purple-400/25'
                                  : item.badgeColor === 'indigo'
                                    ? 'bg-brand-500/12 text-brand-700 dark:text-indigo-300 border-brand-500/20 dark:border-indigo-400/25'
                                    : item.badgeColor === 'rose'
                                      ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/20 dark:border-rose-400/25'
                                      : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/20 dark:border-emerald-400/25'
                                }`}>
                                {item.pulse && (
                                  <span className="flex h-1.5 w-1.5 relative">
                                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-current opacity-75" />
                                    <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-current" />
                                  </span>
                                )}
                                <span>{item.badge}</span>
                              </span>
                            )}

                            <ChevronRight className={`w-3.5 h-3.5 shrink-0 transition-all duration-150 ${isActive
                              ? 'text-white opacity-100 translate-x-0.5'
                              : 'opacity-0 group-hover:opacity-70 group-hover:translate-x-0.5 text-slate-500 dark:text-slate-300'
                              }`} />
                          </div>
                        </button>
                      );
                    })}
                  </nav>
                </div>
              ))}


            </div>

            {/* Region 3: Static Sunday Session Window Card (Pinned at bottom, never scrolls) */}
            <div className="shrink-0 relative z-10 border-t border-slate-200/80 dark:border-white/[0.08] pt-2.5 mt-auto">
              <div className="p-3 rounded-2xl bg-slate-900 dark:bg-white/[0.04] text-white border border-slate-800 dark:border-white/[0.09] shadow-sm text-xs space-y-1.5 relative overflow-hidden group cursor-default">
                <div className="absolute top-0 right-0 -mt-4 -mr-4 w-16 h-16 bg-indigo-500/15 rounded-full blur-xl pointer-events-none" />
                <div className="flex items-center justify-between gap-2 relative z-10">
                  <div className="flex items-center space-x-2">
                    <Calendar className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    <span className="text-white text-[11px] font-bold tracking-wide">Sunday Session Window</span>
                  </div>
                  <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)] shrink-0" />
                </div>
                <p className="text-[10.5px] text-slate-300 leading-snug font-medium relative z-10">
                  Official Window: <b className="text-indigo-300 font-bold">08:00 AM – 09:30 AM IST</b>.<br />
                  Continuous tracking &amp; live sync.
                </p>
                <div className="pt-1.5 border-t border-white/[0.08] relative z-10">
                  <p className="text-[9.5px] text-slate-400 font-medium tracking-wide">
                    Nandha Engineering College &bull; Erode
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
