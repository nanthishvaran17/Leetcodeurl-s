import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import {
  Search, UserPlus, Edit2, Shield, Ban, CheckCircle, RefreshCcw, UserX,
  AlertCircle, Building2, Mail, Check, X, Trash2, Phone,
  Lock, Eye, Users, Copy, MoreVertical, LayoutList, LayoutGrid,
  MessageCircle, ArrowUpDown, Filter, ChevronRight
} from 'lucide-react';
import api from '../../services/api';
import { useNotification } from '../../context/NotificationContext';
import { useAuth } from '../../context/AuthContext';
import { useDepartments } from '../../contexts/DepartmentContext';
import { GlobalModalBackdrop } from '../GlobalModalBackdrop';
import { SwipeHandle } from '../SwipeHandle';
import { CreateStaffModal } from './CreateStaffModal';
import { EditStaffModal } from './EditStaffModal';
import { StaffDetailDrawer } from './StaffDetailDrawer';
import { isRoleEligibleForMentees, formatStaffName, getStaffInitials } from '../../utils/staffRoleUtils';
export { formatStaffName, getStaffInitials };
import { copyToClipboard } from '../../utils/clipboard';
import {
  formatDisplayPhone,
  formatE164Phone,
  isValidWhatsAppPhone,
  buildWhatsAppDirectUrl
} from '../../utils/phoneUtils';

let cachedStaffList: any[] | null = null;

const MOBILE_VIEW_STORAGE_KEY = 'nec_staff_mgmt_mobile_view';

type RoleCategory =
  | 'FACULTY'
  | 'STAFF'
  | 'HOD'
  | 'STC'
  | 'PLC'
  | 'PRINCIPAL'
  | 'MANAGEMENT'
  | 'ADMIN'
  | 'SUPER_ADMIN';
type RoleFilter = 'ALL' | RoleCategory;
type StatusFilter = 'ALL' | 'ACTIVE' | 'SUSPENDED';
type SortMode = 'NAME_ASC' | 'MENTEES_DESC' | 'ROLE_PRIORITY';
type MobileViewMode = 'list' | 'cards';

const getRoleCategory = (role?: string): RoleCategory => {
  const r = (role || '').trim().toUpperCase();
  if (r.includes('SUPER')) return 'SUPER_ADMIN';
  if (r.includes('ADMIN')) return 'ADMIN';
  if (r.includes('PRINCIPAL')) return 'PRINCIPAL';
  if (r.includes('MANAGEMENT') || r.includes('DIRECTOR') || r.includes('DEAN')) return 'MANAGEMENT';
  if (r.includes('HOD')) return 'HOD';
  if (r.includes('PLACEMENT') || r === 'PLC') return 'PLC';
  if (r.includes('STUDENT') || r === 'STC') return 'STC';
  if (r.includes('FAC')) return 'FACULTY';
  return 'STAFF';
};

const getRolePriority = (role?: string): number => {
  const cat = getRoleCategory(role);
  const order: Record<RoleCategory, number> = {
    SUPER_ADMIN: 1,
    PRINCIPAL: 2,
    MANAGEMENT: 3,
    ADMIN: 4,
    HOD: 5,
    PLC: 6,
    STC: 7,
    FACULTY: 8,
    STAFF: 9
  };
  return order[cat] ?? 10;
};

const getRoleBadgeClasses = (roleName: string, variant: 'compact' | 'table' = 'compact'): string => {
  const cat = getRoleCategory(roleName);
  if (cat === 'SUPER_ADMIN') {
    return variant === 'table'
      ? 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800'
      : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20';
  }
  if (cat === 'PRINCIPAL') {
    return variant === 'table'
      ? 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-800'
      : 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20';
  }
  if (cat === 'MANAGEMENT') {
    return variant === 'table'
      ? 'bg-slate-200 text-slate-800 border-slate-300 dark:bg-slate-700 dark:text-slate-200 dark:border-slate-600'
      : 'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/25';
  }
  if (cat === 'ADMIN') {
    return variant === 'table'
      ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-800'
      : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/25';
  }
  if (cat === 'HOD') {
    return variant === 'table'
      ? 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950/70 dark:text-purple-300 dark:border-purple-800'
      : 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20';
  }
  if (cat === 'STC') {
    return variant === 'table'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800'
      : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20';
  }
  if (cat === 'PLC') {
    return variant === 'table'
      ? 'bg-cyan-100 text-cyan-800 border-cyan-300 dark:bg-cyan-950/70 dark:text-cyan-300 dark:border-cyan-800'
      : 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border-cyan-500/20';
  }
  if (cat === 'FACULTY') {
    return variant === 'table'
      ? 'bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800'
      : 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20';
  }
  return variant === 'table'
    ? 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800'
    : 'bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/20';
};

const getDeptBadgeClasses = (deptCode: string): string => {
  const upper = deptCode.toUpperCase();
  if (upper.includes('CS') || upper.includes('CYBER')) {
    return 'bg-cyan-50 text-cyan-800 border-cyan-300 dark:bg-cyan-950/70 dark:text-cyan-300 dark:border-cyan-800';
  }
  if (upper.includes('IOT')) {
    return 'bg-indigo-50 text-indigo-800 border-indigo-300 dark:bg-indigo-950/70 dark:text-indigo-300 dark:border-indigo-800';
  }
  if (upper.includes('AIDS') || upper.includes('AI')) {
    return 'bg-purple-50 text-purple-800 border-purple-300 dark:bg-purple-950/70 dark:text-purple-300 dark:border-purple-800';
  }
  if (upper === 'IT') {
    return 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
};

export const StaffManagement: React.FC = () => {
  const [staffList, setStaffList] = useState<any[]>(cachedStaffList || []);
  const { departments } = useDepartments();
  const [loading, setLoading] = useState(!cachedStaffList);
  const [refreshing, setRefreshing] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [deletingStaff, setDeletingStaff] = useState<any | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [togglingStatusStaff, setTogglingStatusStaff] = useState<any | null>(null);
  const [isTogglingStatus, setIsTogglingStatus] = useState(false);
  const [selectedStaffId, setSelectedStaffId] = useState<number | string | null>(null);
  const [selectedStaffObj, setSelectedStaffObj] = useState<any | null>(null);
  const [viewingStaff, setViewingStaff] = useState<any | null>(null);
  const [actionSheetStaff, setActionSheetStaff] = useState<any | null>(null);
  const [previewingPhoto, setPreviewingPhoto] = useState<{ url: string; name: string; role?: string; id?: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [errorState, setErrorState] = useState<{ type: 'API_ERROR' | 'FORBIDDEN' | 'NETWORK_ERROR'; message: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');
  const [deptFilter, setDeptFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [menteeFilterMode, setMenteeFilterMode] = useState<'OFF' | 'WITH_MENTEES' | 'ALL_ELIGIBLE'>('OFF');
  const [sortMode, setSortMode] = useState<SortMode>('NAME_ASC');
  const [showExtraFilters, setShowExtraFilters] = useState(false);
  const [mobileView, setMobileView] = useState<MobileViewMode>(() => {
    try {
      const saved = localStorage.getItem(MOBILE_VIEW_STORAGE_KEY);
      return saved === 'cards' ? 'cards' : 'list';
    } catch {
      return 'list';
    }
  });

  const { notify } = useNotification();
  const { user: currentUser } = useAuth();
  const canDeleteStaff = ['super admin', 'admin'].includes((currentUser?.role || '').toLowerCase());

  // Single Source of Truth: Derive selected staff directly from staffList or selected object fallback
  const editingStaff = useMemo(() => {
    if (selectedStaffId === null && !selectedStaffObj) return null;
    const targetId = selectedStaffId ?? selectedStaffObj?.id ?? selectedStaffObj?.user_id;
    if (targetId === null || targetId === undefined) return selectedStaffObj || null;
    const found = staffList.find(s => String(s.id) === String(targetId) || String(s.user_id || s.id) === String(targetId));
    return found || selectedStaffObj || null;
  }, [staffList, selectedStaffId, selectedStaffObj]);

  const handleMobileViewChange = (mode: MobileViewMode) => {
    setMobileView(mode);
    try {
      localStorage.setItem(MOBILE_VIEW_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  };

  const handleCopyValue = async (value: string, key: string, label: string, e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    if (!value) return;
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopiedKey(key);
      notify.success('Copied to Clipboard', `${label}: "${value}"`, { category: 'ADMIN', duration: 2000 });
      setTimeout(() => {
        setCopiedKey(prev => (prev === key ? null : prev));
      }, 2000);
    } else {
      notify.error('Copy Failed', 'Unable to copy to clipboard', { category: 'ADMIN' });
    }
  };

  const handleOpenEditModal = (staff: any) => {
    if (staff) {
      setSelectedStaffObj(staff);
      setSelectedStaffId(staff.id ?? staff.user_id ?? null);
    }
  };

  useEffect(() => {
    fetchStaff();
  }, []);

  const fetchStaff = async (silent = false) => {
    if (!silent && !cachedStaffList) setLoading(true);
    if (silent) setRefreshing(true);
    setErrorState(null);
    try {
      const res = await api.get('/admin/staff-list');
      if (res.data && Array.isArray(res.data)) {
        setStaffList(res.data);
        cachedStaffList = res.data;
      } else {
        setStaffList([]);
        cachedStaffList = [];
      }
    } catch (err: any) {
      if (axios.isCancel(err) || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
        return;
      }
      console.error('Failed to load staff list:', err);
      const status = err.response?.status;
      if (status === 403) {
        setErrorState({
          type: 'FORBIDDEN',
          message: 'You do not have permission to view staff accounts.'
        });
      } else if (!err.response) {
        setErrorState({
          type: 'NETWORK_ERROR',
          message: 'Connection to the administration service failed.'
        });
      } else {
        setErrorState({
          type: 'API_ERROR',
          message: err.response?.data?.detail || 'Unable to load staff accounts.'
        });
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const getStaffDepartmentBadges = (staff: any): string[] => {
    if (Array.isArray(staff.hod_department_ids) && staff.hod_department_ids.length > 0) {
      const mapped = staff.hod_department_ids
        .map((did: any) => {
          const found = departments.find(d => String(d.id) === String(did));
          if (found) return found.code;
          if (Number(did) === 1) return 'CSE(CS)';
          if (Number(did) === 2) return 'CSE(IOT)';
          if (Number(did) === 3) return 'AIDS';
          if (Number(did) === 4) return 'IT';
          return `DEPT-${did}`;
        })
        .filter(Boolean);
      if (mapped.length > 0) return mapped;
    }

    if (Array.isArray(staff.departments) && staff.departments.length > 0) {
      return staff.departments;
    }

    if (staff.department && (staff.department.includes('/') || staff.department.includes(','))) {
      return staff.department.split(/[/,]/).map((s: string) => s.trim()).filter(Boolean);
    }

    if (staff.department) return [staff.department];
    if (Number(staff.department_id) === 1) return ['CSE(CS)'];
    if (Number(staff.department_id) === 2) return ['CSE(IOT)'];

    return ['INSTITUTIONAL'];
  };

  // Summary counts & dynamic department options
  const summaryStats = useMemo(() => {
    const roleCounts: Record<RoleCategory, number> = {
      FACULTY: 0,
      STAFF: 0,
      HOD: 0,
      STC: 0,
      PLC: 0,
      PRINCIPAL: 0,
      MANAGEMENT: 0,
      ADMIN: 0,
      SUPER_ADMIN: 0
    };
    let activeCount = 0;
    let suspendedCount = 0;
    let totalMentees = 0;
    let mentorCount = 0;
    let activeMentorCount = 0;
    const deptSet = new Set<string>();

    staffList.forEach((s) => {
      const cat = getRoleCategory(s.role);
      roleCounts[cat] += 1;
      if (s.is_active) activeCount += 1;
      else suspendedCount += 1;

      if (isRoleEligibleForMentees(s.role, s.mentoring_role)) {
        mentorCount += 1;
        const count = Number(s.assigned_count || 0);
        totalMentees += count;
        if (count > 0) activeMentorCount += 1;
      }

      getStaffDepartmentBadges(s).forEach((d) => {
        if (d && d !== 'INSTITUTIONAL') deptSet.add(d);
      });
    });

    return {
      total: staffList.length,
      roleCounts,
      activeCount,
      suspendedCount,
      totalMentees,
      mentorCount,
      activeMentorCount,
      availableDepts: Array.from(deptSet).sort()
    };
  }, [staffList, departments]);

  const filteredStaff = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();

    const filtered = staffList.filter((s) => {
      if (roleFilter !== 'ALL' && getRoleCategory(s.role) !== roleFilter) {
        return false;
      }

      if (statusFilter === 'ACTIVE' && !s.is_active) return false;
      if (statusFilter === 'SUSPENDED' && s.is_active) return false;
      if (menteeFilterMode === 'WITH_MENTEES' && !(Number(s.assigned_count || 0) > 0)) return false;
      if (menteeFilterMode === 'ALL_ELIGIBLE' && !isRoleEligibleForMentees(s.role, s.mentoring_role)) return false;

      if (deptFilter !== 'ALL') {
        const badges = getStaffDepartmentBadges(s);
        if (!badges.includes(deptFilter)) return false;
      }

      if (q) {
        const haystack = [
          s.username,
          s.full_name,
          s.email,
          s.institutional_id,
          s.department,
          s.phone_number,
          s.designation,
          s.role,
          ...getStaffDepartmentBadges(s)
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === 'MENTEES_DESC') {
        const diff = (b.assigned_count || 0) - (a.assigned_count || 0);
        if (diff !== 0) return diff;
      } else if (sortMode === 'ROLE_PRIORITY') {
        const diff = getRolePriority(a.role) - getRolePriority(b.role);
        if (diff !== 0) return diff;
      }
      return formatStaffName(a.full_name, a.username).localeCompare(formatStaffName(b.full_name, b.username));
    });
  }, [staffList, roleFilter, deptFilter, statusFilter, menteeFilterMode, searchQuery, sortMode, departments]);

  const hasActiveFilters = Boolean(searchQuery.trim()) || roleFilter !== 'ALL' || deptFilter !== 'ALL' || statusFilter !== 'ALL' || menteeFilterMode !== 'OFF' || sortMode !== 'NAME_ASC';

  const clearAllFilters = () => {
    setSearchQuery('');
    setRoleFilter('ALL');
    setDeptFilter('ALL');
    setStatusFilter('ALL');
    setMenteeFilterMode('OFF');
    setSortMode('NAME_ASC');
  };

  const handleToggleMenteesFilter = () => {
    setMenteeFilterMode(prev => {
      const next = prev === 'OFF' ? 'WITH_MENTEES' : 'OFF';
      if (next === 'WITH_MENTEES') {
        setSortMode('MENTEES_DESC');
        if (roleFilter !== 'ALL') {
          const hasMatchingMentorsInRole = staffList.some(
            s => getRoleCategory(s.role) === roleFilter && Number(s.assigned_count || 0) > 0
          );
          if (!hasMatchingMentorsInRole) {
            setRoleFilter('ALL');
          }
        }
      } else if (sortMode === 'MENTEES_DESC') {
        setSortMode('NAME_ASC');
      }
      return next;
    });
  };

  const confirmToggleStatus = async () => {
    if (!togglingStatusStaff) return;
    const nextActive = !togglingStatusStaff.is_active;
    setIsTogglingStatus(true);
    try {
      await api.patch(`/admin/staff/${togglingStatusStaff.id}`, { is_active: nextActive });
      setStaffList(prev =>
        prev.map(s => (String(s.id) === String(togglingStatusStaff.id) ? { ...s, is_active: nextActive } : s))
      );
      notify.success(
        `Staff account ${nextActive ? 'activated' : 'suspended'}.`,
        formatStaffName(togglingStatusStaff.full_name, togglingStatusStaff.username),
        { category: 'ADMIN' }
      );
      setTogglingStatusStaff(null);
      fetchStaff(true);
      window.dispatchEvent(new CustomEvent('nec_staff_updated'));
    } catch (err: any) {
      notify.error(err.response?.data?.detail || 'Failed to update status.', '', { category: 'ADMIN' });
    } finally {
      setIsTogglingStatus(false);
    }
  };

  const confirmDeleteStaff = async () => {
    if (!deletingStaff) return;
    setIsDeleting(true);
    try {
      const res = await api.delete(`/admin/staff/${deletingStaff.id}`);
      setStaffList(prev => prev.filter(staff => staff.id !== deletingStaff.id));
      notify.success(
        'Moved to Recycle Bin',
        res.data?.message || `Staff account '${deletingStaff.username}' moved to Recycle Bin.`,
        { category: 'ADMIN' }
      );
      setDeletingStaff(null);
      window.dispatchEvent(new CustomEvent('nec_staff_updated'));
    } catch (err: any) {
      console.error('Failed to delete staff:', err);
      notify.error(err.response?.data?.detail || 'Failed to delete staff account.', '', { category: 'ADMIN' });
    } finally {
      setIsDeleting(false);
    }
  };

  const renderAvatar = (staff: any, displayName: string, initials: string, instId: string, sizeClass = 'w-10 h-10') => (
    <div
      className={`relative shrink-0 ${staff.profile_photo ? 'cursor-pointer hover:scale-105 active:scale-95 transition-transform' : ''}`}
      onClick={(e) => {
        if (staff.profile_photo) {
          e.stopPropagation();
          setPreviewingPhoto({
            url: staff.profile_photo,
            name: displayName,
            role: staff.role,
            id: instId
          });
        }
      }}
      title={staff.profile_photo ? 'Tap to view enlarged photo' : ''}
    >
      {staff.profile_photo ? (
        <img
          src={staff.profile_photo}
          alt={displayName}
          className={`${sizeClass} rounded-xl object-cover border-2 border-indigo-500/35 shadow-2xs bg-white dark:bg-navy-950`}
        />
      ) : (
        <div className={`${sizeClass} rounded-xl bg-gradient-to-tr from-brand-600 via-indigo-600 to-purple-600 text-white font-black text-xs flex items-center justify-center shadow-2xs uppercase tracking-wider border border-white/20`}>
          {initials}
        </div>
      )}
      <span
        className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white dark:border-slate-900 ${
          staff.is_active ? 'bg-emerald-500' : 'bg-rose-500'
        }`}
        title={staff.is_active ? 'Active' : 'Suspended'}
      />
    </div>
  );

  return (
    <div className="space-y-3.5 sm:space-y-5 pb-32 md:pb-8">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-indigo-500/10 dark:bg-indigo-500/20 border border-indigo-500/20 flex items-center justify-center shrink-0">
                <Shield className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              </span>
              <span>Staff Directory & Access</span>
            </h2>
            {!loading && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-black bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/80">
                {staffList.length} Members
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Tap any staff member to inspect mentees, contact directly, or manage roles & access.
          </p>
        </div>

        <div className="flex items-center gap-2 self-stretch sm:self-auto">
          {canDeleteStaff && (
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('nec_open_settings_section', { detail: 'recycle_bin' }))}
              className="h-10 px-3 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/80 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/50 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95"
              title="Open Admin Recycle Bin (Restore or Permanently Delete)"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Recycle Bin</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => fetchStaff(true)}
            disabled={loading || refreshing}
            className="h-10 px-3 rounded-xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-navy-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
            title="Refresh staff directory"
          >
            <RefreshCcw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-indigo-500' : ''}`} />
            <span className="hidden sm:inline">Sync</span>
          </button>
          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="flex-1 sm:flex-initial h-10 flex items-center justify-center gap-2 px-4 bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white rounded-xl font-bold text-xs shadow-md shadow-brand-500/20 transition-all cursor-pointer active:scale-[0.98]"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add Staff Member</span>
          </button>
        </div>
      </div>

      {/* Quick Interactive KPI Strip */}
      {!loading && !errorState && staffList.length > 0 && (
        <div className="grid grid-cols-4 gap-1.5 sm:gap-3">
          <button
            type="button"
            onClick={clearAllFilters}
            className={`text-center flex flex-col items-center justify-center py-2.5 px-1.5 sm:p-3 rounded-xl sm:rounded-2xl border transition-all cursor-pointer active:scale-[0.98] ${
              statusFilter === 'ALL' && roleFilter === 'ALL' && deptFilter === 'ALL' && menteeFilterMode === 'OFF'
                ? 'bg-indigo-50/70 dark:bg-indigo-950/30 border-indigo-300/80 dark:border-indigo-700/60 shadow-2xs'
                : 'bg-white dark:bg-navy-900/70 border-slate-200/80 dark:border-navy-700/80 hover:border-indigo-300'
            }`}
          >
            <span className="text-[8.5px] sm:text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 block leading-tight">
              Total
            </span>
            <span className="text-base sm:text-lg font-black text-slate-900 dark:text-white leading-tight block mt-1">
              {summaryStats.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter(prev => (prev === 'ACTIVE' ? 'ALL' : 'ACTIVE'))}
            className={`text-center flex flex-col items-center justify-center py-2.5 px-1.5 sm:p-3 rounded-xl sm:rounded-2xl border transition-all cursor-pointer active:scale-[0.98] ${
              statusFilter === 'ACTIVE'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400 dark:border-emerald-700 ring-2 ring-emerald-500/20'
                : 'bg-white dark:bg-navy-900/70 border-slate-200/80 dark:border-navy-700/80 hover:border-emerald-300'
            }`}
          >
            <span className="text-[8.5px] sm:text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400 block leading-tight">
              Active
            </span>
            <span className="text-base sm:text-lg font-black text-emerald-700 dark:text-emerald-300 leading-tight block mt-1">
              {summaryStats.activeCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter(prev => (prev === 'SUSPENDED' ? 'ALL' : 'SUSPENDED'))}
            className={`text-center flex flex-col items-center justify-center py-2.5 px-1.5 sm:p-3 rounded-xl sm:rounded-2xl border transition-all cursor-pointer active:scale-[0.98] ${
              statusFilter === 'SUSPENDED'
                ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-400 dark:border-rose-700 ring-2 ring-rose-500/20'
                : 'bg-white dark:bg-navy-900/70 border-slate-200/80 dark:border-navy-700/80 hover:border-rose-300'
            }`}
          >
            <span className="text-[8.5px] sm:text-[10px] font-black uppercase tracking-wider text-rose-600 dark:text-rose-400 block leading-tight">
              Suspended
            </span>
            <span className="text-base sm:text-lg font-black text-rose-700 dark:text-rose-300 leading-tight block mt-1">
              {summaryStats.suspendedCount}
            </span>
          </button>

          <button
            type="button"
            onClick={handleToggleMenteesFilter}
            className={`text-center flex flex-col items-center justify-center py-2 px-1.5 sm:p-3 rounded-xl sm:rounded-2xl border transition-all cursor-pointer active:scale-[0.98] ${
              menteeFilterMode !== 'OFF'
                ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-700 ring-2 ring-indigo-500/20'
                : 'bg-white dark:bg-navy-900/70 border-slate-200/80 dark:border-navy-700/80 hover:border-indigo-300'
            }`}
            title="Filter mentors with assigned mentees"
          >
            <span className="text-[8.5px] sm:text-[10px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400 block leading-tight">
              Mentees
            </span>
            <span className="text-base sm:text-lg font-black text-indigo-700 dark:text-indigo-300 leading-tight block mt-0.5">
              {summaryStats.totalMentees}
            </span>
            <span className="text-[9px] sm:text-[10px] font-bold text-slate-500 dark:text-slate-400 leading-tight mt-0.5">
              {summaryStats.activeMentorCount} {summaryStats.activeMentorCount === 1 ? 'mentor' : 'mentors'}
            </span>
          </button>
        </div>
      )}

      {/* Unified Filter, Search & View Switcher Toolbar */}
      <div className="space-y-2.5 p-2.5 sm:p-3.5 bg-slate-50/90 dark:bg-navy-950/60 rounded-2xl border border-slate-200/80 dark:border-navy-700">
        {/* Role Pills (All Institutional Roles, Wrap Cleanly on Mobile) */}
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'ALL' as RoleFilter, label: 'All', count: summaryStats.total, title: 'All Staff Accounts' },
            { id: 'FACULTY' as RoleFilter, label: 'Faculty', count: summaryStats.roleCounts.FACULTY, title: 'Faculty Mentors' },
            { id: 'HOD' as RoleFilter, label: 'HOD', count: summaryStats.roleCounts.HOD, title: 'Department HODs' },
            { id: 'STAFF' as RoleFilter, label: 'Staff', count: summaryStats.roleCounts.STAFF, title: 'Staff Mentors' },
            { id: 'STC' as RoleFilter, label: 'STC', count: summaryStats.roleCounts.STC, title: 'Student Coordinators' },
            { id: 'PLC' as RoleFilter, label: 'PLC', count: summaryStats.roleCounts.PLC, title: 'Placement Coordinators' },
            { id: 'PRINCIPAL' as RoleFilter, label: 'Principal', count: summaryStats.roleCounts.PRINCIPAL, title: 'Principal' },
            { id: 'MANAGEMENT' as RoleFilter, label: 'Management', count: summaryStats.roleCounts.MANAGEMENT, title: 'Institution Management' },
            { id: 'ADMIN' as RoleFilter, label: 'Admins', count: summaryStats.roleCounts.ADMIN, title: 'Administrators' },
            { id: 'SUPER_ADMIN' as RoleFilter, label: 'Super Admin', count: summaryStats.roleCounts.SUPER_ADMIN, title: 'Super Admins (Root)' }
          ].map((tab) => {
            const active = roleFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                title={tab.title}
                onClick={() => setRoleFilter(tab.id)}
                className={`!min-h-0 px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-black transition-all cursor-pointer shrink-0 inline-flex items-center gap-1.5 active:scale-95 ${
                  active
                    ? 'bg-brand-600 text-white shadow-sm shadow-brand-500/25'
                    : 'bg-white dark:bg-navy-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-navy-700 border border-slate-200/80 dark:border-navy-700'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-md text-[10px] font-black ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-100 dark:bg-navy-900 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Full-Width Search + Controls */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="relative w-full sm:flex-1 min-w-0">
            <input
              type="text"
              placeholder="Search name, email, ID, phone..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              className="w-full h-10 pl-9 pr-8 text-xs font-bold rounded-xl border border-slate-200 dark:border-navy-700 hover:border-indigo-300 bg-white dark:bg-navy-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none transition-all"
            />
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-indigo-500 dark:text-indigo-400">
              <Search className="w-4 h-4 stroke-[2.2]" />
            </div>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute inset-y-0 right-0 flex items-center px-2.5 text-slate-400 hover:text-rose-500 cursor-pointer transition-colors"
                title="Clear search"
              >
                <X className="w-4 h-4 stroke-[2.5]" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2">
            {/* Filter Toggle (Dept / Sort / Status) */}
            <button
              type="button"
              onClick={() => setShowExtraFilters(prev => !prev)}
              className={`h-9 sm:h-10 px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                showExtraFilters || deptFilter !== 'ALL' || sortMode !== 'NAME_ASC'
                  ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700'
                  : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800'
              }`}
              title="Department & Sort Filters"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Dept &amp; Sort</span>
              {(deptFilter !== 'ALL' || statusFilter !== 'ALL' || sortMode !== 'NAME_ASC') && (
                <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
              )}
            </button>

            {/* Mobile View Mode Switcher (Directory List vs Cards) */}
            <div className="flex md:hidden items-center p-0.5 rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 shrink-0">
              <button
                type="button"
                onClick={() => handleMobileViewChange('list')}
                className={`h-8 px-2.5 rounded-lg flex items-center gap-1 text-[11px] font-bold transition-all cursor-pointer ${
                  mobileView === 'list'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800'
                }`}
                title="Compact Directory List"
                aria-label="Directory List View"
              >
                <LayoutList className="w-3.5 h-3.5" />
                <span>List</span>
              </button>
              <button
                type="button"
                onClick={() => handleMobileViewChange('cards')}
                className={`h-8 px-2.5 rounded-lg flex items-center gap-1 text-[11px] font-bold transition-all cursor-pointer ${
                  mobileView === 'cards'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800'
                }`}
                title="Detailed Cards View"
                aria-label="Detailed Cards View"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Cards</span>
              </button>
            </div>
          </div>
        </div>

        {/* Expandable Department & Sort Pill Drawer (No ugly native <select> popups!) */}
        {showExtraFilters && (
          <div className="pt-2.5 border-t border-slate-200/70 dark:border-navy-800 space-y-2.5">
            {/* Department Filter Pills */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Building2 className="w-3 h-3 text-indigo-500" />
                  Department
                </span>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="px-2 py-0.5 rounded-lg text-[10px] font-black text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-800/60 hover:bg-rose-100 transition-colors cursor-pointer"
                  >
                    Reset All
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setDeptFilter('ALL')}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition-all cursor-pointer active:scale-95 ${
                    deptFilter === 'ALL'
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                      : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-700 hover:bg-slate-100'
                  }`}
                >
                  All Depts
                </button>
                {summaryStats.availableDepts.map((dept) => {
                  const selected = deptFilter === dept;
                  return (
                    <button
                      key={dept}
                      type="button"
                      onClick={() => setDeptFilter(prev => (prev === dept ? 'ALL' : dept))}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-black uppercase tracking-wide border transition-all cursor-pointer active:scale-95 ${
                        selected
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                          : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-700 hover:bg-slate-100'
                      }`}
                    >
                      {dept}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sort Pills */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <ArrowUpDown className="w-3 h-3 text-indigo-500" />
                Sort Order
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'NAME_ASC' as SortMode, label: 'Name (A–Z)' },
                  { id: 'MENTEES_DESC' as SortMode, label: 'Most Mentees' },
                  { id: 'ROLE_PRIORITY' as SortMode, label: 'Role Priority' }
                ].map((opt) => {
                  const selected = sortMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSortMode(opt.id)}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition-all cursor-pointer active:scale-95 ${
                        selected
                          ? 'bg-brand-600 text-white border-brand-600 shadow-2xs'
                          : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-700 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Results Count Bar */}
      {!loading && !errorState && staffList.length > 0 && (
        <div className="space-y-1.5 px-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-500 dark:text-slate-400">
            <span>
              Showing <span className="text-slate-900 dark:text-white font-black">{filteredStaff.length}</span> of{' '}
              <span className="text-slate-700 dark:text-slate-300">{staffList.length}</span> staff
              {menteeFilterMode !== 'OFF' && (
                <span className="text-indigo-600 dark:text-indigo-400">
                  {' '}({summaryStats.totalMentees} total mentees)
                </span>
              )}
            </span>
            <div className="flex items-center gap-2">
              {menteeFilterMode === 'WITH_MENTEES' && summaryStats.mentorCount > filteredStaff.length && (
                <button
                  type="button"
                  onClick={() => {
                    setMenteeFilterMode('ALL_ELIGIBLE');
                    setRoleFilter('ALL');
                    setSortMode('MENTEES_DESC');
                  }}
                  className="text-[10px] font-black text-indigo-600 dark:text-indigo-400 underline underline-offset-2 cursor-pointer"
                >
                  Show all {summaryStats.mentorCount} mentors
                </button>
              )}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200/70 dark:border-rose-800/60 text-[10px] font-black cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Content States */}
      <div>
        {/* 1. LOADING STATE */}
        {loading && (
          <div className="bg-white dark:bg-navy-800 rounded-2xl border border-slate-200 dark:border-navy-700 p-14 text-center space-y-3">
            <RefreshCcw className="w-8 h-8 text-brand-500 animate-spin mx-auto" />
            <p className="text-sm font-bold text-slate-700 dark:text-slate-300">Loading staff accounts...</p>
            <p className="text-xs text-slate-400">Querying authoritative database records.</p>
          </div>
        )}

        {/* 2. ERROR STATES */}
        {!loading && errorState && (
          <div className="bg-white dark:bg-navy-800 rounded-2xl border border-slate-200 dark:border-navy-700 p-12 text-center space-y-4">
            <div
              className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto ${
                errorState.type === 'FORBIDDEN'
                  ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-600'
                  : 'bg-rose-100 dark:bg-rose-500/20 text-rose-600'
              }`}
            >
              <AlertCircle className="w-7 h-7" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {errorState.type === 'FORBIDDEN'
                  ? 'Access Restricted'
                  : errorState.type === 'NETWORK_ERROR'
                    ? 'Network Connection Error'
                    : 'Unable to load staff accounts'}
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">{errorState.message}</p>
            </div>
            {errorState.type !== 'FORBIDDEN' && (
              <button
                type="button"
                onClick={() => fetchStaff()}
                className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold text-xs hover:bg-brand-700 transition-all shadow-sm cursor-pointer"
              >
                Retry Request
              </button>
            )}
          </div>
        )}

        {/* 3. ZERO RECORDS */}
        {!loading && !errorState && staffList.length === 0 && (
          <div className="bg-white dark:bg-navy-800 rounded-2xl border border-slate-200 dark:border-navy-700 p-12 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-navy-950 text-slate-400 flex items-center justify-center mx-auto">
              <UserX className="w-7 h-7" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">No staff accounts have been created.</h3>
              <p className="text-xs text-slate-500">
                Click &quot;Add Staff Member&quot; above to provision faculty, mentors, or administrators.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowModal(true)}
              className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold text-xs hover:bg-brand-700 transition-all shadow-sm cursor-pointer"
            >
              Add First Staff Member
            </button>
          </div>
        )}

        {/* 4. DATA VIEW */}
        {!loading && !errorState && staffList.length > 0 && (
          <>
            {filteredStaff.length === 0 ? (
              <div className="bg-white dark:bg-navy-800 rounded-2xl border border-slate-200 dark:border-navy-700 px-6 py-12 text-center space-y-3">
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  No staff accounts match your current filter.
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="px-3.5 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 text-xs font-black border border-indigo-200 dark:border-indigo-800 cursor-pointer"
                  >
                    Clear All Filters
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* MOBILE VIEW (< 768px) */}
                {mobileView === 'list' ? (
                  /* MODE A: ULTRA-CLEAN STAFF DIRECTORY LIST (Default) */
                  <div className="block md:hidden bg-white dark:bg-navy-900 rounded-2xl border border-slate-200/90 dark:border-navy-700 divide-y divide-slate-100 dark:divide-navy-800 overflow-hidden shadow-xs">
                    {filteredStaff.map((staff) => {
                      const isMenteeEligible = isRoleEligibleForMentees(staff.role, staff.mentoring_role);
                      const menteeCount = staff.assigned_count || 0;
                      const displayName = formatStaffName(staff.full_name, staff.username);
                      const initials = getStaffInitials(displayName);
                      const roleName = staff.role || 'Staff';
                      const isRoot = staff.role === 'Super Admin';
                      const isSelf = String(staff.id) === String(currentUser?.id);
                      const deptBadges = getStaffDepartmentBadges(staff);
                      const instId = staff.institutional_id || `NEC-STAFF-${staff.id}`;
                      const emailStr = staff.email || `@${staff.username}`;
                      const phoneDisplay = formatDisplayPhone(staff.phone_number);

                      return (
                        <div
                          key={staff.id}
                          onClick={() => setViewingStaff(staff)}
                          className={`p-3 transition-colors active:bg-slate-50 dark:active:bg-navy-800/70 cursor-pointer ${
                            !staff.is_active ? 'bg-rose-50/30 dark:bg-rose-950/10' : ''
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            {/* Avatar */}
                            {renderAvatar(staff, displayName, initials, instId, 'w-10 h-10')}

                            {/* Core Info */}
                            <div className="min-w-0 flex-1 space-y-1">
                              {/* Name + ROOT / YOU */}
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h4 className="font-extrabold text-[13px] text-slate-900 dark:text-white leading-snug break-words">
                                  {displayName}
                                </h4>
                                {isRoot && (
                                  <span className="px-1.5 py-0.2 rounded text-[8px] font-black uppercase tracking-wider bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 shrink-0">
                                    ROOT
                                  </span>
                                )}
                                {isSelf && (
                                  <span className="px-1.5 py-0.2 rounded text-[8px] font-black uppercase tracking-wider bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 shrink-0">
                                    YOU
                                  </span>
                                )}
                                {!staff.is_active && (
                                  <span className="px-1.5 py-0.2 rounded text-[8px] font-black uppercase tracking-wider bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800 shrink-0">
                                    Suspended
                                  </span>
                                )}
                              </div>

                              {/* Role + Dept(s) + Mentees */}
                              <div className="flex items-center gap-1 flex-wrap">
                                <span
                                  className={`px-1.5 py-0.2 rounded text-[9px] font-bold border shrink-0 ${getRoleBadgeClasses(roleName, 'compact')}`}
                                >
                                  {roleName}
                                </span>
                                {deptBadges.map((deptCode: string, idx: number) => (
                                  <span
                                    key={idx}
                                    className={`px-1.5 py-0.2 rounded text-[9px] font-black uppercase tracking-wider border shrink-0 ${getDeptBadgeClasses(deptCode)}`}
                                  >
                                    {deptCode}
                                  </span>
                                ))}
                                {isMenteeEligible && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[9px] font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/70 dark:border-indigo-800/70 shrink-0">
                                    <Users className="w-2.5 h-2.5" />
                                    {menteeCount} {menteeCount === 1 ? 'Mentee' : 'Mentees'}
                                  </span>
                                )}
                              </div>

                              {/* Full Readable ID + Email + Phone (NEVER squeezed!) */}
                              <div className="pt-0.5 space-y-0.5 text-[11px]">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={(e) => handleCopyValue(instId, `id:${staff.id}`, 'Staff ID', e)}
                                    className="!min-h-0 inline-flex items-center gap-1 font-mono font-bold text-[10px] text-indigo-700 dark:text-indigo-300 bg-indigo-50/80 dark:bg-indigo-950/50 px-1.5 py-0.5 rounded border border-indigo-200/60 dark:border-indigo-800/60 active:scale-95 cursor-pointer"
                                    title="Tap to copy Institutional ID"
                                  >
                                    <span>{instId}</span>
                                    {copiedKey === `id:${staff.id}` ? (
                                      <Check className="w-2.5 h-2.5 text-emerald-500" />
                                    ) : (
                                      <Copy className="w-2.5 h-2.5 opacity-60" />
                                    )}
                                  </button>

                                  {phoneDisplay && (
                                    <a
                                      href={`tel:${formatE164Phone(staff.phone_number)}`}
                                      onClick={(e) => e.stopPropagation()}
                                      className="!min-h-0 inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50/80 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded border border-emerald-200/70 dark:border-emerald-800/60"
                                    >
                                      <Phone className="w-2.5 h-2.5" />
                                      <span>{phoneDisplay}</span>
                                    </a>
                                  )}
                                </div>

                                <div className="flex items-start gap-1.5 text-slate-600 dark:text-slate-300 min-w-0">
                                  <Mail className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                                  <span className="font-medium break-all leading-snug" title={emailStr}>
                                    {emailStr}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Touch-Friendly Right Actions */}
                            <div
                              className="flex items-center gap-1 shrink-0 pt-0.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => handleOpenEditModal(staff)}
                                className="w-9 h-9 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/70 dark:border-indigo-800/70 flex items-center justify-center active:scale-95 transition-all cursor-pointer"
                                title="Edit Staff Account"
                                aria-label={`Edit ${displayName}`}
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setActionSheetStaff(staff)}
                                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-navy-800 dark:hover:bg-navy-700 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-navy-700 flex items-center justify-center active:scale-95 transition-all cursor-pointer"
                                title="More Staff Actions"
                                aria-label={`Actions for ${displayName}`}
                              >
                                <MoreVertical className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  /* MODE B: UPGRADED SPACIOUS MOBILE CARDS */
                  <div className="block md:hidden space-y-2.5">
                    {filteredStaff.map((staff) => {
                      const isMenteeEligible = isRoleEligibleForMentees(staff.role, staff.mentoring_role);
                      const menteeCount = staff.assigned_count || 0;
                      const displayName = formatStaffName(staff.full_name, staff.username);
                      const initials = getStaffInitials(displayName);
                      const roleName = staff.role || 'Staff';
                      const isRoot = staff.role === 'Super Admin';
                      const isSelf = String(staff.id) === String(currentUser?.id);
                      const deptBadges = getStaffDepartmentBadges(staff);
                      const instId = staff.institutional_id || `NEC-STAFF-${staff.id}`;
                      const emailStr = staff.email || `@${staff.username}`;
                      const phoneDisplay = formatDisplayPhone(staff.phone_number);

                      return (
                        <div
                          key={staff.id}
                          onClick={() => setViewingStaff(staff)}
                          className="relative rounded-2xl p-3.5 bg-white dark:bg-navy-900 border border-slate-200/90 dark:border-navy-700 shadow-xs transition-all active:scale-[0.99] cursor-pointer space-y-3 overflow-hidden"
                        >
                          <div
                            className={`absolute top-0 left-0 right-0 h-0.5 ${
                              staff.is_active
                                ? 'bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500'
                                : 'bg-rose-500'
                            }`}
                          />

                          {/* Header */}
                          <div className="flex items-start gap-3">
                            {renderAvatar(staff, displayName, initials, instId, 'w-11 h-11')}

                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                  <h4 className="font-extrabold text-sm text-slate-900 dark:text-white leading-tight break-words">
                                    {displayName}
                                  </h4>
                                  <button
                                    type="button"
                                    onClick={(e) => handleCopyValue(displayName, `name:${staff.id}`, 'Staff Name', e)}
                                    className="!min-h-0 p-1 rounded-md text-slate-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer shrink-0"
                                    title="Copy Staff Name"
                                  >
                                    {copiedKey === `name:${staff.id}` ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  {isRoot && (
                                    <span className="px-1.5 py-0.2 rounded text-[8.5px] font-black uppercase bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                                      ROOT
                                    </span>
                                  )}
                                  {isSelf && (
                                    <span className="px-1.5 py-0.2 rounded text-[8.5px] font-black uppercase bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                                      YOU
                                    </span>
                                  )}
                                </div>

                                <span
                                  className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase shrink-0 border ${
                                    staff.is_active
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                      : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800'
                                  }`}
                                >
                                  {staff.is_active ? 'Active' : 'Suspended'}
                                </span>
                              </div>

                              <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${getRoleBadgeClasses(roleName, 'compact')}`}>
                                  {roleName}
                                </span>
                                {deptBadges.map((deptCode: string, idx: number) => (
                                  <span
                                    key={idx}
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border ${getDeptBadgeClasses(deptCode)}`}
                                  >
                                    {deptCode}
                                  </span>
                                ))}
                                {isMenteeEligible && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/70 dark:border-indigo-800/70">
                                    <Users className="w-3 h-3" />
                                    {menteeCount} {menteeCount === 1 ? 'Mentee' : 'Mentees'}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Dedicated Readable Contact & ID Strip */}
                          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-navy-950/70 border border-slate-200/70 dark:border-navy-800 space-y-1.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={(e) => handleCopyValue(instId, `id:${staff.id}`, 'Staff ID', e)}
                                className="inline-flex items-center gap-1.5 font-mono font-black text-[11px] text-indigo-700 dark:text-indigo-300 cursor-pointer"
                              >
                                <span>{instId}</span>
                                {copiedKey === `id:${staff.id}` ? (
                                  <Check className="w-3 h-3 text-emerald-500" />
                                ) : (
                                  <Copy className="w-3 h-3 opacity-60" />
                                )}
                              </button>

                              {phoneDisplay && (
                                <a
                                  href={`tel:${formatE164Phone(staff.phone_number)}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 font-bold text-[11px] text-emerald-700 dark:text-emerald-300"
                                >
                                  <Phone className="w-3 h-3" />
                                  <span>{phoneDisplay}</span>
                                </a>
                              )}
                            </div>

                            <div className="flex items-start justify-between gap-2 text-slate-600 dark:text-slate-300">
                              <div className="flex items-start gap-1.5 min-w-0">
                                <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                <span className="font-medium text-[11px] break-all leading-snug">{emailStr}</span>
                              </div>
                              {staff.email && (
                                <button
                                  type="button"
                                  onClick={(e) => handleCopyValue(staff.email, `email:${staff.id}`, 'Email', e)}
                                  className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 shrink-0 px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 cursor-pointer"
                                >
                                  {copiedKey === `email:${staff.id}` ? 'Copied' : 'Copy'}
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Spacious Bottom Action Bar */}
                          <div className="grid grid-cols-4 gap-1.5 pt-0.5" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => setViewingStaff(staff)}
                              className="h-9 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-navy-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center justify-center gap-1 border border-slate-200/80 dark:border-navy-700 active:scale-95 transition-all cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(staff)}
                              className="h-9 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold flex items-center justify-center gap-1 border border-indigo-200/80 dark:border-indigo-800/70 active:scale-95 transition-all cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => setTogglingStatusStaff(staff)}
                              className={`h-9 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 border active:scale-95 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                staff.is_active
                                  ? 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/60'
                                  : 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/60'
                              }`}
                            >
                              {staff.is_active ? <UserX className="w-3.5 h-3.5" /> : <RefreshCcw className="w-3.5 h-3.5" />}
                              <span>{staff.is_active ? 'Hold' : 'Enable'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isSelf || !canDeleteStaff}
                              onClick={() => setDeletingStaff(staff)}
                              className="h-9 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] font-bold flex items-center justify-center gap-1 border border-rose-200/80 dark:border-rose-800/60 active:scale-95 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* DESKTOP TABLE VIEW (>= 768px) */}
                <div className="hidden md:block bg-white dark:bg-navy-800 rounded-3xl border border-slate-200 dark:border-navy-700 overflow-hidden shadow-sm">
                  <div className="overflow-x-auto p-2">
                    <table className="w-full text-left text-sm whitespace-nowrap border-separate border-spacing-y-2">
                      <thead className="bg-gradient-to-r from-slate-100/90 via-slate-100/50 to-slate-100/90 dark:from-navy-900 dark:via-navy-800 dark:to-navy-900 text-slate-800 dark:text-slate-200 font-black uppercase text-[11px] tracking-widest shadow-sm rounded-xl overflow-hidden backdrop-blur-md">
                        <tr>
                          <th className="px-5 py-4 rounded-l-xl">Institutional ID</th>
                          <th className="px-5 py-4">Staff Identity</th>
                          <th className="px-5 py-4">Department</th>
                          <th className="px-5 py-4">Role / Scope</th>
                          <th className="px-5 py-4">Assigned Mentees</th>
                          <th className="px-5 py-4">Status</th>
                          <th className="px-5 py-4 text-right rounded-r-xl">Operations</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y-0">
                        {filteredStaff.map((staff) => {
                          const displayName = formatStaffName(staff.full_name, staff.username);
                          const initials = getStaffInitials(displayName);
                          const instId = staff.institutional_id || `NEC-STAFF-${staff.id}`;
                          const isSelf = String(staff.id) === String(currentUser?.id);
                          const phoneDisplay = formatDisplayPhone(staff.phone_number);

                          return (
                            <tr
                              key={staff.id}
                              onClick={() => setViewingStaff(staff)}
                              className="bg-white dark:bg-navy-950 hover:bg-brand-50/30 dark:hover:bg-brand-900/10 transition-all duration-200 shadow-sm hover:shadow-md rounded-xl group border border-slate-100 dark:border-navy-800 cursor-pointer"
                            >
                              <td className="px-5 py-4" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={(e) => handleCopyValue(instId, `id:${staff.id}`, 'Staff ID', e)}
                                  className="font-mono text-xs font-black text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800 inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition-colors"
                                  title="Click to copy Institutional ID"
                                >
                                  <span>{instId}</span>
                                  {copiedKey === `id:${staff.id}` ? (
                                    <Check className="w-3 h-3 text-emerald-500" />
                                  ) : (
                                    <Copy className="w-3 h-3 opacity-50" />
                                  )}
                                </button>
                              </td>
                              <td className="px-5 py-4">
                                <div className="flex items-center gap-3">
                                  {renderAvatar(staff, displayName, initials, instId, 'w-10 h-10')}
                                  <div className="min-w-0">
                                    <div className="font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5 text-sm">
                                      <span className="select-text" title={displayName}>
                                        {displayName}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => handleCopyValue(displayName, `name:${staff.id}`, 'Staff Name', e)}
                                        className="p-1 rounded-md text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-navy-800 transition-all cursor-pointer inline-flex items-center active:scale-95 shrink-0"
                                        title="Copy Staff Name"
                                      >
                                        {copiedKey === `name:${staff.id}` ? (
                                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                                        ) : (
                                          <Copy className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                      {staff.role === 'Super Admin' && (
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300 border border-rose-300 dark:border-rose-500/30">
                                          ROOT
                                        </span>
                                      )}
                                      {isSelf && (
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-500/30">
                                          YOU
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mt-0.5 flex items-center gap-2">
                                      <span className="truncate">{staff.email || `@${staff.username}`}</span>
                                      {phoneDisplay && (
                                        <a
                                          href={`tel:${formatE164Phone(staff.phone_number)}`}
                                          onClick={(e) => e.stopPropagation()}
                                          className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                                        >
                                          &bull; {phoneDisplay}
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-5 py-4">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {getStaffDepartmentBadges(staff).map((deptCode: string, idx: number) => (
                                    <span
                                      key={idx}
                                      className={`px-2.5 py-1 rounded-lg text-xs font-black uppercase tracking-wider border shadow-2xs inline-block ${getDeptBadgeClasses(deptCode)}`}
                                    >
                                      {deptCode}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="px-5 py-4">
                                <span
                                  className={`px-2.5 py-1 rounded-lg text-xs font-black border shadow-2xs inline-block ${getRoleBadgeClasses(staff.role || 'Staff', 'table')}`}
                                >
                                  {staff.role || 'Staff'}
                                </span>
                              </td>
                              <td className="px-5 py-4">
                                {isRoleEligibleForMentees(staff.role, staff.mentoring_role) ? (
                                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shadow-2xs">
                                    <Users className="w-3.5 h-3.5 text-indigo-500" />
                                    <span>
                                      {staff.assigned_count || 0} {(staff.assigned_count || 0) === 1 ? 'Mentee' : 'Mentees'}
                                    </span>
                                  </div>
                                ) : (
                                  <span
                                    className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-navy-900/50 border border-slate-200/60 dark:border-navy-800 font-mono"
                                    title="Assigned mentees not applicable for leadership / executive roles"
                                  >
                                    —
                                  </span>
                                )}
                              </td>
                              <td className="px-5 py-4">
                                {staff.is_active ? (
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 shadow-2xs">
                                    <CheckCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> Active
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800 shadow-2xs">
                                    <Ban className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" /> Suspended
                                  </span>
                                )}
                              </td>
                              <td className="px-5 py-4 text-right space-x-1.5" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={() => setViewingStaff(staff)}
                                  className="p-2 rounded-xl text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 bg-slate-50 border border-slate-200 dark:bg-slate-800/60 dark:border-slate-700 transition-all cursor-pointer shadow-2xs inline-flex items-center justify-center"
                                  title="View Staff Profile and Mentees"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditModal(staff)}
                                  className="p-2 rounded-xl text-brand-700 hover:bg-brand-100 hover:text-brand-800 bg-brand-50 border border-brand-200 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-500/20 dark:border-brand-500/30 transition-all cursor-pointer shadow-2xs inline-flex items-center justify-center"
                                  title="Edit Staff Account & Role"
                                >
                                  <Edit2 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isSelf}
                                  onClick={() => setTogglingStatusStaff(staff)}
                                  className={`p-2 rounded-xl transition-all cursor-pointer shadow-2xs inline-flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed ${
                                    staff.is_active
                                      ? 'text-amber-700 hover:bg-amber-100 hover:text-amber-800 bg-amber-50 border border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20 dark:border-amber-500/30'
                                      : 'text-emerald-700 hover:bg-emerald-100 hover:text-emerald-800 bg-emerald-50 border border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:hover:bg-emerald-500/20 dark:border-emerald-500/30'
                                  }`}
                                  title={isSelf ? 'Cannot suspend your own account' : staff.is_active ? 'Suspend Account' : 'Activate Account'}
                                >
                                  {staff.is_active ? <UserX className="w-4 h-4" /> : <RefreshCcw className="w-4 h-4" />}
                                </button>
                                <button
                                  type="button"
                                  disabled={isSelf || !canDeleteStaff}
                                  onClick={() => setDeletingStaff(staff)}
                                  className="p-2 rounded-xl text-rose-700 hover:bg-rose-100 hover:text-rose-800 bg-rose-50 border border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20 dark:border-rose-500/30 transition-all cursor-pointer shadow-2xs inline-flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed"
                                  title={
                                    isSelf
                                      ? 'Cannot delete your own logged-in account'
                                      : !canDeleteStaff
                                        ? 'Only Admins can delete staff accounts'
                                        : 'Permanently Delete Staff Account'
                                  }
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* Create Staff Member Modal */}
      {showModal && (
        <CreateStaffModal
          onClose={() => setShowModal(false)}
          onSuccess={(newStaff?: any) => {
            if (newStaff) {
              setStaffList(prev => [newStaff, ...prev]);
            }
            fetchStaff(true);
            window.dispatchEvent(new CustomEvent('nec_staff_updated'));
          }}
          departments={departments}
          staffList={staffList}
          notify={notify}
        />
      )}

      {/* Edit Staff Member Modal */}
      {editingStaff && (
        <EditStaffModal
          staff={editingStaff}
          onClose={() => {
            setSelectedStaffId(null);
            setSelectedStaffObj(null);
          }}
          onSuccess={async (updatedStaff?: any) => {
            if (updatedStaff && (updatedStaff.id || updatedStaff.user_id)) {
              const uId = updatedStaff.id || updatedStaff.user_id;
              setStaffList(prev => prev.map(s => (String(s.id) === String(uId) ? { ...s, ...updatedStaff } : s)));
            }
            setSelectedStaffId(null);
            setSelectedStaffObj(null);
            await fetchStaff(true);
            window.dispatchEvent(new CustomEvent('nec_staff_updated'));
          }}
          departments={departments}
          staffList={staffList}
          notify={notify}
        />
      )}

      {/* Modals & Mobile Quick-Action Sheet (GlobalModalBackdrop handles document.body portal) */}
      {actionSheetStaff && (() => {
        const s = actionSheetStaff;
        const displayName = formatStaffName(s.full_name, s.username);
        const initials = getStaffInitials(displayName);
        const instId = s.institutional_id || `NEC-STAFF-${s.id}`;
        const isSelf = String(s.id) === String(currentUser?.id);
        const hasPhone = Boolean(formatDisplayPhone(s.phone_number));
        const hasWhatsApp = isValidWhatsAppPhone(s.phone_number);
        const deptBadges = getStaffDepartmentBadges(s);

        return (
          <GlobalModalBackdrop
            isOpen={true}
            zIndex={999999}
            onClose={() => setActionSheetStaff(null)}
            className="flex items-end justify-center p-0 sm:p-4"
          >
                  <div
                    className="w-full max-w-md bg-white dark:bg-navy-950 rounded-t-3xl sm:rounded-3xl border-t sm:border border-slate-200 dark:border-navy-700 shadow-2xl overflow-hidden pb-6"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <SwipeHandle onClose={() => setActionSheetStaff(null)} className="pt-2.5 pb-1" />

                    {/* Staff Header */}
                    <div className="px-5 pt-2 pb-4 border-b border-slate-100 dark:border-navy-800 flex items-start gap-3">
                      {renderAvatar(s, displayName, initials, instId, 'w-12 h-12')}
                      <div className="min-w-0 flex-1">
                        <h3 className="font-black text-base text-slate-900 dark:text-white leading-snug break-words">{displayName}</h3>
                        <p className="text-xs font-mono font-bold text-indigo-600 dark:text-indigo-400 break-all">{instId}</p>
                        {s.email && (
                          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 break-all mt-0.5">{s.email}</p>
                        )}
                        <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                          <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${getRoleBadgeClasses(s.role || 'Staff', 'compact')}`}>
                            {s.role || 'Staff'}
                          </span>
                          {deptBadges.map((d, i) => (
                            <span key={i} className={`px-1.5 py-0.2 rounded text-[9px] font-black uppercase border ${getDeptBadgeClasses(d)}`}>
                              {d}
                            </span>
                          ))}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActionSheetStaff(null)}
                        className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-navy-800 text-slate-500 flex items-center justify-center cursor-pointer shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Quick Contact Grid */}
                    <div className="px-5 pt-4 grid grid-cols-4 gap-2">
                      {hasPhone ? (
                        <a
                          href={`tel:${formatE164Phone(s.phone_number)}`}
                          className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60 text-[11px] font-bold active:scale-95 transition-transform"
                        >
                          <Phone className="w-4 h-4" />
                          <span>Call</span>
                        </a>
                      ) : (
                        <div className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-2xl bg-slate-50 dark:bg-navy-900 text-slate-400 border border-slate-200/60 dark:border-navy-800 text-[11px] font-bold opacity-50">
                          <Phone className="w-4 h-4" />
                          <span>No Phone</span>
                        </div>
                      )}

                      {hasWhatsApp ? (
                        <a
                          href={buildWhatsAppDirectUrl(s.phone_number)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-2xl bg-green-50 dark:bg-green-950/40 text-green-700 dark:text-green-300 border border-green-200/70 dark:border-green-800/60 text-[11px] font-bold active:scale-95 transition-transform"
                        >
                          <MessageCircle className="w-4 h-4" />
                          <span>WhatsApp</span>
                        </a>
                      ) : (
                        <div className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-2xl bg-slate-50 dark:bg-navy-900 text-slate-400 border border-slate-200/60 dark:border-navy-800 text-[11px] font-bold opacity-50">
                          <MessageCircle className="w-4 h-4" />
                          <span>WhatsApp</span>
                        </div>
                      )}

                      {s.email ? (
                        <a
                          href={`mailto:${s.email}`}
                          className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-2xl bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/60 text-[11px] font-bold active:scale-95 transition-transform"
                        >
                          <Mail className="w-4 h-4" />
                          <span>Email</span>
                        </a>
                      ) : (
                        <div className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-2xl bg-slate-50 dark:bg-navy-900 text-slate-400 border border-slate-200/60 dark:border-navy-800 text-[11px] font-bold opacity-50">
                          <Mail className="w-4 h-4" />
                          <span>No Email</span>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={(e) => handleCopyValue(s.email || instId, `sheet:${s.id}`, s.email ? 'Email' : 'Staff ID', e)}
                        className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/60 text-[11px] font-bold active:scale-95 transition-transform cursor-pointer"
                      >
                        {copiedKey === `sheet:${s.id}` ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                        <span>{copiedKey === `sheet:${s.id}` ? 'Copied' : 'Copy Mail'}</span>
                      </button>
                    </div>

                    {/* Action List */}
                    <div className="px-5 pt-3 space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          setActionSheetStaff(null);
                          setViewingStaff(s);
                        }}
                        className="w-full h-11 px-4 rounded-2xl bg-slate-100/90 hover:bg-slate-200 dark:bg-navy-900 dark:hover:bg-navy-800 text-slate-800 dark:text-white text-xs font-extrabold flex items-center justify-between cursor-pointer active:scale-[0.99] transition-all"
                      >
                        <span className="flex items-center gap-2.5">
                          <Eye className="w-4 h-4 text-indigo-500" />
                          <span>View Full Profile &amp; Mentees</span>
                        </span>
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setActionSheetStaff(null);
                          handleOpenEditModal(s);
                        }}
                        className="w-full h-11 px-4 rounded-2xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 text-xs font-extrabold flex items-center justify-between border border-indigo-200/70 dark:border-indigo-800/70 cursor-pointer active:scale-[0.99] transition-all"
                      >
                        <span className="flex items-center gap-2.5">
                          <Edit2 className="w-4 h-4" />
                          <span>Edit Account, Role &amp; Department</span>
                        </span>
                        <ChevronRight className="w-4 h-4 opacity-60" />
                      </button>

                      <button
                        type="button"
                        disabled={isSelf}
                        onClick={() => {
                          setActionSheetStaff(null);
                          setTogglingStatusStaff(s);
                        }}
                        className={`w-full h-11 px-4 rounded-2xl text-xs font-extrabold flex items-center justify-between border cursor-pointer active:scale-[0.99] transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                          s.is_active
                            ? 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200/70 dark:border-amber-800/60'
                            : 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-800/60'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          {s.is_active ? <UserX className="w-4 h-4" /> : <RefreshCcw className="w-4 h-4" />}
                          <span>{s.is_active ? 'Suspend Staff Account' : 'Activate Staff Account'}</span>
                        </span>
                        <ChevronRight className="w-4 h-4 opacity-60" />
                      </button>

                      <button
                        type="button"
                        disabled={isSelf || !canDeleteStaff}
                        onClick={() => {
                          setActionSheetStaff(null);
                          setDeletingStaff(s);
                        }}
                        className="w-full h-11 px-4 rounded-2xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-extrabold flex items-center justify-between border border-rose-200/70 dark:border-rose-800/60 cursor-pointer active:scale-[0.99] transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <span className="flex items-center gap-2.5">
                          <Trash2 className="w-4 h-4" />
                          <span>{isSelf ? 'Cannot Delete Own Account' : 'Delete Staff Account'}</span>
                        </span>
                        <ChevronRight className="w-4 h-4 opacity-60" />
                      </button>
                    </div>
                  </div>
                </GlobalModalBackdrop>
              );
            })()}

            {/* Suspend / Activate Confirmation Dialog */}
            {togglingStatusStaff && (
              <GlobalModalBackdrop
                isOpen={true}
                zIndex={999999}
                onClose={() => !isTogglingStatus && setTogglingStatusStaff(null)}
                className="flex items-center justify-center p-4"
              >
                <div
                  className="bg-white dark:bg-navy-950 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl border border-slate-200 dark:border-navy-700 p-6 text-center space-y-5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div
                    className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto shadow-lg ${
                      togglingStatusStaff.is_active
                        ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 shadow-amber-500/20'
                        : 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 shadow-emerald-500/20'
                    }`}
                  >
                    {togglingStatusStaff.is_active ? <UserX className="w-8 h-8" /> : <CheckCircle className="w-8 h-8" />}
                  </div>

                  <div className="space-y-1.5">
                    <h3 className="text-xl font-black text-slate-900 dark:text-white">
                      {togglingStatusStaff.is_active ? 'Suspend Staff Account?' : 'Activate Staff Account?'}
                    </h3>
                    <p className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
                      {togglingStatusStaff.is_active
                        ? 'This staff member will immediately lose login access until re-activated.'
                        : 'This will restore full portal login and mentoring access for this staff member.'}
                    </p>
                  </div>

                  <div className="p-3.5 bg-slate-50 dark:bg-navy-900 rounded-2xl border border-slate-200/80 dark:border-navy-800 text-left space-y-1.5 text-xs">
                    <div className="flex justify-between items-center gap-2">
                      <span className="text-slate-500 font-bold">Staff:</span>
                      <span className="font-extrabold text-slate-900 dark:text-white truncate">
                        {formatStaffName(togglingStatusStaff.full_name, togglingStatusStaff.username)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center gap-2">
                      <span className="text-slate-500 font-bold">Role:</span>
                      <span className="font-black text-indigo-600 dark:text-indigo-400">{togglingStatusStaff.role}</span>
                    </div>
                  </div>

                  <div className="flex gap-3 pt-1">
                    <button
                      type="button"
                      disabled={isTogglingStatus}
                      onClick={() => setTogglingStatusStaff(null)}
                      className="flex-1 px-4 py-2.5 rounded-xl font-extrabold text-xs bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isTogglingStatus}
                      onClick={confirmToggleStatus}
                      className={`flex-1 px-4 py-2.5 rounded-xl font-black text-xs text-white shadow-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                        togglingStatusStaff.is_active
                          ? 'bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 shadow-amber-500/30'
                          : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 shadow-emerald-500/30'
                      }`}
                    >
                      {isTogglingStatus ? (
                        <>
                          <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                          <span>Updating...</span>
                        </>
                      ) : (
                        <span>{togglingStatusStaff.is_active ? 'Yes, Suspend' : 'Yes, Activate'}</span>
                      )}
                    </button>
                  </div>
                </div>
              </GlobalModalBackdrop>
            )}

            {/* Delete Staff Confirmation Dialog */}
            {deletingStaff && (
              <GlobalModalBackdrop
                isOpen={true}
                zIndex={999999}
                onClose={() => !isDeleting && setDeletingStaff(null)}
                className="flex items-center justify-center p-4"
              >
                <div
                  className="bg-white dark:bg-navy-950 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl border border-rose-200/80 dark:border-rose-900/60 p-6 text-center space-y-5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="w-16 h-16 bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 rounded-2xl flex items-center justify-center mx-auto shadow-lg shadow-rose-500/20">
                    <Trash2 className="w-8 h-8" />
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xl font-black text-slate-900 dark:text-white tracking-tight">Move Staff to Recycle Bin?</h3>
                    <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 leading-relaxed">
                      This account will be deactivated and moved to the <span className="text-rose-600 dark:text-rose-400 font-black">Admin Recycle Bin</span>. An Administrator can restore it anytime without recreating it, or delete it permanently later.
                    </p>
                  </div>

                  <div className="p-4 bg-rose-50/70 dark:bg-rose-950/40 rounded-2xl border border-rose-200/80 dark:border-rose-900/50 text-left space-y-2.5">
                    <div className="flex justify-between items-center text-xs gap-2">
                      <span className="text-slate-700 dark:text-slate-300 font-bold">Staff:</span>
                      <span className="font-extrabold text-slate-900 dark:text-white truncate">
                        {formatStaffName(deletingStaff.full_name, deletingStaff.username)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-xs gap-2">
                      <span className="text-slate-700 dark:text-slate-300 font-bold">Official Email:</span>
                      <span className="font-extrabold text-slate-900 dark:text-white truncate">{deletingStaff.email}</span>
                    </div>
                    <div className="flex justify-between items-center text-xs gap-2">
                      <span className="text-slate-700 dark:text-slate-300 font-bold">Role:</span>
                      <span className="font-black text-indigo-700 dark:text-indigo-300 bg-indigo-100/80 dark:bg-indigo-900/50 px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-800">
                        {deletingStaff.role}
                      </span>
                    </div>
                  </div>

                  <div className="flex gap-3 pt-2">
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setDeletingStaff(null)}
                      className="flex-1 px-4 py-2.5 rounded-xl font-extrabold text-xs bg-slate-200/90 dark:bg-navy-800 text-slate-800 dark:text-slate-100 hover:bg-slate-300 dark:hover:bg-navy-700 transition-colors cursor-pointer border border-slate-300 dark:border-navy-700 shadow-2xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={confirmDeleteStaff}
                      className="flex-1 px-4 py-2.5 rounded-xl font-black text-xs bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white shadow-lg shadow-rose-500/30 flex items-center justify-center space-x-1.5 transition-all cursor-pointer disabled:opacity-50"
                    >
                      {isDeleting ? (
                        <>
                          <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                          <span>Deleting...</span>
                        </>
                      ) : (
                        <>
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Move to Recycle Bin</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </GlobalModalBackdrop>
            )}

            {/* Full Screen Photo Lightbox */}
            {previewingPhoto && (
              <GlobalModalBackdrop
                isOpen={true}
                zIndex={999999}
                className="flex items-center justify-center p-4"
                onClose={() => setPreviewingPhoto(null)}
              >
                <div
                  className="relative w-full max-w-md bg-white dark:bg-navy-950 rounded-[2rem] overflow-hidden p-1 shadow-2xl shadow-brand-500/20 animate-scale-up border border-slate-200 dark:border-navy-800 flex flex-col group"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="absolute top-0 inset-x-0 h-32 bg-gradient-to-br from-brand-600 via-indigo-600 to-purple-600 opacity-90 rounded-t-[1.8rem]" />

                  <button
                    type="button"
                    onClick={() => setPreviewingPhoto(null)}
                    className="absolute top-4 right-4 text-white hover:bg-white/20 p-2 rounded-full backdrop-blur-md cursor-pointer transition-all z-10 shadow-sm"
                  >
                    <X className="w-5 h-5" />
                  </button>

                  <div className="relative z-10 mt-12 flex flex-col items-center pb-6">
                    <div className="relative p-1 bg-white dark:bg-navy-950 rounded-[2rem] shadow-xl">
                      <div className="absolute inset-0 bg-gradient-to-tr from-brand-400 to-indigo-400 rounded-[2rem] blur-md opacity-60 animate-pulse" />
                      <div className="w-40 h-40 rounded-3xl overflow-hidden bg-black flex items-center justify-center relative z-10 border-4 border-white dark:border-navy-900 shadow-lg">
                        <img
                          src={previewingPhoto.url}
                          alt={previewingPhoto.name}
                          className="w-full h-full object-cover transition-transform duration-500 hover:scale-110"
                        />
                      </div>
                    </div>

                    <div className="mt-6 text-center space-y-2 px-6">
                      <h2 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">{previewingPhoto.name}</h2>
                      <div className="inline-flex items-center justify-center px-3 py-1 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-100 dark:border-indigo-500/20 rounded-full">
                        <span className="text-xs font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                          {previewingPhoto.id} &bull; {previewingPhoto.role}
                        </span>
                      </div>
                    </div>

                    <div className="mt-6 w-full px-6">
                      <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col items-center justify-center p-3 rounded-2xl bg-slate-50 dark:bg-navy-900 border border-slate-100 dark:border-navy-800">
                          <Building2 className="w-5 h-5 text-emerald-500 mb-1.5" />
                          <span className="text-[10px] uppercase font-black text-slate-400">Institutional</span>
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate w-full text-center">
                            Verified Staff
                          </span>
                        </div>
                        <div className="flex flex-col items-center justify-center p-3 rounded-2xl bg-slate-50 dark:bg-navy-900 border border-slate-100 dark:border-navy-800">
                          <Lock className="w-5 h-5 text-brand-500 mb-1.5" />
                          <span className="text-[10px] uppercase font-black text-slate-400">Security</span>
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Active Profile</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-6 border-t border-slate-100 dark:border-navy-800 w-full pt-4 flex justify-center">
                      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5" />
                        Official Admin Control Center
                      </div>
                    </div>
                  </div>
                </div>
              </GlobalModalBackdrop>
            )}

      {/* Staff Detail Drawer (Mobile Sheet & Desktop Drawer) */}
      {viewingStaff && (
        <StaffDetailDrawer
          staff={viewingStaff}
          studentList={[]}
          onClose={() => setViewingStaff(null)}
          onManageAllocation={() => {
            const s = viewingStaff;
            setViewingStaff(null);
            handleOpenEditModal(s);
          }}
          onEditStaff={() => {
            const s = viewingStaff;
            setViewingStaff(null);
            handleOpenEditModal(s);
          }}
        />
      )}
    </div>
  );
};
