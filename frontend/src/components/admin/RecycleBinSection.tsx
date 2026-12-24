import React, { useState, useEffect, useMemo } from 'react';
import {
  Trash2, RotateCcw, RefreshCcw, Search, X, ShieldAlert, Users,
  GraduationCap, Mail, Phone, Clock, CheckSquare, Square, AlertTriangle, Check
} from 'lucide-react';
import api from '../../services/api';
import { formatRomanYear } from '../../utils/filterUtils';
import { useAuth } from '../../context/AuthContext';
import { useNotification } from '../../context/NotificationContext';
import { GlobalModalBackdrop } from '../GlobalModalBackdrop';
import { formatStaffName, getStaffInitials } from '../../utils/staffRoleUtils';
import { formatDisplayPhone } from '../../utils/phoneUtils';

interface DeletedStaffItem {
  id: number;
  entity_type: 'staff';
  institutional_id: string;
  full_name: string;
  username: string;
  email: string;
  phone_number?: string;
  department: string;
  previous_role: string;
  deleted_at?: string | null;
  deleted_by?: string;
  unassigned_mentee_count?: number;
  profile_photo?: string;
}

interface DeletedStudentItem {
  id: number;
  entity_type: 'student';
  reg_no: string;
  name: string;
  email?: string;
  phone_number?: string;
  department: string;
  year_level: string;
  college: string;
  username?: string;
  total_solved?: number;
  created_at?: string | null;
}

type BinTab = 'ALL' | 'STAFF' | 'STUDENTS';

const formatBinDate = (raw?: string | null): string => {
  if (!raw) return 'Recently';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
};

export const RecycleBinSection: React.FC = () => {
  const { user: currentUser } = useAuth();
  const { notify } = useNotification();
  const roleClean = (currentUser?.role || '').trim().toLowerCase();
  const isStrictAdmin = ['admin', 'administrator', 'super admin', 'super_admin'].includes(roleClean);

  const [staffItems, setStaffItems] = useState<DeletedStaffItem[]>([]);
  const [studentItems, setStudentItems] = useState<DeletedStudentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<BinTab>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStaffIds, setSelectedStaffIds] = useState<Set<number>>(new Set());
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<number>>(new Set());
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [confirmPurge, setConfirmPurge] = useState<{
    mode: 'single' | 'bulk';
    entityType: 'staff' | 'student';
    id?: number;
    ids?: number[];
    title: string;
    subtitle: string;
  } | null>(null);

  const fetchRecycleBin = async (silent = false) => {
    if (!isStrictAdmin) return;
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setErrorMsg(null);
    try {
      const res = await api.get('/admin/recycle-bin');
      setStaffItems(Array.isArray(res.data?.staff) ? res.data.staff : []);
      setStudentItems(Array.isArray(res.data?.students) ? res.data.students : []);
    } catch (err: any) {
      setErrorMsg(err.response?.data?.detail || 'Unable to load Recycle Bin records.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchRecycleBin();
    const handleRealtime = (e: Event) => {
      const detail = (e as CustomEvent<any>)?.detail;
      const t = String(detail?.type || '');
      if (t.startsWith('STAFF_') || t.startsWith('STUDENT_')) {
        fetchRecycleBin(true);
      }
    };
    window.addEventListener('nec_realtime_sync', handleRealtime);
    return () => window.removeEventListener('nec_realtime_sync', handleRealtime);
  }, [isStrictAdmin]);

  const filteredStaff = useMemo(() => {
    if (activeTab === 'STUDENTS') return [];
    const q = searchQuery.toLowerCase().trim();
    if (!q) return staffItems;
    return staffItems.filter((s) =>
      [s.full_name, s.username, s.email, s.institutional_id, s.department, s.previous_role, s.phone_number]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [staffItems, activeTab, searchQuery]);

  const filteredStudents = useMemo(() => {
    if (activeTab === 'STAFF') return [];
    const q = searchQuery.toLowerCase().trim();
    if (!q) return studentItems;
    return studentItems.filter((st) =>
      [st.name, st.reg_no, st.email, st.username, st.department, st.year_level, st.college, st.phone_number]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [studentItems, activeTab, searchQuery]);

  if (!isStrictAdmin) {
    return (
      <div className="bg-white dark:bg-navy-900 rounded-2xl border border-rose-200 dark:border-rose-900/50 p-10 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h3 className="text-base font-black text-slate-900 dark:text-white">Administrator Access Only</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Only Administrators and Super Admins can view, restore, or permanently purge deleted staff and student records.
        </p>
      </div>
    );
  }

  const totalCount = staffItems.length + studentItems.length;
  const visibleTotal = filteredStaff.length + filteredStudents.length;

  const handleRestoreStaff = async (item: DeletedStaffItem) => {
    setBusyKey(`restore-staff-${item.id}`);
    try {
      const res = await api.post(`/admin/recycle-bin/staff/${item.id}/restore`, {
        role: item.previous_role
      });
      setStaffItems((prev) => prev.filter((s) => s.id !== item.id));
      setSelectedStaffIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      notify.success('Staff Restored', res.data?.message || `${item.full_name} restored cleanly.`, { category: 'ADMIN' });
      window.dispatchEvent(new CustomEvent('nec_staff_updated'));
    } catch (err: any) {
      notify.error('Restore Failed', err.response?.data?.detail || 'Could not restore staff account.', { category: 'ADMIN' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRestoreStudent = async (item: DeletedStudentItem) => {
    setBusyKey(`restore-student-${item.id}`);
    try {
      const res = await api.post(`/admin/recycle-bin/students/${item.id}/restore`);
      setStudentItems((prev) => prev.filter((s) => s.id !== item.id));
      setSelectedStudentIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      notify.success('Student Restored', res.data?.message || `${item.name} restored to active roster.`, { category: 'ADMIN' });
      window.dispatchEvent(new Event('refresh_dashboard_summary'));
    } catch (err: any) {
      notify.error('Restore Failed', err.response?.data?.detail || 'Could not restore student record.', { category: 'ADMIN' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleBulkAction = async (entityType: 'staff' | 'student', action: 'restore' | 'permanent_delete') => {
    const ids = Array.from(entityType === 'staff' ? selectedStaffIds : selectedStudentIds);
    if (ids.length === 0) return;

    if (action === 'permanent_delete') {
      setConfirmPurge({
        mode: 'bulk',
        entityType,
        ids,
        title: `Permanently Delete ${ids.length} ${entityType === 'staff' ? 'Staff' : 'Student'}(s)?`,
        subtitle: `This will irreversibly erase ${ids.length} selected ${entityType} record(s) and cannot be undone.`
      });
      return;
    }

    setBusyKey(`bulk-restore-${entityType}`);
    try {
      const res = await api.post('/admin/recycle-bin/bulk-action', {
        entity_type: entityType,
        ids,
        action: 'restore'
      });
      if (entityType === 'staff') {
        const idSet = new Set(ids);
        setStaffItems((prev) => prev.filter((s) => !idSet.has(s.id)));
        setSelectedStaffIds(new Set());
        window.dispatchEvent(new CustomEvent('nec_staff_updated'));
      } else {
        const idSet = new Set(ids);
        setStudentItems((prev) => prev.filter((s) => !idSet.has(s.id)));
        setSelectedStudentIds(new Set());
        window.dispatchEvent(new Event('refresh_dashboard_summary'));
      }
      notify.success('Restored Successfully', res.data?.message || `Restored ${ids.length} record(s).`, { category: 'ADMIN' });
    } catch (err: any) {
      notify.error('Bulk Restore Failed', err.response?.data?.detail || 'Failed to restore selected records.', { category: 'ADMIN' });
    } finally {
      setBusyKey(null);
    }
  };

  const executeConfirmPurge = async () => {
    if (!confirmPurge) return;
    setBusyKey('confirm-purge');
    try {
      if (confirmPurge.mode === 'single' && confirmPurge.id !== undefined) {
        const url =
          confirmPurge.entityType === 'staff'
            ? `/admin/recycle-bin/staff/${confirmPurge.id}/permanent`
            : `/admin/recycle-bin/students/${confirmPurge.id}/permanent`;
        await api.delete(url);

        if (confirmPurge.entityType === 'staff') {
          setStaffItems((prev) => prev.filter((s) => s.id !== confirmPurge.id));
          setSelectedStaffIds((prev) => {
            const n = new Set(prev);
            n.delete(confirmPurge.id!);
            return n;
          });
          window.dispatchEvent(new CustomEvent('nec_staff_updated'));
        } else {
          setStudentItems((prev) => prev.filter((s) => s.id !== confirmPurge.id));
          setSelectedStudentIds((prev) => {
            const n = new Set(prev);
            n.delete(confirmPurge.id!);
            return n;
          });
          window.dispatchEvent(new Event('refresh_dashboard_summary'));
        }
        notify.success('Permanently Deleted', `${confirmPurge.title} completed.`, { category: 'ADMIN' });
      } else if (confirmPurge.mode === 'bulk' && confirmPurge.ids?.length) {
        const res = await api.post('/admin/recycle-bin/bulk-action', {
          entity_type: confirmPurge.entityType,
          ids: confirmPurge.ids,
          action: 'permanent_delete'
        });
        const idSet = new Set(confirmPurge.ids);
        if (confirmPurge.entityType === 'staff') {
          setStaffItems((prev) => prev.filter((s) => !idSet.has(s.id)));
          setSelectedStaffIds(new Set());
          window.dispatchEvent(new CustomEvent('nec_staff_updated'));
        } else {
          setStudentItems((prev) => prev.filter((s) => !idSet.has(s.id)));
          setSelectedStudentIds(new Set());
          window.dispatchEvent(new Event('refresh_dashboard_summary'));
        }
        notify.success('Bulk Purge Complete', res.data?.message || 'Selected records permanently deleted.', { category: 'ADMIN' });
      }
      setConfirmPurge(null);
    } catch (err: any) {
      notify.error('Permanent Delete Failed', err.response?.data?.detail || 'Could not permanently delete record(s).', { category: 'ADMIN' });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4 pb-40 md:pb-8 sm:bg-white sm:dark:bg-[#0f172a] sm:p-5 sm:rounded-2xl sm:border sm:border-slate-200 sm:dark:border-white/[0.12] sm:shadow-sm animate-fade-in">
      {/* Header */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <h2 className="text-base sm:text-xl font-black text-slate-900 dark:text-white flex items-center gap-2 leading-tight">
              <span className="w-8 h-8 rounded-xl bg-rose-500/10 dark:bg-rose-500/20 border border-rose-500/20 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              </span>
              <span>Admin Recycle Bin</span>
            </h2>
            <span className="px-2 py-0.5 rounded-full text-[9.5px] sm:text-[10px] font-black uppercase tracking-wider bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 whitespace-nowrap">
              Admin Only
            </span>
          </div>

          <button
            type="button"
            onClick={() => fetchRecycleBin(true)}
            disabled={loading || refreshing}
            className="!min-h-0 h-9 px-3 rounded-xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-navy-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 active:scale-95 disabled:opacity-50"
            title="Refresh Recycle Bin"
          >
            <RefreshCcw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-indigo-500' : ''}`} />
            <span className="hidden xs:inline sm:inline">Refresh Bin</span>
            <span className="xs:hidden">Refresh</span>
          </button>
        </div>

        <p className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
          Deleted staff and students are safely archived here. Restore accounts without re-creating them, or permanently purge them.
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() => setActiveTab('ALL')}
          className={`!min-h-0 min-h-[68px] sm:min-h-[76px] text-center flex flex-col items-center justify-center py-2.5 px-1.5 sm:px-3 rounded-xl sm:rounded-2xl border transition-all cursor-pointer ${
            activeTab === 'ALL'
              ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-700 ring-2 ring-indigo-500/20'
              : 'bg-white dark:bg-navy-900 border-slate-200 dark:border-navy-700'
          }`}
        >
          <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider leading-tight text-slate-500 dark:text-slate-400 break-words">
            Total Archived
          </span>
          <span className="text-base sm:text-lg font-black text-slate-900 dark:text-white mt-0.5 leading-none">{totalCount}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('STAFF')}
          className={`!min-h-0 min-h-[68px] sm:min-h-[76px] text-center flex flex-col items-center justify-center py-2.5 px-1.5 sm:px-3 rounded-xl sm:rounded-2xl border transition-all cursor-pointer ${
            activeTab === 'STAFF'
              ? 'bg-purple-50 dark:bg-purple-950/40 border-purple-400 dark:border-purple-700 ring-2 ring-purple-500/20'
              : 'bg-white dark:bg-navy-900 border-slate-200 dark:border-navy-700'
          }`}
        >
          <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider leading-tight text-purple-600 dark:text-purple-400 break-words">
            Deleted Staff
          </span>
          <span className="text-base sm:text-lg font-black text-purple-700 dark:text-purple-300 mt-0.5 leading-none">
            {staffItems.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('STUDENTS')}
          className={`!min-h-0 min-h-[68px] sm:min-h-[76px] text-center flex flex-col items-center justify-center py-2.5 px-1.5 sm:px-3 rounded-xl sm:rounded-2xl border transition-all cursor-pointer ${
            activeTab === 'STUDENTS'
              ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-400 dark:border-sky-700 ring-2 ring-sky-500/20'
              : 'bg-white dark:bg-navy-900 border-slate-200 dark:border-navy-700'
          }`}
        >
          <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider leading-tight text-sky-600 dark:text-sky-400 break-words">
            Deleted Students
          </span>
          <span className="text-base sm:text-lg font-black text-sky-700 dark:text-sky-300 mt-0.5 leading-none">
            {studentItems.length}
          </span>
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="space-y-2.5 p-3 sm:p-3.5 bg-slate-50/90 dark:bg-navy-950/60 rounded-2xl border border-slate-200/80 dark:border-navy-700">
        <div className="grid grid-cols-3 sm:inline-flex items-center gap-1.5 w-full sm:w-auto">
          {[
            { id: 'ALL' as BinTab, label: 'All', fullLabel: 'All Deleted', count: totalCount },
            { id: 'STAFF' as BinTab, label: 'Staff', fullLabel: 'Staff Accounts', count: staffItems.length },
            { id: 'STUDENTS' as BinTab, label: 'Students', fullLabel: 'Students', count: studentItems.length }
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`!min-h-0 h-9 px-2 sm:px-3.5 rounded-xl text-[11px] sm:text-xs font-black transition-all cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  active
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'bg-white dark:bg-navy-800 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-700'
                }`}
              >
                <span className="sm:hidden">{tab.label}</span>
                <span className="hidden sm:inline">{tab.fullLabel}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-black leading-none ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-navy-900 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, reg no, ID..."
            autoComplete="off"
            spellCheck={false}
            className="w-full h-11 sm:h-10 pl-10 pr-9 text-sm sm:text-xs font-semibold rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-900 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 placeholder:font-medium focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none shadow-2xs"
          />
          <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-indigo-500">
            <Search className="w-4 h-4 stroke-[2.2]" />
          </div>
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="!min-h-0 absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer transition-colors"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Loading / Error / Empty */}
      {loading ? (
        <div className="bg-white dark:bg-navy-900 rounded-2xl border border-slate-200 dark:border-navy-700 py-8 px-5 sm:p-12 text-center space-y-2">
          <RefreshCcw className="w-7 h-7 text-indigo-500 animate-spin mx-auto" />
          <p className="text-xs font-bold text-slate-500">Loading deleted records...</p>
        </div>
      ) : errorMsg ? (
        <div className="bg-white dark:bg-navy-900 rounded-2xl border border-rose-200 dark:border-rose-800 py-8 px-5 sm:p-10 text-center space-y-3">
          <AlertTriangle className="w-7 h-7 text-rose-500 mx-auto" />
          <p className="text-xs font-bold text-rose-600 dark:text-rose-400 break-words">{errorMsg}</p>
          <button
            type="button"
            onClick={() => fetchRecycleBin()}
            className="!min-h-0 h-9 px-4 rounded-xl bg-brand-600 text-white text-xs font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : visibleTotal === 0 ? (
        <div className="bg-white dark:bg-navy-900 rounded-2xl border border-slate-200 dark:border-navy-700 py-8 px-5 sm:p-12 text-center space-y-2">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 flex items-center justify-center mx-auto">
            <Check className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-black text-slate-900 dark:text-white">Recycle Bin is Empty</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-md mx-auto">
            {searchQuery.trim()
              ? 'No deleted staff or students match your search.'
              : 'Any staff or student records you delete will appear here for safe restoration or permanent removal.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* DELETED STAFF LIST */}
          {filteredStaff.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedStaffIds.size === filteredStaff.length) {
                        setSelectedStaffIds(new Set());
                      } else {
                        setSelectedStaffIds(new Set(filteredStaff.map((s) => s.id)));
                      }
                    }}
                    className="!min-h-0 inline-flex items-center gap-1.5 text-xs font-black text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    {selectedStaffIds.size === filteredStaff.length && filteredStaff.length > 0 ? (
                      <CheckSquare className="w-4 h-4 text-indigo-600" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400" />
                    )}
                    <Users className="w-3.5 h-3.5 text-purple-500" />
                    <span>Deleted Staff ({filteredStaff.length})</span>
                  </button>
                </div>

                {selectedStaffIds.size > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => handleBulkAction('staff', 'restore')}
                      className="!min-h-0 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore ({selectedStaffIds.size})</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => handleBulkAction('staff', 'permanent_delete')}
                      className="!min-h-0 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Purge ({selectedStaffIds.size})</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-navy-900 rounded-2xl border border-slate-200 dark:border-navy-700 divide-y divide-slate-100 dark:divide-navy-800 overflow-hidden shadow-xs">
                {filteredStaff.map((item) => {
                  const displayName = formatStaffName(item.full_name, item.username);
                  const initials = getStaffInitials(displayName);
                  const phoneDisplay = formatDisplayPhone(item.phone_number);
                  const isChecked = selectedStaffIds.has(item.id);
                  const isBusy = busyKey === `restore-staff-${item.id}`;

                  return (
                    <div key={`staff-${item.id}`} className="p-3 sm:p-3.5 space-y-2.5">
                      <div className="flex items-start gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedStaffIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.id)) next.delete(item.id);
                              else next.add(item.id);
                              return next;
                            })
                          }
                          className="!min-h-0 mt-2.5 text-slate-400 hover:text-indigo-600 cursor-pointer shrink-0"
                          aria-label={`Select ${displayName}`}
                        >
                          {isChecked ? <CheckSquare className="w-4 h-4 text-indigo-600" /> : <Square className="w-4 h-4" />}
                        </button>

                        {item.profile_photo ? (
                          <img
                            src={item.profile_photo}
                            alt={displayName}
                            className="w-10 h-10 rounded-xl object-cover border border-slate-200 dark:border-navy-700 shrink-0 opacity-80"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-slate-600 to-purple-700 text-white font-black text-xs flex items-center justify-center shrink-0">
                            {initials}
                          </div>
                        )}

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-extrabold text-[13px] text-slate-900 dark:text-white break-words">
                              {displayName}
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[8.5px] font-black uppercase bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                              Staff
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                              Prev: {item.previous_role}
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-navy-700">
                              {item.department}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                            <span className="font-mono font-black text-indigo-700 dark:text-indigo-300">
                              {item.institutional_id}
                            </span>
                            {item.email && (
                              <span className="inline-flex items-center gap-1.5 break-all text-slate-900 dark:text-slate-100 font-semibold">
                                <Mail className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                                <span>{item.email}</span>
                              </span>
                            )}
                            {phoneDisplay && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-bold">
                                <Phone className="w-3 h-3 shrink-0" />
                                {phoneDisplay}
                              </span>
                            )}
                          </div>

                          <div className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1 flex-wrap">
                            <Clock className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                            <span>Deleted {formatBinDate(item.deleted_at)}</span>
                            {item.deleted_by && <span> |  by {item.deleted_by}</span>}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => handleRestoreStaff(item)}
                          className="h-9 px-3.5 rounded-xl bg-emerald-100/90 hover:bg-emerald-200/90 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/70 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700/80 text-xs font-black inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                        >
                          {isBusy ? <RefreshCcw className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                          <span>Restore Account</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            setConfirmPurge({
                              mode: 'single',
                              entityType: 'staff',
                              id: item.id,
                              title: `Delete ${displayName} Forever?`,
                              subtitle: `Account "${item.username}" (${item.institutional_id}) and all its audit references will be permanently wiped.`
                            })
                          }
                          className="h-9 px-3.5 rounded-xl bg-rose-100/90 hover:bg-rose-200/90 dark:bg-rose-950/60 dark:hover:bg-rose-900/70 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-700/80 text-xs font-black inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete Forever</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* DELETED STUDENTS LIST */}
          {filteredStudents.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <button
                  type="button"
                  onClick={() => {
                    if (selectedStudentIds.size === filteredStudents.length) {
                      setSelectedStudentIds(new Set());
                    } else {
                      setSelectedStudentIds(new Set(filteredStudents.map((s) => s.id)));
                    }
                  }}
                  className="!min-h-0 inline-flex items-center gap-1.5 text-xs font-black text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {selectedStudentIds.size === filteredStudents.length && filteredStudents.length > 0 ? (
                    <CheckSquare className="w-4 h-4 text-indigo-600" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-400" />
                  )}
                  <GraduationCap className="w-3.5 h-3.5 text-sky-500" />
                  <span>Deleted Students ({filteredStudents.length})</span>
                </button>

                {selectedStudentIds.size > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => handleBulkAction('student', 'restore')}
                      className="!min-h-0 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore ({selectedStudentIds.size})</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => handleBulkAction('student', 'permanent_delete')}
                      className="!min-h-0 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Purge ({selectedStudentIds.size})</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-navy-900 rounded-2xl border border-slate-200 dark:border-navy-700 divide-y divide-slate-100 dark:divide-navy-800 overflow-hidden shadow-xs">
                {filteredStudents.map((st) => {
                  const isChecked = selectedStudentIds.has(st.id);
                  const isBusy = busyKey === `restore-student-${st.id}`;

                  return (
                    <div key={`student-${st.id}`} className="p-3 sm:p-3.5 space-y-2.5">
                      <div className="flex items-start gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedStudentIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(st.id)) next.delete(st.id);
                              else next.add(st.id);
                              return next;
                            })
                          }
                          className="!min-h-0 mt-2.5 text-slate-400 hover:text-indigo-600 cursor-pointer shrink-0"
                          aria-label={`Select ${st.name}`}
                        >
                          {isChecked ? <CheckSquare className="w-4 h-4 text-indigo-600" /> : <Square className="w-4 h-4" />}
                        </button>

                        <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-sky-600 to-indigo-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                          {getStaffInitials(st.name)}
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-extrabold text-[13px] text-slate-900 dark:text-white break-words">
                              {st.name}
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[8.5px] font-black uppercase bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                              Student
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-navy-700">
                              {formatRomanYear(st.year_level, st.reg_no)} | {st.department}
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                              {st.total_solved ?? 0} Solved
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                            <span className="font-mono font-black text-amber-700 dark:text-amber-400">{st.reg_no}</span>
                            {st.username && (
                              <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">@{st.username}</span>
                            )}
                            {st.email && (
                              <span className="inline-flex items-center gap-1.5 break-all text-slate-900 dark:text-slate-100 font-semibold">
                                <Mail className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                                <span>{st.email}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:flex sm:justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => handleRestoreStudent(st)}
                          className="h-9 px-3.5 rounded-xl bg-emerald-100/90 hover:bg-emerald-200/90 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/70 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700/80 text-xs font-black inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                        >
                          {isBusy ? <RefreshCcw className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                          <span>Restore Student</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            setConfirmPurge({
                              mode: 'single',
                              entityType: 'student',
                              id: st.id,
                              title: `Delete ${st.name} Forever?`,
                              subtitle: `Student ${st.reg_no} and all their solved stats, contest records, and history will be permanently wiped.`
                            })
                          }
                          className="h-9 px-3.5 rounded-xl bg-rose-100/90 hover:bg-rose-200/90 dark:bg-rose-950/60 dark:hover:bg-rose-900/70 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-700/80 text-xs font-black inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete Forever</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Permanent Delete Confirmation Modal */}
      {confirmPurge && (
        <GlobalModalBackdrop
          isOpen={true}
          zIndex={999999}
          onClose={() => busyKey !== 'confirm-purge' && setConfirmPurge(null)}
          className="flex items-center justify-center p-4"
        >
          <div
            className="bg-white dark:bg-navy-950 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl border border-rose-200 dark:border-rose-900/60 p-6 text-center space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-16 h-16 bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 rounded-2xl flex items-center justify-center mx-auto">
              <AlertTriangle className="w-8 h-8" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-xl font-black text-slate-900 dark:text-white break-words leading-snug">{confirmPurge.title}</h3>
              <p className="text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 leading-relaxed break-words">
                {confirmPurge.subtitle}
              </p>
            </div>
            <div className="flex gap-3">
              <button
                type="button"
                disabled={busyKey === 'confirm-purge'}
                onClick={() => setConfirmPurge(null)}
                className="flex-1 px-4 py-2.5 rounded-xl font-extrabold text-xs bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-navy-800 border border-slate-300 dark:border-navy-700 shadow-xs transition-all cursor-pointer min-h-[42px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyKey === 'confirm-purge'}
                onClick={executeConfirmPurge}
                className="flex-1 px-4 py-2.5 rounded-xl font-black text-xs bg-gradient-to-r from-rose-600 to-red-600 text-white shadow-lg shadow-rose-500/30 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {busyKey === 'confirm-purge' ? (
                  <>
                    <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                    <span>Purging...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Forever</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </GlobalModalBackdrop>
      )}
    </div>
  );
};
