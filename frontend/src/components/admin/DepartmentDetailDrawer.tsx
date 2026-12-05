import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, Building2, Users, Activity, TrendingUp, TrendingDown, Minus,
  AlertCircle, CheckCircle, Code, Mail, GraduationCap,
  ChevronDown, ChevronUp, Search, Trophy, Target, Copy, Check,
  ExternalLink, AlertTriangle, Sparkles, ArrowUpDown
} from 'lucide-react';
import { SwipeHandle } from '../SwipeHandle';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useScrollLock } from '../../hooks/useScrollLock';
import { copyToClipboard } from '../../utils/clipboard';
import {
  getDepartmentIntelligenceDetails,
  DepartmentIntelligenceDetails,
  DepartmentStaffItem,
  DepartmentStaffStudent,
  DeptBenchmark
} from '../../services/commandCenterService';

type StaffFilterMode = 'all' | 'followup' | 'star';
type StaffSortMode = 'assigned' | 'attention' | 'avg_solved' | 'contest';
type MenteeFilterMode = 'all' | 'zero' | 'missed_contest' | 'at_risk' | 'target_10';
type MenteeSortMode = 'solved_desc' | 'solved_asc' | 'rating_desc' | 'reg_no';

interface DepartmentDetailDrawerProps {
  department: DeptBenchmark | null;
  onClose: () => void;
}

const resolveDepartmentHODName = (deptCode?: string, rawName?: string, _deptName?: string) => {
  // Genuine assigned HOD user returned by backend from database
  const raw = (rawName || '').trim();
  if (raw && !raw.startsWith('HOD -') && !raw.startsWith('HOD (')) {
    return raw;
  }
  return deptCode ? `HOD (${deptCode})` : 'Head of Department';
};

const resolveDepartmentHODEmail = (deptCode?: string, rawEmail?: string, _deptName?: string) => {
  // Genuine assigned HOD email returned by backend from database
  const raw = (rawEmail || '').trim();
  if (raw && !raw.includes('example.com')) {
    return raw;
  }
  return deptCode ? `hod.${deptCode.toLowerCase()}@nandhaengg.org` : 'hod@nandhaengg.org';
};

export const DepartmentDetailDrawer: React.FC<DepartmentDetailDrawerProps> = ({ department, onClose }) => {
  useEscapeKey(onClose, Boolean(department));
  useScrollLock(Boolean(department));
  const [loading, setLoading] = useState(false);
  const [details, setDetails] = useState<DepartmentIntelligenceDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'staff' | 'top' | 'risk'>('staff');
  const [expandedStaffId, setExpandedStaffId] = useState<number | null>(null);
  const [staffSearch, setStaffSearch] = useState<string>('');
  const [staffFilter, setStaffFilter] = useState<StaffFilterMode>('all');
  const [staffSort, setStaffSort] = useState<StaffSortMode>('assigned');

  useEffect(() => {
    if (department?.department_id) {
      setExpandedStaffId(null);
      setStaffSearch('');
      setStaffFilter('all');
      loadDetails(department.department_id);
    } else {
      setDetails(null);
    }
  }, [department?.department_id]);

  const loadDetails = async (id: number) => {
    setLoading(true);
    setError(null);
    try {
      const data = await getDepartmentIntelligenceDetails(id);
      setDetails(data);
    } catch (err: any) {
      setError(err.message || 'Failed to load department intelligence');
    } finally {
      setLoading(false);
    }
  };

  // Staff list directly from database details
  const staffList = useMemo(() => {
    return details?.staff_list || [];
  }, [details?.staff_list]);

  const staffCounts = useMemo(() => {
    let followup = 0;
    let star = 0;
    for (const s of staffList) {
      const assigned = s.assigned_count || 0;
      const inactive = s.inactive_students ?? Math.max(0, assigned - (s.active_students || 0));
      const atRisk = s.at_risk_count || 0;
      if (assigned > 0 && (inactive > 0 || atRisk > 0)) followup += 1;
      if (assigned > 0 && s.completion_rate >= 100) star += 1;
    }
    return { all: staffList.length, followup, star };
  }, [staffList]);

  const filteredStaff = useMemo(() => {
    if (!staffList.length) return [];
    const q = staffSearch.trim().toLowerCase();

    const filtered = staffList.filter(s => {
      const assigned = s.assigned_count || 0;
      const inactive = s.inactive_students ?? Math.max(0, assigned - (s.active_students || 0));
      const atRisk = s.at_risk_count || 0;

      if (staffFilter === 'followup' && !(assigned > 0 && (inactive > 0 || atRisk > 0))) return false;
      if (staffFilter === 'star' && !(assigned > 0 && s.completion_rate >= 100)) return false;

      if (!q) return true;
      const matchesMentor =
        s.name.toLowerCase().includes(q) ||
        s.username.toLowerCase().includes(q) ||
        (s.email && s.email.toLowerCase().includes(q));
      if (matchesMentor) return true;

      // Allow searching by an assigned student's name or reg_no to locate their mentor
      return Boolean(
        s.students?.some(
          st =>
            st.name.toLowerCase().includes(q) ||
            st.reg_no.toLowerCase().includes(q) ||
            (st.leetcode_username && st.leetcode_username.toLowerCase().includes(q))
        )
      );
    });

    return [...filtered].sort((a, b) => {
      if (staffSort === 'attention') {
        const aNeed = (a.inactive_students ?? Math.max(0, a.assigned_count - a.active_students)) + (a.at_risk_count || 0);
        const bNeed = (b.inactive_students ?? Math.max(0, b.assigned_count - b.active_students)) + (b.at_risk_count || 0);
        if (bNeed !== aNeed) return bNeed - aNeed;
        return (a.completion_rate || 0) - (b.completion_rate || 0);
      }
      if (staffSort === 'avg_solved') {
        return (b.avg_solved || 0) - (a.avg_solved || 0);
      }
      if (staffSort === 'contest') {
        return (b.sunday_contest_turnout_pct || 0) - (a.sunday_contest_turnout_pct || 0);
      }
      if ((b.assigned_count || 0) !== (a.assigned_count || 0)) {
        return (b.assigned_count || 0) - (a.assigned_count || 0);
      }
      return (b.completion_rate || 0) - (a.completion_rate || 0);
    });
  }, [staffList, staffSearch, staffFilter, staffSort]);

  const resolvedRank = useMemo(() => {
    if (details?.department?.rank && Number(details.department.rank) > 0) return details.department.rank;
    if (department?.rank && Number(department.rank) > 0) return department.rank;
    return '-';
  }, [details?.department?.rank, department?.rank]);

  const resolvedTotalDepts = useMemo(() => {
    return details?.department?.total_departments || null;
  }, [details?.department?.total_departments]);

  const resolvedStudentCount = useMemo(() => {
    if (details?.department?.total_students && Number(details.department.total_students) > 0) {
      return details.department.total_students;
    }
    if (department?.student_count && Number(department.student_count) > 0) return department.student_count;
    if (staffList.length > 0) {
      const assigned = staffList.reduce((acc, s) => acc + (s.assigned_count || 0), 0);
      if (assigned > 0) return assigned;
    }
    return 0;
  }, [details?.department?.total_students, department?.student_count, staffList]);

  const resolvedActiveCount = useMemo(() => {
    if (typeof details?.department?.active_count === 'number' && details.department.active_count >= 0) {
      return details.department.active_count;
    }
    if (department?.active_count && Number(department.active_count) > 0) return department.active_count;
    return 0;
  }, [details?.department?.active_count, department?.active_count]);

  const resolvedCompletion = useMemo(() => {
    if (typeof details?.department?.completion_rate === 'number') return details.department.completion_rate;
    if (department?.completion_rate && Number(department.completion_rate) > 0) return department.completion_rate;
    if (staffList.length > 0) {
      const sum = staffList.reduce((acc, s) => acc + (s.completion_rate || 0), 0);
      return Math.round((sum / staffList.length) * 10) / 10;
    }
    return 0;
  }, [details?.department?.completion_rate, department?.completion_rate, staffList]);

  const resolvedEngagement = useMemo(() => {
    if (details?.department?.total_students && details.department.total_students > 0 && typeof details.department.active_count === 'number') {
      return `${Math.round((details.department.active_count / details.department.total_students) * 100)}%`;
    }
    if (department?.coding_engagement && department.coding_engagement !== 'N/A') {
      return department.coding_engagement;
    }
    if (resolvedStudentCount <= 0) return '0%';
    return `${Math.round((resolvedActiveCount / resolvedStudentCount) * 100)}%`;
  }, [details?.department, department?.coding_engagement, resolvedStudentCount, resolvedActiveCount]);

  const resolvedEngagementPct = useMemo(() => {
    const parsed = parseFloat(String(resolvedEngagement).replace('%', ''));
    return Number.isFinite(parsed) ? Math.min(100, Math.max(0, parsed)) : 0;
  }, [resolvedEngagement]);

  const resolvedAvgSolved = useMemo(() => {
    if (typeof details?.department?.avg_solved === 'number' && details.department.avg_solved > 0) {
      return details.department.avg_solved;
    }
    if (department?.avg_solved && Number(department.avg_solved) > 0) return department.avg_solved;
    if (staffList && staffList.length > 0) {
      const tot = staffList.reduce((acc, s) => acc + (s.total_solved || 0), 0);
      const assigned = staffList.reduce((acc, s) => acc + (s.assigned_count || 0), 0);
      if (assigned > 0) return Math.round(tot / assigned);
    }
    return 0;
  }, [details?.department?.avg_solved, department?.avg_solved, staffList]);

  const resolvedHealthStatus = useMemo(() => {
    const raw = details?.department?.health_status || department?.health_status;
    if (raw) return raw;
    if (resolvedCompletion >= 85) return 'Excellent';
    if (resolvedCompletion >= 70) return 'Healthy';
    if (resolvedCompletion >= 50) return 'Needs Attention';
    return 'Critical';
  }, [details?.department?.health_status, department?.health_status, resolvedCompletion]);

  if (!department || typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      <div
        role="dialog"
        aria-modal="true"
        data-drawer="department-detail"
        className="fixed inset-0 z-[999999] flex items-end sm:items-stretch justify-center sm:justify-end p-0 bg-slate-950/60 dark:bg-black/75 backdrop-blur-xs overflow-hidden max-w-full w-full no-drawer-swipe touch-pan-y overscroll-x-none"
        style={{ touchAction: 'pan-y', overscrollBehaviorX: 'none' }}
        onClick={(e) => e.target === e.currentTarget && onClose()}
      >
        <motion.div
          role="document"
          initial={{ y: '100%', opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '100%', opacity: 0 }}
          transition={{ type: 'spring', damping: 25, stiffness: 200 }}
          className="relative w-full max-w-full sm:max-w-2xl lg:max-w-3xl bg-white dark:bg-navy-950 h-[92vh] sm:h-full shadow-2xl flex flex-col sm:border-l border-slate-200 dark:border-navy-700 rounded-t-3xl sm:rounded-none overflow-x-hidden overflow-y-hidden no-drawer-swipe touch-pan-y overscroll-x-none"
          style={{ touchAction: 'pan-y', overscrollBehaviorX: 'none' }}
        >
          {/* Header */}
          <div className="relative p-3.5 sm:p-6 border-b border-indigo-200/50 dark:border-indigo-900/50 flex flex-col bg-gradient-to-br from-indigo-50 via-white to-purple-50 dark:from-navy-900 dark:via-navy-950 dark:to-indigo-950 overflow-hidden shrink-0 rounded-t-3xl sm:rounded-none">
            {/* Mobile indicator */}
            <SwipeHandle onClose={onClose} className="pt-1 pb-1 relative z-20" pillClassName="bg-indigo-300 dark:bg-indigo-700 hover:bg-indigo-400" />

            <div className="flex items-start justify-between w-full gap-2">
              {/* Background elements */}
              <div className="absolute -top-10 -right-10 w-40 h-40 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
              <div className="absolute -bottom-10 left-10 w-40 h-40 bg-purple-500/10 rounded-full blur-3xl pointer-events-none" />

              <div className="flex items-start gap-2.5 sm:gap-4 relative z-10 flex-1 min-w-0 pr-1">
                <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white flex items-center justify-center shadow-lg shadow-indigo-500/20 shrink-0">
                  <Building2 size={24} className="sm:hidden" />
                  <Building2 size={28} className="hidden sm:block" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg sm:text-2xl font-display font-black leading-tight break-words bg-clip-text text-transparent bg-gradient-to-r from-indigo-700 to-purple-700 dark:from-indigo-300 dark:to-purple-300">
                      {department.department_name}
                    </h2>
                    <span className="px-2.5 py-1 text-[10px] font-black font-mono rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/50 shadow-sm shrink-0">
                      {department.department_code}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-2 text-sm">
                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-black tracking-wider uppercase shadow-sm border ${resolvedHealthStatus === 'Excellent' ? 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800' :
                        resolvedHealthStatus === 'Healthy' ? 'bg-indigo-100 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800' :
                          resolvedHealthStatus === 'Needs Attention' ? 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800' :
                            'bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                      }`}>
                      {resolvedHealthStatus}
                    </span>
                    <span className="text-slate-600 dark:text-slate-300 font-bold text-xs flex items-center gap-1 bg-white/50 dark:bg-navy-900/50 px-2 py-0.5 rounded-full border border-slate-200 dark:border-navy-700 shrink-0">
                      Rank <span className="text-indigo-600 dark:text-indigo-400 font-black">#{resolvedRank}</span>
                      {resolvedTotalDepts ? ` of ${resolvedTotalDepts}` : ' Institutionally'}
                    </span>
                  </div>
                </div>
              </div>
              <button
                onClick={onClose}
                className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-indigo-600 hover:bg-white dark:hover:bg-navy-800 transition-all hover:shadow-sm border border-transparent hover:border-slate-200 relative z-10 shrink-0 touch-manipulation active:scale-90 cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto overflow-x-hidden p-3.5 sm:p-6 space-y-4 sm:space-y-6 stylish-scrollbar pb-32 sm:pb-8 max-w-full">
            {/* KPI Grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
              <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-navy-800 border border-slate-200 dark:border-navy-700 shadow-sm">
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                  <Users size={13} /> Total Roster
                </div>
                <div className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-white">
                  {resolvedStudentCount}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 font-mono">
                  {resolvedActiveCount} active
                </div>
              </div>

              <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-navy-800 border border-slate-200 dark:border-navy-700 shadow-sm">
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                  <Activity size={13} /> Engagement
                </div>
                <div className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-white">
                  {resolvedEngagement}
                </div>
                <div className="w-full bg-slate-100 dark:bg-navy-950 rounded-full h-1.5 mt-2 overflow-hidden">
                  <div className="bg-brand-500 h-1.5 rounded-full transition-all duration-500" style={{ width: `${resolvedEngagementPct}%` }} />
                </div>
              </div>

              <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-navy-800 border border-slate-200 dark:border-navy-700 shadow-sm">
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                  <Code size={13} /> Avg Solved
                </div>
                <div className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  {resolvedAvgSolved}
                  {department.performance_trend === '↑' && <TrendingUp size={15} className="text-emerald-500" />}
                  {department.performance_trend === '↓' && <TrendingDown size={15} className="text-rose-500" />}
                  {department.performance_trend === '→' && <Minus size={15} className="text-slate-400" />}
                </div>
                <div className="text-[11px] text-emerald-600 font-bold mt-0.5">
                  {department.growth_rate_pct || 'per student'}
                </div>
              </div>

              <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-navy-800 border border-slate-200 dark:border-navy-700 shadow-sm">
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                  <CheckCircle size={13} /> Active Rate
                </div>
                <div className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-white">
                  {resolvedCompletion}%
                </div>
                <div className="w-full bg-slate-100 dark:bg-navy-950 rounded-full h-1.5 mt-2 overflow-hidden">
                  <div className="bg-emerald-500 h-1.5 rounded-full transition-all duration-500" style={{ width: `${Math.min(100, resolvedCompletion)}%` }} />
                </div>
              </div>
            </div>

            {/* HOD Leadership Executive Card */}
            {details?.hod && (
              <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-blue-500/10 via-indigo-500/10 to-purple-500/10 border border-blue-500/25 dark:border-indigo-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center font-black shadow-md shrink-0">
                    <GraduationCap size={22} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                        Head of Department
                      </span>
                      <span className="text-xs font-mono text-slate-700 dark:text-slate-300">
                        {department.department_code}
                      </span>
                    </div>
                    <h3 className="text-base font-black text-slate-900 dark:text-white mt-0.5">
                      {resolveDepartmentHODName(department.department_code, details.hod.name, department.department_name)}
                    </h3>
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1 mt-0.5 break-all">
                      <Mail size={12} className="text-indigo-600 dark:text-indigo-400 shrink-0" /> {resolveDepartmentHODEmail(department.department_code, details?.hod?.email, department.department_name)}
                    </p>
                  </div>
                </div>
                <div className="text-left sm:text-right flex sm:flex-col items-center sm:items-end justify-between sm:justify-center border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-200/60 dark:border-navy-800">
                  <span className="text-[10.5px] font-bold text-slate-500 uppercase tracking-wider">
                    Mentorship Team
                  </span>
                  <span className="font-mono font-black text-sm text-indigo-600 dark:text-indigo-400">
                    {staffList.length} Faculty Mentors
                  </span>
                </div>
              </div>
            )}

            {/* Navigation Tabs */}
            <div className="flex items-center gap-1.5 sm:gap-2 border-b border-slate-200 dark:border-navy-800 pb-2 overflow-x-auto no-scrollbar max-w-full">
              <button
                type="button"
                onClick={() => setActiveTab('staff')}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap ${activeTab === 'staff'
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-navy-900 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-navy-800'
                  }`}
              >
                <Users size={14} />
                <span>Faculty Mentors ({staffList.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('top')}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap ${activeTab === 'top'
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-navy-900 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-navy-800'
                  }`}
              >
                <TrendingUp size={14} />
                <span>Top Solvers ({details?.top_performers?.length || 0})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('risk')}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap ${activeTab === 'risk'
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-navy-900 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-navy-800'
                  }`}
              >
                <AlertCircle size={14} />
                <span>At-Risk ({details?.at_risk_students?.length || 0})</span>
              </button>
            </div>

            {loading ? (
              <div className="flex justify-center py-12">
                <div className="w-8 h-8 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
              </div>
            ) : error ? (
              <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-3">
                <AlertCircle size={20} />
                <span className="font-medium text-sm">{error}</span>
              </div>
            ) : details ? (
              <>
                {/* 1. FACULTY MENTORS TAB */}
                {activeTab === 'staff' && (
                  <div className="space-y-3.5">
                    {/* Search + Count */}
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="relative flex-1 min-w-0">
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={staffSearch}
                          onChange={(e) => setStaffSearch(e.target.value)}
                          placeholder="Search name or reg no..."
                          className="w-full pl-9 pr-8 py-2 rounded-xl text-xs bg-slate-50 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                        {staffSearch && (
                          <button
                            type="button"
                            onClick={() => setStaffSearch('')}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                            title="Clear search"
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>
                      <span className="text-[11px] font-bold text-slate-500 shrink-0 font-mono">
                        {filteredStaff.length === staffList.length
                          ? `${staffList.length} Staff`
                          : `${filteredStaff.length}/${staffList.length}`}
                      </span>
                    </div>

                    {/* Quick Filter & Sort Toolbar */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full py-0.5">
                        <button
                          type="button"
                          onClick={() => setStaffFilter('all')}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer shrink-0 border ${
                            staffFilter === 'all'
                              ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                              : 'bg-slate-100 dark:bg-navy-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-navy-700 hover:bg-slate-200 dark:hover:bg-navy-800'
                          }`}
                        >
                          All ({staffCounts.all})
                        </button>
                        <button
                          type="button"
                          onClick={() => setStaffFilter('followup')}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer shrink-0 border flex items-center gap-1 ${
                            staffFilter === 'followup'
                              ? 'bg-amber-600 text-white border-amber-600'
                              : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60 hover:bg-amber-100'
                          }`}
                        >
                          <AlertTriangle size={11} />
                          <span>Needs Follow-Up ({staffCounts.followup})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setStaffFilter('star')}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer shrink-0 border flex items-center gap-1 ${
                            staffFilter === 'star'
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100'
                          }`}
                        >
                          <Sparkles size={11} />
                          <span>100% Active ({staffCounts.star})</span>
                        </button>
                      </div>

                      {/* Mobile-Friendly Sort Buttons */}
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full py-0.5">
                        <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center gap-1 shrink-0 pr-0.5">
                          <ArrowUpDown size={11} />
                          <span>Sort</span>
                        </span>
                        {(
                          [
                            { id: 'assigned', label: 'Most Mentees' },
                            { id: 'attention', label: 'Needs Follow-Up' },
                            { id: 'avg_solved', label: 'Avg Solved' },
                            { id: 'contest', label: 'Contest' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setStaffSort(opt.id)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer shrink-0 border touch-manipulation active:scale-95 ${
                              staffSort === opt.id
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs shadow-indigo-500/20'
                                : 'bg-white dark:bg-navy-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {filteredStaff.length === 0 ? (
                      <div className="p-8 text-center border-2 border-dashed border-slate-200 dark:border-navy-800 rounded-2xl text-slate-500 text-xs font-bold">
                        No faculty mentors found matching your filter.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {filteredStaff.map((staff) => (
                          <StaffMentorCard
                            key={staff.id}
                            staff={staff}
                            isExpanded={expandedStaffId === staff.id}
                            onToggle={() => setExpandedStaffId(expandedStaffId === staff.id ? null : staff.id)}
                            initialStudentQuery={staffSearch}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* 2. TOP PERFORMERS TAB */}
                {activeTab === 'top' && (
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider mb-4 flex items-center gap-2">
                      <TrendingUp size={16} className="text-emerald-500" />
                      Top Performing Students
                    </h3>

                    {details.top_performers.length === 0 ? (
                      <div className="p-6 text-center border-2 border-dashed border-slate-200 dark:border-navy-700 rounded-2xl text-slate-500 text-sm">
                        No top performer data available.
                      </div>
                    ) : (
                      <div className="bg-white dark:bg-navy-800 rounded-2xl border border-slate-200 dark:border-navy-700 overflow-hidden w-full max-w-full">
                        <table className="w-full text-left border-collapse table-fixed">
                          <thead>
                            <tr className="bg-slate-50 dark:bg-navy-950 border-b border-slate-200 dark:border-navy-700 text-[10px] sm:text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                              <th className="py-2.5 px-2 sm:px-3 w-12 sm:w-14 text-center">Rank</th>
                              <th className="py-2.5 px-2 sm:px-3 min-w-0">Student</th>
                              <th className="py-2.5 px-2 sm:px-3 text-right w-20 sm:w-32">
                                <span className="hidden sm:inline">Problems </span>Solved
                              </th>
                              <th className="py-2.5 px-3 text-right hidden sm:table-cell sm:w-28">Last Active</th>
                            </tr>
                          </thead>
                          <tbody className="text-sm divide-y divide-slate-100 dark:divide-navy-800">
                            {details.top_performers.map(p => (
                              <tr key={p.student_id} className="hover:bg-slate-50 dark:hover:bg-navy-700/50 transition">
                                <td className="py-2.5 px-2 sm:px-3 font-mono font-black text-slate-600 dark:text-slate-300 text-center text-xs sm:text-sm">
                                  #{p.rank}
                                </td>
                                <td className="py-2.5 px-2 sm:px-3 min-w-0">
                                  <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white break-words leading-snug">
                                    {p.name}
                                  </div>
                                  <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 font-mono flex items-center gap-1.5 flex-wrap">
                                    <span>{p.register_number}</span>
                                    <span className="sm:hidden text-slate-400">
                                      • {p.last_active ? new Date(p.last_active).toLocaleDateString() : 'N/A'}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-2.5 sm:px-3 font-mono font-black text-xs sm:text-sm text-brand-600 dark:text-brand-400 text-right whitespace-nowrap">
                                  {p.total_solved}
                                </td>
                                <td className="py-2.5 px-3 text-[11px] text-slate-500 text-right whitespace-nowrap hidden sm:table-cell">
                                  {p.last_active ? new Date(p.last_active).toLocaleDateString() : 'N/A'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* 3. AT-RISK STUDENTS TAB */}
                {activeTab === 'risk' && (
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider mb-4 flex items-center gap-2">
                      <AlertCircle size={16} className="text-rose-500" />
                      At-Risk / Intervention Required
                    </h3>

                    {details.at_risk_students.length === 0 ? (
                      <div className="p-6 text-center border-2 border-dashed border-slate-200 dark:border-navy-700 rounded-2xl text-slate-500 text-sm">
                        No high-risk students detected.
                      </div>
                    ) : (
                      <>
                        {/* Mobile Cards View (Zero Horizontal Scroll) */}
                        <div className="sm:hidden space-y-2.5">
                          {details.at_risk_students.map(r => (
                            <div key={r.student_id} className="p-3.5 rounded-2xl bg-slate-50/90 dark:bg-navy-900/90 border border-slate-200 dark:border-navy-700 space-y-2 transition-all active:scale-[0.98] touch-manipulation">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="font-bold text-xs text-slate-900 dark:text-white break-words leading-snug">
                                    {r.name}
                                  </div>
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                                    {r.register_number}
                                  </div>
                                </div>
                                <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider shrink-0 ${r.risk_level === 'CRITICAL' ? 'bg-rose-100 text-rose-800 border border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800' : 'bg-orange-100 text-orange-800 border border-orange-200 dark:bg-orange-950/70 dark:text-orange-300 dark:border-orange-800'
                                  }`}>
                                  {r.risk_level}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-xs pt-1.5 border-t border-slate-100 dark:border-navy-800/80">
                                <span className="text-[11px] text-slate-500">Solved:</span>
                                <span className="font-mono font-black text-slate-800 dark:text-slate-200">{r.total_solved}</span>
                              </div>
                              {r.explanation && (
                                <p className="text-[11px] text-slate-600 dark:text-slate-400 bg-white dark:bg-navy-950 p-2.5 rounded-xl border border-slate-100 dark:border-navy-800/80 leading-relaxed">
                                  {r.explanation}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>

                        {/* Desktop / Tablet Table (Full Width) */}
                        <div className="hidden sm:block bg-white dark:bg-navy-800 rounded-2xl border border-slate-200 dark:border-navy-700 overflow-hidden">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="bg-slate-50 dark:bg-navy-950 border-b border-slate-200 dark:border-navy-700 text-[11px] uppercase tracking-wider text-slate-500 font-bold">
                                <th className="p-3">Student</th>
                                <th className="p-3">Risk Level</th>
                                <th className="p-3 text-center">Problems Solved</th>
                                <th className="p-3">Explanation</th>
                              </tr>
                            </thead>
                            <tbody className="text-sm divide-y divide-slate-100 dark:divide-navy-800">
                              {details.at_risk_students.map(r => (
                                <tr key={r.student_id} className="hover:bg-slate-50 dark:hover:bg-navy-700/50 transition">
                                  <td className="p-3 min-w-[140px]">
                                    <div className="font-bold text-slate-900 dark:text-white">{r.name}</div>
                                    <div className="text-[11px] text-slate-500 font-mono">{r.register_number}</div>
                                  </td>
                                  <td className="p-3">
                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${r.risk_level === 'CRITICAL' ? 'bg-rose-100 text-rose-800 border border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800' : 'bg-orange-100 text-orange-800 border border-orange-200 dark:bg-orange-950/70 dark:text-orange-300 dark:border-orange-800'
                                      }`}>
                                      {r.risk_level}
                                    </span>
                                  </td>
                                  <td className="p-3 font-mono font-bold text-slate-700 dark:text-slate-300 text-center">
                                    {r.total_solved}
                                  </td>
                                  <td className="p-3 text-[11px] text-slate-500 leading-tight">
                                    {r.explanation || 'No clear signals available.'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </>
            ) : null}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body
  );
};

interface StaffMentorCardProps {
  staff: DepartmentStaffItem;
  isExpanded: boolean;
  onToggle: () => void;
  initialStudentQuery: string;
}

const StaffMentorCard: React.FC<StaffMentorCardProps> = ({
  staff,
  isExpanded,
  onToggle,
  initialStudentQuery
}) => {
  const [menteeFilter, setMenteeFilter] = useState<MenteeFilterMode>('all');
  const [menteeSort, setMenteeSort] = useState<MenteeSortMode>('solved_desc');
  const [menteeSearch, setMenteeSearch] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const students = staff.students || [];
  const assigned = staff.assigned_count || students.length;
  const activeCount = staff.active_students ?? students.filter(st => (st.total_solved || 0) > 0).length;
  const inactiveCount = staff.inactive_students ?? Math.max(0, assigned - activeCount);
  const activeRate = assigned > 0 ? Math.round((activeCount / assigned) * 1000) / 10 : 0;

  const targetCount = staff.completed_students ?? students.filter(st => (st.total_solved || 0) >= 10).length;
  const targetRate = staff.target_10_rate ?? (assigned > 0 ? Math.round((targetCount / assigned) * 1000) / 10 : 0);

  const contestAttended = staff.sunday_contest_attended ?? students.filter(st => st.contest_attended).length;
  const contestTurnout = staff.sunday_contest_turnout_pct ?? (assigned > 0 ? Math.round((contestAttended / assigned) * 1000) / 10 : 0);
  const missedContestCount = Math.max(0, assigned - contestAttended);

  const atRiskCount = staff.at_risk_count ?? students.filter(st => st.risk_level === 'HIGH' || st.risk_level === 'CRITICAL').length;
  const isStarMentor = assigned > 0 && activeRate >= 100;

  const roleBadge = useMemo(() => {
    const r = (staff.role || '').trim().toLowerCase();
    if (r.includes('placement')) {
      return { label: 'PLC', cls: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-500/20 dark:text-cyan-300 border-cyan-200 dark:border-cyan-500/30' };
    }
    if ((r.includes('hod') || r.includes('head of department')) && !r.includes('faculty') && !r.includes('staff')) {
      return { label: 'HOD', cls: 'bg-purple-100 text-purple-800 dark:bg-purple-500/20 dark:text-purple-300 border-purple-200 dark:border-purple-500/30' };
    }
    return { label: 'FAC', cls: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/30' };
  }, [staff.role]);

  const effectiveStudentQuery = menteeSearch.trim() || (
    initialStudentQuery.trim() &&
    !staff.name.toLowerCase().includes(initialStudentQuery.trim().toLowerCase()) &&
    !staff.username.toLowerCase().includes(initialStudentQuery.trim().toLowerCase()) &&
    !(staff.email || '').toLowerCase().includes(initialStudentQuery.trim().toLowerCase())
      ? initialStudentQuery.trim()
      : ''
  );

  const filteredMentees = useMemo(() => {
    const q = effectiveStudentQuery.toLowerCase();
    const list = students.filter((st) => {
      if (menteeFilter === 'zero' && (st.total_solved || 0) > 0) return false;
      if (menteeFilter === 'missed_contest' && st.contest_attended) return false;
      if (menteeFilter === 'at_risk' && st.risk_level !== 'HIGH' && st.risk_level !== 'CRITICAL') return false;
      if (menteeFilter === 'target_10' && (st.total_solved || 0) < 10) return false;

      if (!q) return true;
      return (
        st.name.toLowerCase().includes(q) ||
        st.reg_no.toLowerCase().includes(q) ||
        (st.leetcode_username && st.leetcode_username.toLowerCase().includes(q))
      );
    });

    return [...list].sort((a, b) => {
      if (menteeSort === 'solved_asc') return (a.total_solved || 0) - (b.total_solved || 0);
      if (menteeSort === 'rating_desc') return (b.contest_rating || 0) - (a.contest_rating || 0);
      if (menteeSort === 'reg_no') return (a.reg_no || '').localeCompare(b.reg_no || '');
      return (b.total_solved || 0) - (a.total_solved || 0);
    });
  }, [students, menteeFilter, menteeSort, effectiveStudentQuery]);

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedId(key);
      setTimeout(() => {
        setCopiedId(prev => (prev === key ? null : prev));
      }, 2000);
    }
  };

  const buildFollowUpText = (list: DepartmentStaffStudent[], heading: string) => {
    const lines = [
      `${staff.name} — ${heading} (${list.length})`,
      ...list.map((st, idx) => {
        const flags: string[] = [];
        if ((st.total_solved || 0) === 0) flags.push('0 Solved');
        if (!st.contest_attended) flags.push('Missed Contest');
        if (st.risk_level === 'HIGH' || st.risk_level === 'CRITICAL') flags.push(`${st.risk_level} Risk`);
        const suffix = flags.length ? ` [${flags.join(', ')}]` : ` [${st.total_solved} solved]`;
        return `${idx + 1}. ${st.reg_no} - ${st.name} (${st.year_level})${suffix}`;
      })
    ];
    return lines.join('\n');
  };

  const followUpCandidates = useMemo(
    () => students.filter(st => (st.total_solved || 0) === 0 || !st.contest_attended || st.risk_level === 'HIGH' || st.risk_level === 'CRITICAL'),
    [students]
  );

  const activeBarColor =
    activeRate >= 90 ? 'bg-emerald-500' : activeRate >= 65 ? 'bg-amber-500' : 'bg-rose-500';
  const activeTextColor =
    activeRate >= 90
      ? 'text-emerald-600 dark:text-emerald-400'
      : activeRate >= 65
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-rose-600 dark:text-rose-400';

  const contestBarColor =
    contestTurnout >= 80 ? 'bg-indigo-500' : contestTurnout >= 50 ? 'bg-blue-500' : contestTurnout > 0 ? 'bg-amber-500' : 'bg-slate-300 dark:bg-navy-700';

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900/90 shadow-xs hover:shadow-md transition overflow-hidden">
      {/* Staff Summary Header */}
      <div
        onClick={onToggle}
        className="p-3.5 sm:p-4 cursor-pointer hover:bg-slate-50/70 dark:hover:bg-navy-800/40 transition space-y-3"
      >
        {/* Top Identity & Status Badges */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className={`w-10 h-10 rounded-xl border flex items-center justify-center font-black text-sm shrink-0 ${
              isStarMentor
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                : 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400'
            }`}>
              {staff.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h4 className="font-display font-black text-sm text-slate-900 dark:text-white break-words max-w-full">
                  {staff.name}
                </h4>
                <span className={`px-1.5 py-0.5 rounded-md font-mono text-[9px] font-black border shrink-0 ${roleBadge.cls}`}>
                  {roleBadge.label}
                </span>
              </div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 font-mono break-all mt-0.5">
                {staff.email || `@${staff.username}`}
              </p>

              {/* Inline Mentor Status Pills (never stretches full-width on mobile) */}
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                {assigned === 0 ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase tracking-wider bg-slate-100 text-slate-600 dark:bg-navy-800 dark:text-slate-300 border border-slate-200 dark:border-navy-700">
                    Unallocated
                  </span>
                ) : isStarMentor ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9.5px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
                    ★ Star Mentor
                  </span>
                ) : null}

                {inactiveCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase tracking-wider bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                    <AlertTriangle size={10} />
                    {inactiveCount} Zero-Solved
                  </span>
                )}

                {atRiskCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase tracking-wider bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    {atRiskCount} At-Risk
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="text-slate-400 shrink-0 p-1">
            {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </div>
        </div>

        {/* 4-Card Actionable Telemetry Grid (Replaces vague "DONE" metric) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {/* 1. Mentees & Avg */}
          <div className="p-2.5 rounded-xl bg-slate-50/90 dark:bg-navy-950/60 border border-slate-200/70 dark:border-navy-800">
            <div className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center justify-between">
              <span>Mentees</span>
              <Users size={11} className="text-slate-400" />
            </div>
            <div className="text-sm font-black font-mono text-slate-900 dark:text-white mt-0.5">
              {assigned}
            </div>
            <div className="text-[10px] font-mono font-semibold text-slate-500 mt-0.5">
              Avg {staff.avg_solved} / std
            </div>
          </div>

          {/* 2. Active Solvers */}
          <div className="p-2.5 rounded-xl bg-slate-50/90 dark:bg-navy-950/60 border border-slate-200/70 dark:border-navy-800">
            <div className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center justify-between">
              <span>Active Solvers</span>
              <span className={`font-mono font-black ${activeTextColor}`}>{activeRate}%</span>
            </div>
            <div className="text-sm font-black font-mono text-slate-900 dark:text-white mt-0.5">
              {activeCount}<span className="text-[11px] font-semibold text-slate-400">/{assigned}</span>
            </div>
            <div className="w-full bg-slate-200 dark:bg-navy-900 rounded-full h-1.5 mt-1.5 overflow-hidden">
              <div className={`${activeBarColor} h-1.5 rounded-full transition-all duration-300`} style={{ width: `${Math.min(100, activeRate)}%` }} />
            </div>
          </div>

          {/* 3. Sunday Contest */}
          <div
            className="p-2.5 rounded-xl bg-slate-50/90 dark:bg-navy-950/60 border border-slate-200/70 dark:border-navy-800"
            title={staff.sunday_contest_session_name ? `Latest session: ${staff.sunday_contest_session_name}` : 'Latest Sunday Contest turnout'}
          >
            <div className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center justify-between">
              <span className="flex items-center gap-1"><Trophy size={10} className="text-indigo-500" />Contest</span>
              <span className="font-mono font-black text-indigo-600 dark:text-indigo-400">{contestTurnout}%</span>
            </div>
            <div className="text-sm font-black font-mono text-slate-900 dark:text-white mt-0.5">
              {assigned > 0 ? (
                <>
                  {contestAttended}<span className="text-[11px] font-semibold text-slate-400">/{assigned}</span>
                </>
              ) : '—'}
            </div>
            <div className="w-full bg-slate-200 dark:bg-navy-900 rounded-full h-1.5 mt-1.5 overflow-hidden">
              <div className={`${contestBarColor} h-1.5 rounded-full transition-all duration-300`} style={{ width: `${Math.min(100, contestTurnout)}%` }} />
            </div>
          </div>

          {/* 4. 10+ Target & Total Solved */}
          <div className="p-2.5 rounded-xl bg-slate-50/90 dark:bg-navy-950/60 border border-slate-200/70 dark:border-navy-800">
            <div className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center justify-between">
              <span className="flex items-center gap-1"><Target size={10} className="text-brand-500" />10+ Goal</span>
              <span className="font-mono font-black text-brand-600 dark:text-brand-400">{targetRate}%</span>
            </div>
            <div className="text-sm font-black font-mono text-slate-900 dark:text-white mt-0.5">
              {targetCount}<span className="text-[11px] font-semibold text-slate-400">/{assigned}</span>
            </div>
            <div className="text-[10px] font-mono font-semibold text-slate-500 mt-0.5 truncate">
              {staff.total_solved.toLocaleString()} total solved
            </div>
          </div>
        </div>

        {/* Footer Action Bar */}
        <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
          <span className="font-bold text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
            <GraduationCap size={13} />
            {isExpanded ? `Hide ${students.length} Mentees` : `Inspect ${assigned} Mentees`}
          </span>

          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            {followUpCandidates.length > 0 && (
              <button
                type="button"
                onClick={() => handleCopy('card-followup', buildFollowUpText(followUpCandidates, 'Follow-Up List'))}
                className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[10.5px] font-extrabold flex items-center gap-1 transition cursor-pointer active:scale-95"
                title="Copy 0-solved, contest-absent & at-risk mentees for WhatsApp/Email follow-up"
              >
                {copiedId === 'card-followup' ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                <span>{copiedId === 'card-followup' ? 'Copied!' : `Copy Follow-Up (${followUpCandidates.length})`}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Expanded Assigned Students List */}
      {isExpanded && (
        <div className="p-3.5 sm:p-4 bg-slate-50/90 dark:bg-navy-950/80 border-t border-slate-200/70 dark:border-navy-800 space-y-3">
          {/* Header & Copy Filtered */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h5 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <GraduationCap size={14} className="text-indigo-500" />
              Assigned Mentees ({filteredMentees.length}{filteredMentees.length !== students.length ? ` of ${students.length}` : ''})
            </h5>
            <div className="flex items-center gap-2">
              {filteredMentees.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleCopy('roster-filtered', buildFollowUpText(filteredMentees, menteeFilter === 'all' ? 'Mentee Roster' : 'Filtered Mentees'))}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-navy-900 hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-navy-700 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition"
                >
                  {copiedId === 'roster-filtered' ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                  <span>{copiedId === 'roster-filtered' ? 'Copied!' : 'Copy List'}</span>
                </button>
              )}
            </div>
          </div>

          {students.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-400 font-bold">
              No student records linked to this faculty mentor yet.
            </div>
          ) : (
            <>
              {/* Mentee Filter Chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMenteeFilter('all')}
                  className={`px-2 py-1 rounded-lg text-[10.5px] font-bold border cursor-pointer transition ${
                    menteeFilter === 'all'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white dark:bg-navy-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-navy-700'
                  }`}
                >
                  All ({students.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMenteeFilter('zero')}
                  className={`px-2 py-1 rounded-lg text-[10.5px] font-bold border cursor-pointer transition ${
                    menteeFilter === 'zero'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60'
                  }`}
                >
                  0 Solved ({inactiveCount})
                </button>
                <button
                  type="button"
                  onClick={() => setMenteeFilter('missed_contest')}
                  className={`px-2 py-1 rounded-lg text-[10.5px] font-bold border cursor-pointer transition ${
                    menteeFilter === 'missed_contest'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
                  }`}
                >
                  Missed Contest ({missedContestCount})
                </button>
                {atRiskCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setMenteeFilter('at_risk')}
                    className={`px-2 py-1 rounded-lg text-[10.5px] font-bold border cursor-pointer transition ${
                      menteeFilter === 'at_risk'
                        ? 'bg-red-600 text-white border-red-600'
                        : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/60'
                    }`}
                  >
                    At-Risk ({atRiskCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMenteeFilter('target_10')}
                  className={`px-2 py-1 rounded-lg text-[10.5px] font-bold border cursor-pointer transition ${
                    menteeFilter === 'target_10'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                  }`}
                >
                  10+ Solved ({targetCount})
                </button>
              </div>

              {/* Mentee Search + Mobile-Friendly Sort Buttons */}
              <div className="space-y-2">
                <div className="relative w-full">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={menteeSearch}
                    onChange={(e) => setMenteeSearch(e.target.value)}
                    placeholder="Search name, reg no, handle..."
                    className="w-full pl-8 pr-7 py-1.5 rounded-lg text-[11px] bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                  {menteeSearch && (
                    <button
                      type="button"
                      onClick={() => setMenteeSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title="Clear mentee search"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center gap-1 shrink-0">
                    <ArrowUpDown size={10} />
                    <span>Sort</span>
                  </span>
                  {(
                    [
                      { id: 'solved_desc', label: 'Solved ↓' },
                      { id: 'solved_asc', label: '0 First' },
                      { id: 'rating_desc', label: 'Rating ↓' },
                      { id: 'reg_no', label: 'Reg No' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMenteeSort(opt.id)}
                      className={`px-2 py-1 rounded-lg text-[10.5px] font-bold transition cursor-pointer shrink-0 border touch-manipulation active:scale-95 ${
                        menteeSort === opt.id
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                          : 'bg-white dark:bg-navy-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredMentees.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-400 font-bold bg-white dark:bg-navy-900 rounded-xl border border-slate-200 dark:border-navy-800">
                  No mentees match the selected filter.
                </div>
              ) : (
                <>
                  {/* Mobile Cards View (Zero Horizontal Scroll) */}
                  <div className="sm:hidden space-y-2 max-h-[360px] overflow-y-auto pr-0.5">
                    {filteredMentees.map((st) => {
                      const isZero = (st.total_solved || 0) === 0;
                      const isHighRisk = st.risk_level === 'HIGH' || st.risk_level === 'CRITICAL';
                      return (
                        <div
                          key={st.id}
                          className={`p-3 rounded-xl border bg-white dark:bg-navy-900 space-y-2 ${
                            isZero
                              ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50/30 dark:bg-rose-950/10'
                              : 'border-slate-200 dark:border-navy-800'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-xs text-slate-900 dark:text-white break-words leading-snug">{st.name}</span>
                                {isHighRisk && (
                                  <span className="px-1.5 py-0.2 rounded text-[8.5px] font-black uppercase bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                                    {st.risk_level}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 mt-0.5 text-[10px] font-mono text-slate-500">
                                <button
                                  type="button"
                                  onClick={() => handleCopy(`reg-${st.id}`, st.reg_no)}
                                  className="hover:text-indigo-600 dark:hover:text-indigo-400 flex items-center gap-1 cursor-pointer"
                                  title="Tap to copy register number"
                                >
                                  <span>{st.reg_no}</span>
                                  {copiedId === `reg-${st.id}` && <Check size={10} className="text-emerald-500" />}
                                </button>
                                <span>•</span>
                                <span className="font-semibold">{st.year_level} Year</span>
                              </div>
                            </div>
                            {st.leetcode_username && (
                              <a
                                href={`https://leetcode.com/u/${encodeURIComponent(st.leetcode_username)}/`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 rounded-lg bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300 hover:text-indigo-600 shrink-0"
                                title={`Open LeetCode profile @${st.leetcode_username}`}
                              >
                                <ExternalLink size={12} />
                              </a>
                            )}
                          </div>

                          <div className="grid grid-cols-3 gap-1.5 text-center pt-1 border-t border-slate-100 dark:border-navy-800/80">
                            <div className="p-1.5 rounded-lg bg-slate-50 dark:bg-navy-950/60">
                              <div className="text-[8.5px] font-bold uppercase text-slate-600 dark:text-slate-300">Solved</div>
                              <div className={`text-xs font-black font-mono ${isZero ? 'text-rose-600 dark:text-rose-400' : 'text-brand-600 dark:text-brand-400'}`}>
                                {st.total_solved}
                              </div>
                              <div className="text-[8.5px] font-mono text-slate-600 dark:text-slate-300">
                                {st.easy_solved ?? 0}E/{st.medium_solved ?? 0}M/{st.hard_solved ?? 0}H
                              </div>
                            </div>

                            <div className="p-1.5 rounded-lg bg-slate-50 dark:bg-navy-950/60">
                              <div className="text-[8.5px] font-bold uppercase text-slate-600 dark:text-slate-300">Contest</div>
                              <div className="mt-0.5">
                                {st.contest_attended ? (
                                  <span className="inline-block px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/80 dark:text-emerald-300 text-[9.5px] font-black font-mono">
                                    {typeof st.contest_solved === 'number' ? `${st.contest_solved}/4` : 'Attended'}
                                  </span>
                                ) : (
                                  <span className="inline-block px-1.5 py-0.5 rounded-full bg-slate-200/70 dark:bg-navy-800 text-slate-700 dark:text-slate-300 text-[9px] font-bold">
                                    Absent
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="p-1.5 rounded-lg bg-slate-50 dark:bg-navy-950/60">
                              <div className="text-[8.5px] font-bold uppercase text-slate-600 dark:text-slate-300">Rating</div>
                              <div className="text-xs font-bold font-mono text-slate-700 dark:text-slate-300 mt-0.5">
                                {st.contest_rating && st.contest_rating > 0 ? st.contest_rating : '—'}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Table View */}
                  <div className="hidden sm:block rounded-xl border border-slate-200 dark:border-navy-800 bg-white dark:bg-navy-900 overflow-hidden w-full max-w-full shadow-2xs max-h-[380px] overflow-y-auto">
                    <table className="w-full text-left border-collapse text-xs table-fixed">
                      <thead className="sticky top-0 z-10">
                        <tr className="bg-slate-100 dark:bg-navy-950 text-[10px] font-black uppercase text-slate-500 border-b border-slate-200 dark:border-navy-800">
                          <th className="py-2 px-3 w-[38%]">Student</th>
                          <th className="py-2 px-2 text-center w-[12%]">Year</th>
                          <th className="py-2 px-2 text-right w-[18%]">Solved</th>
                          <th className="py-2 px-2 text-center w-[18%]">Sunday Contest</th>
                          <th className="py-2 px-3 text-right w-[14%]">Rating</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-navy-800">
                        {filteredMentees.map((st) => {
                          const isZero = (st.total_solved || 0) === 0;
                          const isHighRisk = st.risk_level === 'HIGH' || st.risk_level === 'CRITICAL';
                          return (
                            <tr
                              key={st.id}
                              className={`hover:bg-slate-50 dark:hover:bg-navy-800/50 transition-colors ${
                                isZero ? 'bg-rose-50/30 dark:bg-rose-950/10' : ''
                              }`}
                            >
                              <td className="py-2 px-3 min-w-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-bold text-slate-900 dark:text-white break-words leading-snug" title={st.name}>
                                    {st.name}
                                  </span>
                                  {isHighRisk && (
                                    <span className="px-1.5 py-0.2 rounded text-[8.5px] font-black uppercase bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border border-rose-200 dark:border-rose-800 shrink-0">
                                      {st.risk_level}
                                    </span>
                                  )}
                                  {st.leetcode_username && (
                                    <a
                                      href={`https://leetcode.com/u/${encodeURIComponent(st.leetcode_username)}/`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-slate-400 hover:text-indigo-600 shrink-0"
                                      title={`Open @${st.leetcode_username} on LeetCode`}
                                    >
                                      <ExternalLink size={11} />
                                    </a>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(`tbl-reg-${st.id}`, st.reg_no)}
                                  className="text-[10px] text-slate-500 hover:text-indigo-600 font-mono break-all flex items-center gap-1 cursor-pointer"
                                  title="Click to copy register number"
                                >
                                  <span>{st.reg_no}</span>
                                  {copiedId === `tbl-reg-${st.id}` && <Check size={10} className="text-emerald-500" />}
                                </button>
                              </td>
                              <td className="py-2 px-2 text-center font-bold text-slate-600 dark:text-slate-400 font-mono text-xs">
                                {st.year_level}
                              </td>
                              <td className="py-2 px-2 text-right">
                                <div className={`font-black font-mono text-sm ${isZero ? 'text-rose-600 dark:text-rose-400' : 'text-brand-600 dark:text-brand-400'}`}>
                                  {st.total_solved}
                                </div>
                                <div className="text-[9px] font-mono text-slate-400">
                                  {st.easy_solved ?? 0}E/{st.medium_solved ?? 0}M/{st.hard_solved ?? 0}H
                                </div>
                              </td>
                              <td className="py-2 px-2 text-center">
                                {st.contest_attended ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/80 dark:text-emerald-300 text-[10px] font-black font-mono border border-emerald-200 dark:border-emerald-800">
                                    {typeof st.contest_solved === 'number' ? `${st.contest_solved}/4` : 'Attended'}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 dark:bg-navy-800 text-slate-500 dark:text-slate-400 text-[10px] font-bold">
                                    Absent
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right font-bold font-mono text-slate-600 dark:text-slate-300 text-xs">
                                {st.contest_rating && st.contest_rating > 0 ? st.contest_rating : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
