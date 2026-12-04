import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { SwipeHandle } from '../SwipeHandle';
import { StaffRecord, StudentRecord, getCommandCenterStudents } from '../../services/commandCenterService';
import { Users, X, Code, CheckCircle, Clock, Calendar, Mail, Briefcase, Activity, RefreshCw, Gauge, Trophy, Eye, Shield, Building2, Copy, Check, Phone, Edit2 } from 'lucide-react';
import { isRoleEligibleForMentees, formatStaffName, getStaffInitials } from '../../utils/staffRoleUtils';
import { formatDisplayPhone, formatE164Phone } from '../../utils/phoneUtils';
import { copyToClipboard } from '../../utils/clipboard';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useScrollLock } from '../../hooks/useScrollLock';

interface StaffDetailDrawerProps {
  staff: StaffRecord | null;
  studentList: StudentRecord[];
  onClose: () => void;
  onManageAllocation: () => void;
  onEditStaff?: () => void;
  onSelectStudent?: (student: StudentRecord) => void;
  onFilterDashboard?: (staffId: number) => void;
}

const formatDrawerDate = (raw?: string | null, includeTime = false): string | null => {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return String(raw);
  return parsed.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(includeTime ? { hour: 'numeric', minute: '2-digit' } : {})
  });
};

const resolveStaffDepartments = (staff: any): string[] => {
  if (!staff) return ['INSTITUTIONAL'];
  if (Array.isArray(staff.departments) && staff.departments.length > 0) {
    return staff.departments.filter(Boolean);
  }
  if (staff.department && (staff.department.includes('/') || staff.department.includes(','))) {
    const parts = staff.department.split(/[/,]/).map((s: string) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts;
  }
  if (staff.department) return [staff.department];
  if (staff.department_code) return [staff.department_code];
  return ['INSTITUTIONAL'];
};

const getRoleScopeSubtitle = (role?: string): string => {
  const r = (role || '').trim().toUpperCase();
  if (r.includes('HOD')) return 'Department-Level Academic Oversight';
  if (r.includes('PLACEMENT')) return 'Institution-wide Placement & Recruitment Oversight';
  if (r.includes('STUDENT')) return 'Student Cohort Coordination & Mentorship';
  if (r.includes('PRINCIPAL')) return 'Head of Institution & Governance';
  if (r.includes('MANAGEMENT')) return 'Institutional Executive Governance';
  if (r.includes('SUPER')) return 'Full System Control & Root Access';
  return 'Institutional System Administration';
};

export const StaffDetailDrawer: React.FC<StaffDetailDrawerProps> = ({ 
  staff, 
  studentList, 
  onClose, 
  onManageAllocation,
  onEditStaff,
  onSelectStudent,
  onFilterDashboard
}) => {
  useEscapeKey(onClose, Boolean(staff));
  useScrollLock(Boolean(staff));

  const isMenteeEligible = Boolean(staff && isRoleEligibleForMentees(staff.role, (staff as any).mentoring_role));
  const [mentees, setMentees] = useState<StudentRecord[]>([]);
  const [loadingMentees, setLoadingMentees] = useState<boolean>(isMenteeEligible);
  const [showPhotoZoom, setShowPhotoZoom] = useState<boolean>(false);
  const [copiedStaffName, setCopiedStaffName] = useState<string | null>(null);

  const handleCopyStaffName = async (text: string) => {
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedStaffName(text);
      setTimeout(() => {
        setCopiedStaffName(prev => (prev === text ? null : prev));
      }, 2000);
    }
  };

  useEffect(() => {
    let isMounted = true;
    async function loadStaffMentees() {
      if (!staff || !isMenteeEligible) {
        if (isMounted) {
          setMentees([]);
          setLoadingMentees(false);
        }
        return;
      }
      setLoadingMentees(true);
      try {
        const res = await getCommandCenterStudents({
          staff_id: staff.id,
          page_size: 100,
          include_inactive: true
        });
        if (isMounted && res.students) {
          setMentees(res.students);
        }
      } catch (err) {
        console.error('Failed to load staff mentees:', err);
        // Fallback to studentList filtered by staff.id
        if (isMounted) {
          const fallback = studentList.filter(s => s.assigned_faculty_id === staff.id);
          setMentees(fallback);
        }
      } finally {
        if (isMounted) setLoadingMentees(false);
      }
    }

    loadStaffMentees();
    return () => { isMounted = false; };
  }, [staff?.id, studentList, isMenteeEligible]);

  if (!staff || typeof document === 'undefined') return null;

  const staffAny = staff as any;
  const displayName = formatStaffName(staff.full_name, staff.username);
  const initials = getStaffInitials(displayName);
  const resolvedDepts = resolveStaffDepartments(staffAny);
  const scopeLabel = resolvedDepts.join(' / ');
  const isInstitutionalScope = scopeLabel === 'INSTITUTIONAL';
  const lastActiveDisplay = staff.last_active || formatDrawerDate(staffAny.last_login, true) || 'Never logged in';
  const accountCreatedDisplay = staff.joined_date || formatDrawerDate(staffAny.created_at, false) || 'Not recorded';
  const phoneDisplay = formatDisplayPhone(staffAny.phone_number);

  const assignedCount = loadingMentees ? (staff.assigned_count || mentees.length) : mentees.length;
  const activeCount = loadingMentees ? (staff.active_count ?? mentees.filter(m => (m.total_solved || 0) > 0 || m.is_active).length) : mentees.filter(m => (m.total_solved || 0) > 0 || m.is_active).length;
  const completionRate = assignedCount > 0 
    ? Math.round((activeCount / assignedCount) * 100) 
    : 0;

  const totalProblemsSolved = loadingMentees ? (staff.coding_activity || 0) : mentees.reduce((acc, m) => acc + (m.total_solved || 0), 0);
  const targetCompletedCount = mentees.filter(m => (m.total_solved || 0) >= 10).length;
  
  const recentContestAttendedCount = !loadingMentees && mentees.length > 0
    ? mentees.filter(m => m.contest_attended === true || (m.contest_standing && m.contest_standing !== '—' && m.contest_standing !== 'Absent' && m.contest_standing !== 'Not Attended')).length
    : (staff.sunday_contest_attended ?? 0);
  const contestAttendanceRate = assignedCount > 0 ? Math.round((recentContestAttendedCount / assignedCount) * 100) : 0;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      data-drawer="staff-detail"
      className="fixed inset-0 z-[999999] flex justify-center items-end sm:justify-end sm:items-stretch bg-slate-950/60 dark:bg-black/75 backdrop-blur-md animate-fade-in p-0 overflow-x-hidden max-w-full no-drawer-swipe touch-pan-y overscroll-x-none"
      style={{ touchAction: 'pan-y', overscrollBehaviorX: 'none' }}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div
        role="document"
        className="w-full max-w-xl max-w-full h-[92vh] sm:h-[100dvh] bg-white dark:bg-navy-950 sm:border-l border-slate-200 dark:border-navy-700 shadow-2xl p-0 overflow-hidden overflow-x-hidden flex flex-col rounded-t-3xl sm:rounded-none no-drawer-swipe touch-pan-y overscroll-x-none"
        style={{ touchAction: 'pan-y', overscrollBehaviorX: 'none' }}
      >

        {/* Hero Header Profile Section */}
        <div className="relative bg-gradient-to-br from-slate-950 via-blue-950 to-brand-900 text-white overflow-hidden shrink-0 border-b border-white/10 rounded-t-3xl sm:rounded-none">
          <div className="absolute inset-0 opacity-20 pointer-events-none [background-image:linear-gradient(120deg,transparent_0%,rgba(255,255,255,0.16)_48%,transparent_49%),linear-gradient(30deg,transparent_0%,rgba(56,189,248,0.18)_48%,transparent_49%)] [background-size:180px_180px]" />

          {/* Mobile Swipe / Drag Handle Indicator inside dark header */}
          <SwipeHandle onClose={onClose} className="pt-2 pb-0 relative z-30" pillClassName="bg-white/40 hover:bg-white/60" />

          {/* Close button top right */}
          <div className="absolute top-3 sm:top-4 right-3.5 sm:right-4 z-20">
            <button
              onClick={onClose}
              className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center bg-white/10 hover:bg-white/20 active:bg-white/30 text-white rounded-xl backdrop-blur-md transition-all cursor-pointer border border-white/15 shadow-sm active:scale-95 touch-manipulation"
              title="Close drawer"
            >
              <X size={18} />
            </button>
          </div>

          {/* Avatar + Info */}
          <div className="flex items-center gap-3.5 sm:gap-4 px-4 sm:px-6 pt-4 sm:pt-6 pb-5 relative z-10 pr-14 sm:pr-16">
            <div
              className={`relative shrink-0 ${staff.profile_photo ? 'cursor-pointer active:scale-95 hover:scale-105 transition-transform' : ''}`}
              onClick={() => { if (staff.profile_photo) setShowPhotoZoom(true); }}
              title={staff.profile_photo ? 'Tap to view enlarged photo' : ''}
            >
              {staff.profile_photo ? (
                <img
                  src={staff.profile_photo}
                  alt={staff.full_name || staff.username}
                  className="w-20 h-20 rounded-2xl object-cover border-2 border-white/40 shadow-2xl"
                />
              ) : (
                <div className="w-20 h-20 rounded-2xl bg-white/15 backdrop-blur-md text-white font-black flex items-center justify-center text-2xl tracking-wider shadow-2xl border border-white/20">
                  {initials}
                </div>
              )}
              {staff.is_active && (
                <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-emerald-400 border-2 border-[#0a1628] shadow" />
              )}
            </div>

            <div className="min-w-0 flex-1 pb-1">
              {/* Full name (large) with Copy button */}
              <div className="flex items-start gap-2">
                <div className="text-lg sm:text-xl font-black text-white leading-snug break-words select-text" title={displayName}>
                  {displayName}
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyStaffName(displayName)}
                  className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer inline-flex items-center shrink-0 active:scale-95 mt-0.5"
                  title="Copy Staff Name"
                >
                  {copiedStaffName === displayName ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              {/* Username */}
              <div className="text-xs text-slate-300 font-mono break-all mt-0.5 select-text" title={staff.username}>
                @{staff.username}
              </div>
              {/* Email */}
              <p className="text-[11px] text-slate-400 font-medium flex items-start gap-1.5 mt-1" title={staff.email}>
                <Mail size={11} className="text-brand-400 shrink-0 mt-0.5" />
                <span className="break-all leading-snug">{staff.email}</span>
              </p>
              {/* Badges row */}
              <div className="flex items-center gap-2 mt-2.5 flex-wrap">
                <span className="px-2.5 py-0.5 rounded-full bg-white/10 text-slate-200 text-[10px] font-bold border border-white/15">
                  {staff.role || 'Staff Mentor'}
                </span>
                {resolvedDepts.map((d: string, i: number) => (
                  <span key={i} className="px-2.5 py-0.5 rounded-full bg-brand-500/25 text-brand-200 text-[10px] font-bold border border-brand-400/30 uppercase">
                    {d}
                  </span>
                ))}
                {staff.is_active ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> Active Status
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[10px] font-bold">
                    Inactive
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="p-3.5 sm:p-5 space-y-4 sm:space-y-5 flex-1 overflow-y-auto overflow-x-hidden max-w-full bg-slate-50 dark:bg-navy-950">
          {/* Mentorship Workload & Solver Metrics (Only for Mentoring Roles: Faculty, Mentors, Placement Coordinators) */}
          {isMenteeEligible ? (
            <div className="space-y-3">
              <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-300"><Users size={14} /></span>
                  Mentorship Performance Summary
                </span>
                <span className="text-[11px] text-slate-500 font-semibold">
                  Scope: {scopeLabel}
                </span>
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-2 gap-3">
              {/* Assigned Mentees */}
              <div className="bg-white dark:bg-navy-900 p-4 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-sm shadow-slate-200/50 dark:shadow-black/10 relative overflow-hidden">
                <Gauge className="absolute -right-2 -top-2 text-blue-50 dark:text-navy-800" size={58} />
                <div className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1">Assigned Mentees</div>
                <div className="text-xl font-black text-slate-900 dark:text-white">
                  {assignedCount} <span className="text-xs text-slate-400 font-normal">{assignedCount === 1 ? 'student' : 'students'}</span>
                </div>
                <div className="mt-2 text-[10px] font-bold">
                  {assignedCount === 0 ? (
                    <span className="text-slate-600 bg-slate-100 dark:bg-navy-800 dark:text-slate-400 px-2.5 py-1 rounded-full border border-slate-200 dark:border-navy-700">UNALLOCATED (0)</span>
                  ) : activeCount === assignedCount ? (
                    <span className="text-emerald-700 bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300 px-2.5 py-1 rounded-full border border-emerald-300">100% ACTIVE</span>
                  ) : activeCount > 0 ? (
                    <span className="text-blue-700 bg-blue-100 dark:bg-blue-950 dark:text-blue-300 px-2.5 py-1 rounded-full border border-blue-300">ALLOCATED COHORT</span>
                  ) : (
                    <span className="text-amber-700 bg-amber-100 dark:bg-amber-950 dark:text-amber-300 px-2.5 py-1 rounded-full border border-amber-300">PENDING ACTIVITY</span>
                  )}
                </div>
              </div>

              {/* Active Solvers */}
              <div className="bg-white dark:bg-navy-900 p-4 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-sm shadow-slate-200/50 dark:shadow-black/10 relative overflow-hidden">
                <CheckCircle className="absolute -right-2 -top-2 text-emerald-50 dark:text-navy-800" size={58} />
                <div className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1">Active Solvers</div>
                <div className="flex items-baseline gap-1">
                  <div className="text-xl font-black text-emerald-600 dark:text-emerald-400">
                    {activeCount}
                  </div>
                  <div className="text-[11px] text-slate-500">/ {assignedCount} mentees</div>
                </div>
                <div className="mt-2 w-full h-2 rounded-full bg-slate-100 dark:bg-navy-800 overflow-hidden border border-slate-200 dark:border-navy-700">
                  <div className={`h-full rounded-full transition-all duration-500 ${completionRate >= 80 ? 'bg-emerald-500' : completionRate >= 50 ? 'bg-amber-500' : 'bg-rose-500'}`} style={{ width: `${completionRate}%` }} />
                </div>
                <div className="text-[10px] text-slate-700 dark:text-slate-300 mt-1 font-bold text-right">{completionRate}% active conversion</div>
              </div>

              {/* Problems Solved */}
              <div className="bg-white dark:bg-navy-900 p-4 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-sm shadow-slate-200/50 dark:shadow-black/10 relative overflow-hidden">
                <Activity className="absolute -right-2 -top-2 text-blue-50 dark:text-navy-800" size={58} />
                <div className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1">Total Solved</div>
                <div className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Activity size={16} className="text-brand-500" />
                  <span>{totalProblemsSolved}</span>
                </div>
                <div className="mt-2 text-[10px] text-slate-600 dark:text-slate-400 font-bold">
                  {targetCompletedCount} mentees with 10+ solves
                </div>
              </div>

              {/* Recent Contest Attendance */}
              <div className="bg-white dark:bg-navy-900 p-4 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-sm shadow-slate-200/50 dark:shadow-black/10 relative overflow-hidden">
                <Trophy className="absolute -right-2 -top-2 text-amber-50 dark:text-navy-800" size={58} />
                <div className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1 flex items-center justify-between">
                  <span>Sunday Contest</span>
                  <span className="text-[9px] font-mono lowercase text-slate-400 truncate max-w-[120px]">
                    {staff.sunday_contest_session_name || 'verified live'}
                  </span>
                </div>
                <div className="flex items-baseline gap-1">
                  <div className="text-xl font-black text-blue-600 dark:text-blue-400">
                    {recentContestAttendedCount}
                  </div>
                  <div className="text-[11px] text-slate-500 font-semibold">/ {assignedCount} attended</div>
                </div>
                <div className="mt-2 w-full h-2 rounded-full bg-slate-100 dark:bg-navy-800 overflow-hidden border border-slate-200 dark:border-navy-700">
                  <div 
                    className={`h-full rounded-full transition-all duration-500 ${contestAttendanceRate >= 80 ? 'bg-blue-500' : contestAttendanceRate >= 50 ? 'bg-indigo-400' : contestAttendanceRate > 0 ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'}`} 
                    style={{ width: `${contestAttendanceRate}%` }} 
                  />
                </div>
                <div className="text-[10px] text-slate-700 dark:text-slate-300 mt-1 font-bold text-right">{contestAttendanceRate}% turnout</div>
              </div>
            </div>
            </div>
          ) : (
            <div className="space-y-3">
              <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-purple-50 text-purple-600 dark:bg-purple-950/60 dark:text-purple-300"><Shield size={14} /></span>
                  Administrative Scope & Institutional Authority
                </span>
                <span className="text-[11px] text-slate-500 font-semibold font-mono">
                  {(staff as any).institutional_id || 'EXECUTIVE'}
                </span>
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Role Scope */}
                <div className="bg-white dark:bg-navy-900 p-4 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-sm relative overflow-hidden">
                  <Building2 className="absolute -right-2 -top-2 text-purple-50 dark:text-navy-800" size={58} />
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1">Assigned Role</div>
                  <div className="text-lg font-black text-slate-900 dark:text-white break-words">
                    {staff.role || 'Executive'}
                  </div>
                  <div className="mt-2 text-[10.5px] font-bold text-purple-700 dark:text-purple-300">
                    {getRoleScopeSubtitle(staff.role)}
                  </div>
                </div>

                {/* Jurisdiction / Department */}
                <div className="bg-white dark:bg-navy-900 p-4 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-sm relative overflow-hidden">
                  <Shield className="absolute -right-2 -top-2 text-indigo-50 dark:text-navy-800" size={58} />
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider mb-1">Administrative Scope</div>
                  <div className="text-lg font-black text-indigo-600 dark:text-indigo-400 break-words">
                    {scopeLabel}
                  </div>
                  <div className="mt-2 text-[10.5px] font-bold text-slate-500">
                    {isInstitutionalScope ? 'Executive / Leadership Portfolio' : 'Departmental Academic Portfolio'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Mentee Activity Summary */}
          <div className="space-y-3">
            <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
              <Code size={15} className="text-brand-500" /> Activity & Verification Meta
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white dark:bg-navy-900 p-4 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-sm">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-300 flex items-center justify-center shrink-0 border border-purple-200 dark:border-purple-800">
                  <Clock size={16} />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Staff Last Active</div>
                  <div className="text-xs font-extrabold text-slate-900 dark:text-white break-words">{lastActiveDisplay}</div>
                </div>
              </div>
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0 border border-amber-200 dark:border-amber-800">
                  <Calendar size={16} />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Account Created</div>
                  <div className="text-xs font-extrabold text-slate-900 dark:text-white break-words">{accountCreatedDisplay}</div>
                </div>
              </div>
              {phoneDisplay && (
                <div className="flex items-center gap-3 min-w-0 sm:col-span-2 pt-2 border-t border-slate-100 dark:border-navy-800">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-300 flex items-center justify-center shrink-0 border border-emerald-200 dark:border-emerald-800">
                    <Phone size={16} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Direct Contact</div>
                    <a
                      href={`tel:${formatE164Phone(staffAny.phone_number)}`}
                      className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300 hover:underline"
                    >
                      {phoneDisplay}
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Assigned Students Detailed List (Only for Mentoring Roles) */}
          {isMenteeEligible && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-display text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                  <Briefcase size={15} className="text-brand-500" /> 
                  Assigned Mentees Directory ({mentees.length})
                </h4>
              <div className="flex items-center gap-2">
                {loadingMentees ? (
                  <span className="text-[10px] text-brand-600 font-bold flex items-center gap-1 animate-pulse">
                    <RefreshCw size={11} className="animate-spin" /> Loading mentees...
                  </span>
                ) : (
                  <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                    <span className="hidden md:inline">↔ Swipe Table</span>
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-navy-800 overflow-hidden bg-white dark:bg-navy-900 shadow-sm">
              {mentees.length === 0 ? (
                <div className="p-8 text-center flex flex-col items-center justify-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                    <Users size={22} />
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-black text-slate-800 dark:text-slate-200">
                      {loadingMentees ? 'Fetching assigned mentees...' : 'No Students Assigned Yet'}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                      {loadingMentees
                        ? 'Retrieving cohort records from the database...'
                        : 'This faculty mentor currently has 0 allocated mentees. Click below to assign students.'}
                    </p>
                  </div>
                  {!loadingMentees && (
                    <button
                      onClick={onManageAllocation}
                      className="mt-2 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black shadow-md shadow-brand-600/25 transition cursor-pointer flex items-center gap-1.5"
                    >
                      <Users size={13} />
                      <span>Allocate Students Now</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* MOBILE VIEW (Smooth vertical touch cards, ZERO horizontal scrolling or clipping) */}
                  <div className="block md:hidden divide-y divide-slate-100 dark:divide-navy-800 max-h-[380px] overflow-y-auto overscroll-contain">
                    {mentees.map(s => {
                      const isStudentActive = (s.total_solved || 0) > 0 || s.is_active || s.status === 'ACTIVE';
                      const isContestAttended = s.contest_attended || (s.contest_standing && s.contest_standing !== '—' && s.contest_standing !== 'Absent' && s.contest_standing !== 'Not Attended');
                      const standing = s.contest_standing;
                      const isFraction = standing && /^\d+\/\d+$/.test(standing);
                      const isRank = standing && /^\d+$/.test(standing);

                      return (
                        <div
                          key={s.id}
                          onClick={() => onSelectStudent && onSelectStudent(s)}
                          className="p-3.5 hover:bg-slate-50 dark:hover:bg-navy-800/60 transition-colors space-y-2.5 cursor-pointer"
                        >
                          {/* Row 1: Student Name, Reg No & Status */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="font-extrabold text-slate-900 dark:text-white text-xs leading-snug truncate" title={s.name}>
                                {s.name}
                              </div>
                              <div className="text-[10.5px] font-mono font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                                {s.reg_no}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {isStudentActive ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold border border-emerald-200/80 dark:border-emerald-800/80 shadow-2xs">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                                  <span>Active</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-navy-800 text-slate-500 dark:text-slate-400 text-[10px] font-bold border border-slate-200 dark:border-navy-700">
                                  <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />
                                  <span>Inactive</span>
                                </span>
                              )}
                              {onSelectStudent && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectStudent(s);
                                  }}
                                  className="px-2 py-0.5 rounded-lg bg-brand-50 hover:bg-brand-600 text-brand-700 hover:text-white dark:bg-brand-950 dark:text-brand-300 dark:hover:bg-brand-600 text-[10px] font-bold transition border border-brand-200 dark:border-brand-800"
                                >
                                  Inspect →
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Row 2: 3-Pill Clean Metrics */}
                          <div className="grid grid-cols-3 gap-2 text-center pt-0.5">
                            {/* Year & Dept */}
                            <div className="p-2 rounded-xl bg-slate-50 dark:bg-navy-950/60 border border-slate-200/70 dark:border-navy-800 flex flex-col justify-center">
                              <span className="text-[9px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Cohort</span>
                              <span className="text-[11px] font-black text-slate-800 dark:text-slate-200 truncate mt-0.5">
                                {s.year_level || 'N/A'}
                              </span>
                              {s.department_code && (
                                <span className="text-[9px] font-mono font-bold text-slate-500 dark:text-slate-400 truncate">
                                  {s.department_code}
                                </span>
                              )}
                            </div>

                            {/* Solved Problems */}
                            <div className="p-2 rounded-xl bg-slate-50 dark:bg-navy-950/60 border border-slate-200/70 dark:border-navy-800 flex flex-col justify-center">
                              <span className="text-[9px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Solved</span>
                              <span className="text-[12px] font-black text-slate-900 dark:text-white font-mono mt-0.5">
                                {s.total_solved || 0}
                              </span>
                              {s.easy_solved !== undefined && (
                                <span className="text-[8.5px] font-mono font-medium text-slate-500 dark:text-slate-400 truncate">
                                  {s.easy_solved}E/{s.medium_solved || 0}M/{s.hard_solved || 0}H
                                </span>
                              )}
                            </div>

                            {/* Sunday Contest */}
                            <div className="p-2 rounded-xl bg-slate-50 dark:bg-navy-950/60 border border-slate-200/70 dark:border-navy-800 flex flex-col justify-center items-center">
                              <span className="text-[9px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Contest</span>
                              <div className="mt-0.5">
                                {isContestAttended ? (
                                  <span title={standing ? `Sunday Contest Result: ${standing}` : "Attended"} className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-blue-500 dark:bg-blue-600 text-white text-[10px] font-black shadow-xs">
                                    {isFraction || isRank ? standing : 'Attended'}
                                  </span>
                                ) : (
                                  <span className="text-slate-600 dark:text-slate-300 font-bold text-xs">—</span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* DESKTOP VIEW (Table view for md screens and above) */}
                  <div className="hidden md:block max-h-80 overflow-y-auto overflow-x-auto scrollbar-thin">
                    <table className="w-full min-w-[500px] text-left text-xs border-collapse">
                      <thead className="bg-slate-100/90 dark:bg-navy-800/90 backdrop-blur-sm text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 sticky top-0 z-10 border-b border-slate-200 dark:border-navy-700">
                        <tr>
                          <th className="py-2.5 px-3 text-left min-w-[130px]">Student Info</th>
                          <th className="py-2.5 px-2 text-center whitespace-nowrap min-w-[80px]">Year & Dept</th>
                          <th className="py-2.5 px-2 text-right whitespace-nowrap min-w-[70px]">Solved</th>
                          <th className="py-2.5 px-2 text-center whitespace-nowrap min-w-[105px]" title="Sunday Contest Performance">
                            Sunday Contest
                          </th>
                          <th className="py-2.5 px-2.5 text-center whitespace-nowrap min-w-[75px]">Status</th>
                          {onSelectStudent && <th className="py-2.5 px-2 text-center whitespace-nowrap min-w-[70px]">Action</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-navy-800 font-sans">
                        {mentees.map(s => {
                          const isStudentActive = (s.total_solved || 0) > 0 || s.is_active || s.status === 'ACTIVE';
                          const isContestAttended = s.contest_attended || (s.contest_standing && s.contest_standing !== '—' && s.contest_standing !== 'Absent' && s.contest_standing !== 'Not Attended');
                          return (
                            <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-navy-800/80 transition-colors">
                              {/* Student Info */}
                              <td className="py-2.5 px-3 min-w-0">
                                <div className="font-extrabold text-slate-900 dark:text-white text-[11px] leading-tight truncate max-w-[140px] sm:max-w-[170px]" title={s.name}>
                                  {s.name}
                                </div>
                                <div className="text-[9.5px] font-mono font-bold text-amber-600 dark:text-amber-400 mt-0.5 tracking-tight truncate">
                                  {s.reg_no}
                                </div>
                              </td>

                              {/* Year & Dept */}
                              <td className="py-2.5 px-2 text-center whitespace-nowrap">
                                <div className="font-extrabold text-slate-800 dark:text-slate-200 text-[11px] leading-tight">
                                  {s.year_level || 'N/A'}
                                </div>
                                {s.department_code && (
                                  <div className="text-[9px] font-mono font-bold text-slate-600 dark:text-slate-400 leading-tight mt-0.5">
                                    ({s.department_code})
                                  </div>
                                )}
                              </td>

                              {/* Solved Count */}
                              <td className="py-2.5 px-2 text-right whitespace-nowrap">
                                <div className="font-black text-slate-900 dark:text-white text-xs">
                                  {s.total_solved || 0}
                                </div>
                                {s.easy_solved !== undefined && (
                                  <div className="text-[8.5px] font-mono font-medium text-slate-600 dark:text-slate-400 mt-0.5">
                                    {s.easy_solved}E/{s.medium_solved || 0}M/{s.hard_solved || 0}H
                                  </div>
                                )}
                              </td>

                              {/* Sunday Contest — Score fraction pill */}
                              <td className="py-2.5 px-2 text-center whitespace-nowrap">
                                {isContestAttended ? (() => {
                                  // Parse rank/score from contest_standing if available (e.g. "1/4", "Rank 3")
                                  const standing = s.contest_standing;
                                  const isFraction = standing && /^\d+\/\d+$/.test(standing);
                                  const isRank = standing && /^\d+$/.test(standing);
                                  return (
                                    <span
                                      title={standing || 'Attended'}
                                      className="inline-flex items-center justify-center min-w-[38px] px-2.5 py-0.5 rounded-full bg-blue-500 dark:bg-blue-600 text-white text-[10px] font-black shadow-sm shadow-blue-500/30"
                                    >
                                      {isFraction || isRank
                                        ? standing
                                        : 'Attended'}
                                    </span>
                                  );
                                })() : (
                                  <span className="inline-flex items-center justify-center min-w-[28px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300 text-[9px] font-bold border border-slate-200 dark:border-navy-700">
                                    —
                                  </span>
                                )}
                              </td>

                              {/* Status */}
                              <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                                {isStudentActive ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 text-[9.5px] font-extrabold border border-emerald-200/80 dark:border-emerald-800/80 shadow-2xs">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                                    <span>Active</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-navy-800 text-slate-500 dark:text-slate-400 text-[9.5px] font-bold border border-slate-200 dark:border-navy-700">
                                    <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />
                                    <span>Inactive</span>
                                  </span>
                                )}
                              </td>

                              {/* Optional Action */}
                              {onSelectStudent && (
                                <td className="py-2.5 px-1.5 text-center whitespace-nowrap">
                                  <button
                                    onClick={() => onSelectStudent(s)}
                                    className="px-2 py-0.5 rounded-lg bg-brand-50 hover:bg-brand-600 text-brand-700 hover:text-white dark:bg-brand-950 dark:text-brand-300 dark:hover:bg-brand-600 font-bold text-[9.5px] transition cursor-pointer border border-brand-200 dark:border-brand-800"
                                  >
                                    Inspect →
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-3.5 sm:p-4 border-t border-slate-200 dark:border-navy-700 bg-white/95 dark:bg-navy-950/95 backdrop-blur-md shrink-0 safe-area-pb">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            {/* Desktop Close button */}
            <button 
              type="button"
              onClick={onClose}
              className="hidden sm:inline-flex px-4 py-2.5 bg-slate-100 dark:bg-navy-800 hover:bg-slate-200 dark:hover:bg-navy-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold transition cursor-pointer border border-slate-200 dark:border-navy-700 items-center justify-center"
            >
              Close Drawer
            </button>

            {/* Primary Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {onFilterDashboard && (
                <button
                  type="button"
                  onClick={() => {
                    onFilterDashboard(staff.id);
                    onClose();
                  }}
                  className="flex-1 sm:flex-initial px-4 py-2.5 bg-brand-50 hover:bg-brand-100 dark:bg-brand-950/80 active:bg-brand-100 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-800 rounded-xl text-xs font-black transition cursor-pointer flex items-center justify-center gap-1.5 shadow-2xs active:scale-98 touch-manipulation"
                >
                  <Eye size={14} className="text-brand-600 dark:text-brand-400" />
                  <span>Filter Dashboard</span>
                </button>
              )}
              {isMenteeEligible && (
                <button 
                  type="button"
                  onClick={onManageAllocation}
                  className="flex-1 sm:flex-initial px-5 py-2.5 bg-brand-600 hover:bg-brand-700 active:bg-brand-800 text-white rounded-xl text-xs font-extrabold transition shadow-lg shadow-brand-600/25 cursor-pointer flex items-center justify-center gap-1.5 active:scale-98 touch-manipulation"
                >
                  <Users size={14} />
                  <span>Manage Allocation</span>
                </button>
              )}
              {!isMenteeEligible && onEditStaff && (
                <button
                  type="button"
                  onClick={onEditStaff}
                  className="flex-1 sm:flex-initial px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-xl text-xs font-extrabold transition shadow-lg shadow-indigo-600/25 cursor-pointer flex items-center justify-center gap-1.5 active:scale-98 touch-manipulation"
                >
                  <Edit2 size={14} />
                  <span>Edit Account &amp; Scope</span>
                </button>
              )}
            </div>

            {/* Mobile Close button */}
            <button 
              type="button"
              onClick={onClose}
              className="sm:hidden w-full py-2 bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-navy-700 rounded-xl text-xs font-bold transition cursor-pointer border border-slate-200 dark:border-navy-700 flex items-center justify-center active:scale-98 touch-manipulation"
            >
              Close Drawer
            </button>
          </div>
        </div>
      </div>

      {/* Full Screen Photo Lightbox for Mobile APK & Desktop */}
      {showPhotoZoom && staff.profile_photo && (
        <div 
          className="fixed inset-0 z-[100060] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md animate-fade-in select-none"
          onClick={() => setShowPhotoZoom(false)}
        >
          <div 
            className="bg-slate-950/95 dark:bg-black/95 p-4 sm:p-5 rounded-3xl border border-slate-700/80 shadow-2xl max-w-sm w-full flex flex-col items-center space-y-4 relative animate-modal-content"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="min-w-0 flex-1 pr-2">
                <h4 className="text-sm font-black text-white truncate">{displayName}</h4>
                <p className="text-[10px] text-slate-400 font-mono">{scopeLabel} • {staff.role || 'Faculty'}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowPhotoZoom(false)}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
                title="Close preview"
              >
                <X size={16} />
              </button>
            </div>

            <div className="w-full max-h-[60vh] flex items-center justify-center overflow-hidden rounded-2xl bg-slate-900 border border-slate-800/80 p-1">
              <img
                src={staff.profile_photo}
                alt={staff.full_name || staff.username}
                className="max-h-[55vh] w-auto max-w-full object-contain rounded-xl shadow-2xl"
              />
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};

