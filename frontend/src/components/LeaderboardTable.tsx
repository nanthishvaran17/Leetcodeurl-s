import React, { useState, useEffect, useMemo, useCallback, useDeferredValue, startTransition } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import { FixedSizeList as List } from 'react-window';

import { studentLiveStore } from '../stores/studentLiveStore';
import { formatContestRating } from '../utils/ratingUtils';
import { FastStudentRow, LEADERBOARD_TABLE_GRID_STYLE, getRankBadgeInfo } from './FastStudentRow';
import { useFilteredStudents, useFilters } from '../context/FilterContext';

import { ExternalLink, RefreshCw, Wifi, Trash2, AlertCircle, Eye, Edit3, ShieldAlert, X, Clock, Award, CheckCircle2, TrendingUp, BookOpen, Activity } from 'lucide-react';
import { useLiveLeaderboard } from '../hooks/useLiveLeaderboard';
import api from '../services/api';
import { StudentEditOverlay } from './StudentEditOverlay';
import { useScrollLock } from '../hooks/useScrollLock';
import { TableSkeleton, MobileCardListSkeleton } from './SkeletonLoaders';
import { triggerHaptic } from '../utils/haptics';

function parseUtcTime(ts?: string): number {
  if (!ts) return Date.now();
  let str = ts.trim();
  if (!str.endsWith('Z') && !str.includes('+')) {
    str += 'Z';
  }
  const time = new Date(str).getTime();
  return isNaN(time) ? Date.now() : time;
}

function getSyncState(syncStatus?: string, lastVerifiedAt?: string): 'pending' | 'syncing' | 'fetching' | 'verified' | 'failed' | 'mismatch' | 'stale' | 'invalid_profile' | 'pending_username' | 'url_invalid' | 'profile_not_found' | 'username_mismatch' {
  if (!syncStatus) return 'pending';
  const s = syncStatus.toLowerCase();
  if (s === 'fetching' || s === 'syncing') return 'fetching';
  if (s === 'url_invalid' || s === 'invalid link' || s === 'missing link') return 'url_invalid';
  if (s === 'username_mismatch' || s === 'identity_mismatch') return 'username_mismatch';
  if (s === 'profile_not_found' || s === 'invalid_profile' || s === 'invalid_username' || s === '404_not_found') return 'profile_not_found';
  if (s === 'pending_username') return 'pending_username';
  if (s === 'success' || s === 'ok' || s === 'verified' || s === 'stale') {
    if (lastVerifiedAt) {
      const age = Date.now() - parseUtcTime(lastVerifiedAt);
      if (age > 24 * 60 * 60 * 1000) return 'stale';
    }
    return 'verified';
  }
  if (s === 'pending' || s === 'not_started') return 'pending';
  if (s === 'mismatch' || s === 'data_mismatch') return 'mismatch';
  return 'failed';
}

export interface StudentData {
  id: string | number;
  reg_no: string;
  name: string;
  version?: number;
  email?: string;
  institutional_email?: string;
  email_status?: string;
  batch?: string;
  college?: string;
  total_solved?: number | null;
  easy_solved?: number | null;
  medium_solved?: number | null;
  hard_solved?: number | null;
  department_id?: number;
  department?: { id?: number; name: string; code: string };
  year_level: string;
  section?: { name: string };
  leetcode_url?: string;
  username?: string;
  canonical_username?: string;
  profile_url?: string;
  real_name?: string;
  avatar_url?: string;
  sync_state?: string;
  stats?: {
    total_solved: number | null;
    easy_solved?: number | null;
    medium_solved?: number | null;
    hard_solved?: number | null;
    contest_rating?: number | null;
    contest_global_ranking?: number | null;
    public_profile_ranking?: number | null;
    recent_contest_name?: string;
    recent_contest_score?: string;
    status?: string;
    sync_status?: string;
    source?: string | null;
    last_verified_at?: string | null;
  };
  college_rank?: number;
  dept_rank?: number;
  year_rank?: number;
  section_rank?: number;
  weekly_progress?: number;
  streak_count?: number;
  longest_streak?: number;
  total_active_days?: number;
  consistency_score?: number;
  contest_status?: string;
  contest_name?: string;
  contest_number?: number;
  badge_list?: string[];
  public_contest_result?: {
    contest_name?: string;
    contest_number?: number;
    contest_date?: string;
    questions_solved?: number;
    questions_total?: number;
    score_display?: string;
    contest_rank?: number | null;
    contest_rating?: number | null;
    top_percentage?: number | null;
    status?: string;
    fetched_at?: string | null;
  };
  virtual_contest_result?: {
    contest_name?: string;
    contest_number?: number;
    contest_date?: string;
    questions_solved?: number;
    questions_total?: number;
    score_display?: string;
    contest_rank?: number | null;
    contest_rating?: number | null;
    top_percentage?: number | null;
    status?: string;
    fetched_at?: string | null;
  };
  overall_participation_mode?: string;
}

interface LeaderboardTableProps {
  students: StudentData[];
  loading?: boolean;
  onSelectStudent?: (student: StudentData) => void;
  onRefreshStudent?: (studentId?: number) => void;
  onDeleteStudent?: (student: StudentData) => void;
  onBulkDeleteStudents?: (studentIds: number[]) => void;
  showBulkDeleteAction?: boolean;
  onUpdateStudent?: (updated: StudentData) => void;
  serverTotalCount?: number;
  serverPage?: number;
  serverPageSize?: number;
  onServerPageChange?: (page: number, size: number) => void;
}

import { useNotification } from '../context/NotificationContext';

// million-ignore
const LeaderboardTableComponent: React.FC<LeaderboardTableProps> = ({
  students,
  loading = false,
  onSelectStudent,
  onRefreshStudent,
  onDeleteStudent,
  onBulkDeleteStudents,
  showBulkDeleteAction = true,
  onUpdateStudent,
  serverTotalCount,
  serverPage,
  serverPageSize,
  onServerPageChange
}) => {
  // Use the WebSocket hook (which now manages the external store)
  const { isConnected } = useLiveLeaderboard();
  const globalFilteredStudents = useFilteredStudents();
  const { isFilteringActive } = useFilters();

  const [sortConfig, setSortConfig] = useState<{ key: string, direction: 'asc' | 'desc' }>({ key: 'solved', direction: 'desc' });

  // Use explicit `students` prop if provided by parent component (e.g. DepartmentDashboard), otherwise fallback to global FilterContext
  const effectiveStudents = useMemo(() => {
    return (students && Array.isArray(students)) ? students : globalFilteredStudents;
  }, [students, globalFilteredStudents]);

  // Apply Sort on top of effective Student List
  const sortedStudents = useMemo(() => {
    // When explicit `students` prop is provided by parent component (which already manages its own filtering & sorting, such as DepartmentDashboard, LandingPage, PublicLeaderboardPage),
    // preserve the parent's authoritative order directly!
    if (students && Array.isArray(students)) {
      return effectiveStudents;
    }
    const list = [...effectiveStudents];
    list.sort((a, b) => {
      let valA: any = 0;
      let valB: any = 0;

      if (sortConfig.key === 'solved') {
        valA = a.stats?.total_solved || 0;
        valB = b.stats?.total_solved || 0;
      } else if (sortConfig.key === 'recent_contest') {
        valA = a.public_contest_result?.questions_solved || a.virtual_contest_result?.questions_solved || 0;
        valB = b.public_contest_result?.questions_solved || b.virtual_contest_result?.questions_solved || 0;
      } else if (sortConfig.key === 'contest_rating') {
        valA = a.stats?.contest_rating || 0;
        valB = b.stats?.contest_rating || 0;
      }

      if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
      if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
      return 0;
    });
    return list;
  }, [effectiveStudents, sortConfig, students]);

  const deferredSortedStudents = useDeferredValue(sortedStudents);

  const { notify, confirmAction } = useNotification();
  const queryClient = useQueryClient();
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [viewingStudent, setViewingStudent] = useState<StudentData | null>(null);
  const [editingStudent, setEditingStudent] = useState<StudentData | null>(null);
  const [deletingStudent, setDeletingStudent] = useState<StudentData | null>(null);
  const [editName, setEditName] = useState('');
  const [editDeptId, setEditDeptId] = useState<number>(1);
  const [editYearLevel, setEditYearLevel] = useState('III');
  const [editLeetCodeUrl, setEditLeetCodeUrl] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [modalTopY, setModalTopY] = useState<number | null>(null);

  const [isMobile, setIsMobile] = useState<boolean>(() => typeof window !== 'undefined' && window.innerWidth < 768);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);


  const isServerPaginated = serverTotalCount !== undefined;

  // Ultra-Fast Paginated Table Viewport Rendering
  const [currentPage, setCurrentPage] = useState(serverPage || 1);
  const [pageSize, setPageSize] = useState<'10' | '20' | '50' | '100' | '200'>(serverPageSize ? String(serverPageSize) as any : '50');

  useEffect(() => {
    if (isServerPaginated) {
      if (serverPage) setCurrentPage(serverPage);
      if (serverPageSize) setPageSize(String(serverPageSize) as any);
    }
  }, [isServerPaginated, serverPage, serverPageSize]);

  const totalPages = useMemo(() => {
    if (isServerPaginated) {
      return Math.ceil((serverTotalCount || 0) / Number(pageSize)) || 1;
    }
    return Math.ceil(deferredSortedStudents.length / Number(pageSize)) || 1;
  }, [deferredSortedStudents.length, pageSize, isServerPaginated, serverTotalCount]);

  // Ensure current page is valid when total pages change
  useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) {
      setCurrentPage(1);
    }
  }, [totalPages, currentPage]);

  const paginatedStudents = useMemo(() => {
    if (isServerPaginated) return deferredSortedStudents; // The server already paginated them!

    const size = Number(pageSize);
    const start = (currentPage - 1) * size;
    return deferredSortedStudents.slice(start, start + size);
  }, [deferredSortedStudents, currentPage, pageSize, isServerPaginated]);

  const totalSolvers = isServerPaginated ? (serverTotalCount ?? effectiveStudents.length) : deferredSortedStudents.length;
  const startSolver = totalSolvers === 0 ? 0 : (currentPage - 1) * Number(pageSize) + 1;
  const endSolver = isServerPaginated
    ? Math.min((currentPage - 1) * Number(pageSize) + effectiveStudents.length, totalSolvers)
    : Math.min(currentPage * Number(pageSize), totalSolvers);

  // Ultra-Fast 60/120 FPS Progressive Chunk Rendering
  const [renderedCount, setRenderedCount] = useState<number>(25);

  useEffect(() => {
    const total = paginatedStudents.length;
    setRenderedCount(Math.min(25, total));

    if (total > 25) {
      let current = 25;
      let frameId: number;

      const step = () => {
        current = Math.min(current + 25, total);
        setRenderedCount(current);
        if (current < total) {
          frameId = requestAnimationFrame(step);
        }
      };

      frameId = requestAnimationFrame(step);
      return () => cancelAnimationFrame(frameId);
    }
  }, [paginatedStudents, currentPage, pageSize]);

  const handlePageChange = (newPage: number) => {
    triggerHaptic('selection');
    if (isServerPaginated && onServerPageChange) {
      onServerPageChange(newPage, Number(pageSize));
    } else {
      setCurrentPage(newPage);
    }
  };

  const handlePageSizeChange = (newSize: '10' | '20' | '50' | '100' | '200') => {
    triggerHaptic('selection');
    setPageSize(newSize);
    if (isServerPaginated && onServerPageChange) {
      onServerPageChange(1, Number(newSize));
    } else {
      setCurrentPage(1);
    }
  };

  const calculateTargetTopY = (e?: React.MouseEvent) => {
    if (!e) return null;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const modalEstHeight = 500;
    let targetTop = rect.top - 20;
    if (targetTop + modalEstHeight > vh - 20) {
      targetTop = Math.max(70, vh - modalEstHeight - 20);
    }
    if (targetTop < 70) targetTop = 70;
    return targetTop;
  };

  const handleOpenProfile = (student: StudentData, e?: React.MouseEvent) => {
    import('../pages/StudentProfilePage');
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setEditingStudent(null);
    if (onSelectStudent) {
      onSelectStudent(student);
    } else {
      setModalTopY(calculateTargetTopY(e));
      startTransition(() => setViewingStudent(student));
    }
  };

  const handleOpenEdit = (st: StudentData, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    startTransition(() => setViewingStudent(null));
    setModalTopY(calculateTargetTopY(e));
    setEditingStudent(st);
    setEditName(st.name);
    setEditDeptId(st.department_id || 1);
    setEditYearLevel(st.year_level || 'III');
    setEditLeetCodeUrl(st.leetcode_url || '');
    setEditUsername(st.username || '');
  };

  const handleOpenDelete = (st: StudentData, e?: React.MouseEvent) => {
    setModalTopY(calculateTargetTopY(e));
    setDeletingStudent(st);
  };

  // Body scroll lock & layout shift prevention when any modal is open
  // Body scroll lock & layout shift prevention when any modal is open
  const isAnyModalOpen = Boolean(viewingStudent || deletingStudent);
  useScrollLock(isAnyModalOpen);

  useEffect(() => {
    if (isAnyModalOpen) {
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          if (!isDeleting) {
            startTransition(() => setViewingStudent(null));
            setDeletingStudent(null);
          }
        }
      };
      window.addEventListener('keydown', onKey);
      return () => {
        window.removeEventListener('keydown', onKey);
      };
    }
  }, [viewingStudent, deletingStudent, isDeleting, isAnyModalOpen]);

  const toggleStudent = (id: number) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  const toggleAll = () => {
    if (selectedIds.length === deferredSortedStudents.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(deferredSortedStudents.map(s => Number(s.id)));
    }
  };

  const getRankBadge = (rank?: number) => {
    if (!rank) return null;
    if (rank === 1) return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300">#1</span>;
    if (rank === 2) return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200 border border-slate-300">#2</span>;
    if (rank === 3) return <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-amber-800/20 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400 border border-amber-600/30">#3</span>;
    return <span className="text-xs font-semibold text-slate-500">#{rank}</span>;
  };

  const handleTriggerBulkDelete = async () => {
    if (onBulkDeleteStudents) {
      onBulkDeleteStudents(selectedIds);
      setSelectedIds([]);
    } else {
      const confirmed = await confirmAction({
        title: 'Permanently Delete Selected Students?',
        message: `Are you sure you want to permanently delete ${selectedIds.length} selected student records? This action cannot be undone.`,
        confirmLabel: `Delete ${selectedIds.length} Records`,
        category: 'LEADERBOARD',
        variant: 'danger',
      });
      if (!confirmed) return;

      try {
        await api.post('/students/bulk-delete', { student_ids: selectedIds, soft_delete: false });
        notify.success('Students Deleted', `Successfully deleted ${selectedIds.length} student records.`, { category: 'LEADERBOARD' });
        setSelectedIds([]);
        if (onRefreshStudent) onRefreshStudent(0);
      } catch (err: any) {
        notify.error('Bulk Delete Failed', err.response?.data?.detail || "Failed to bulk delete student records.", { category: 'LEADERBOARD' });
      }
    }
  };

  const handleTriggerBulkDeactivate = async () => {
    const confirmed = await confirmAction({
      title: 'Deactivate Selected Students?',
      message: `Are you sure you want to deactivate ${selectedIds.length} selected student records? They can be re-activated later from Student Master.`,
      confirmLabel: `Deactivate ${selectedIds.length} Students`,
      category: 'LEADERBOARD',
      variant: 'warning',
    });
    if (!confirmed) return;

    try {
      await api.post('/students/bulk-delete', { student_ids: selectedIds, soft_delete: true });
      notify.success('Students Deactivated', `Successfully deactivated ${selectedIds.length} student records.`, { category: 'LEADERBOARD' });
      setSelectedIds([]);
      if (onRefreshStudent) onRefreshStudent(0);
    } catch (err: any) {
      notify.error('Bulk Deactivate Failed', err.response?.data?.detail || "Failed to bulk deactivate student records.", { category: 'LEADERBOARD' });
    }
  };




  const handleSaveEdit = async () => {
    if (!editingStudent) return;
    setIsSaving(true);
    try {
      const res = await api.patch(`/students/${editingStudent.id}`, {
        name: editName.trim(),
        department_id: editDeptId,
        year_level: editYearLevel,
        leetcode_url: editLeetCodeUrl.trim() || undefined,
        username: editUsername.trim() || undefined,
        version: editingStudent.version
      });
      notify.success('Profile Updated', `Student record for ${editName} updated successfully.`, { category: 'STUDENT EDIT' });
      if (onUpdateStudent) onUpdateStudent(res.data);
      if (onRefreshStudent) onRefreshStudent(Number(editingStudent.id));
      setEditingStudent(null);
    } catch (err: any) {
      notify.error('Update Failed', err?.response?.data?.detail || err.message || 'Failed to save student profile.', { category: 'STUDENT EDIT' });
    } finally {
      setIsSaving(false);
    }
  };

  useEffect(() => {
    if (editingStudent || deletingStudent) {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          if (!isSaving && !isDeleting) {
            setEditingStudent(null);
            setDeletingStudent(null);
          }
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        window.removeEventListener('keydown', handleKeyDown);
      };
    }
  }, [editingStudent, deletingStudent, isSaving, isDeleting]);

  const handleConfirmSoftDelete = async () => {
    if (!deletingStudent) return;
    setIsDeleting(true);
    try {
      await api.delete(`/students/${deletingStudent.id}?soft_delete=true`);
      notify.success('Student Deactivated', `Student record for ${deletingStudent.name} deactivated.`, { category: 'STUDENT DEACTIVATION' });
      setDeletingStudent(null);
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['students-master'] });
      if (onRefreshStudent) onRefreshStudent(0);
    } catch (err: any) {
      notify.error('Deactivation Failed', err?.response?.data?.detail || err.message || 'Failed to deactivate student.', { category: 'STUDENT DEACTIVATION' });
    } finally {
      setIsDeleting(false);
    }
  };





  const handleToggleStudent = useCallback((id: number) => {
    toggleStudent(id);
  }, []); // toggleStudent is defined outside of useCallback but updates via setState natively, wait - it depends on setSelectedIds which is stable, but toggleStudent itself is not memoized.

  // It's safer to just define the body of toggleStudent inside useCallback
  const handleToggleStudentAction = useCallback((id: number) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  }, []);

  const handleViewStudentAction = useCallback((s: any) => {
    startTransition(() => setViewingStudent(s));
  }, []);

  const handleEditStudentAction = useCallback((s: any) => {
    handleOpenEdit(s);
  }, [/* dependencies of handleOpenEdit if any, but let's just destructure it */]);

  // Wait, handleOpenEdit uses setModalTopY, setEditingStudent, etc. which are stable.
  // We can just redefine them or wrap them. Let's just use useCallback wrapping the state setters.
  const memoizedHandleView = useCallback((s: any, e?: any) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setEditingStudent(null);
    if (onSelectStudent) {
      onSelectStudent(s);
    } else {
      startTransition(() => setViewingStudent(s));
    }
  }, [onSelectStudent]);
  const memoizedHandleEdit = useCallback((s: any, e?: any) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    startTransition(() => setViewingStudent(null));
    setEditingStudent(s);
    setEditName(s.name || '');
    setEditDeptId(s.department_id ?? '');
    setEditYearLevel(s.year_level || '');
    setEditLeetCodeUrl(s.leetcode_url || '');
    setEditUsername(s.username || '');
  }, []);
  const [syncingIds, setSyncingIds] = useState<Record<string, boolean>>({});

  // Reset any in-flight row syncing states on pull-to-refresh
  useEffect(() => {
    const handlePull = () => {
      setSyncingIds({});
    };
    window.addEventListener('pull_to_refresh', handlePull);
    return () => window.removeEventListener('pull_to_refresh', handlePull);
  }, []);

  const memoizedHandleDelete = useCallback((s: any, _e?: any) => {
    if (onDeleteStudent) {
      onDeleteStudent(s);
    } else {
      setDeletingStudent(s);
    }
  }, [onDeleteStudent]);

  const memoizedHandleRefresh = useCallback(async (id: number | string) => {
    const idStr = String(id);
    setSyncingIds(prev => ({ ...prev, [idStr]: true }));
    try {
      if (onRefreshStudent) {
        await onRefreshStudent(Number(id) || (id as any));
      } else {
        const res = await api.post(`/students/${id}/refresh`);
        if (res.data?.stats) {
          studentLiveStore.updateStudent(idStr, {
            stats: res.data.stats,
            sync_status: res.data.stats.sync_status || res.data.status,
            total_solved: res.data.total_solved ?? res.data.stats.total_solved,
          } as any);
        }
        const matchedStudent = students.find((s: any) => String(s.id) === idStr);
        const studentLabel = matchedStudent?.name ? `${matchedStudent.name}${matchedStudent.reg_no ? ` (${matchedStudent.reg_no})` : ''}` : 'Student';
        notify.success('Profile Synced', res.data?.message || `${studentLabel} profile refreshed!`, { category: 'SYNC ENGINE' });
        queryClient.invalidateQueries();
      }
    } catch (err: any) {
      notify.error('Refresh Failed', err?.response?.data?.detail || err?.message || 'Failed to refresh student stats.', { category: 'SYNC ENGINE' });
    } finally {
      setSyncingIds(prev => {
        const copy = { ...prev };
        delete copy[idStr];
        return copy;
      });
    }
  }, [onRefreshStudent, notify, queryClient]);


  return (
    <div className="w-full space-y-2">
      {/* Bulk Delete & Deactivate Bar */}
      {selectedIds.length > 0 && (
        <div className="flex flex-col gap-2 p-3 bg-rose-500/10 border border-rose-500/30 rounded-2xl mb-3 text-rose-600 dark:text-rose-300">
          <div className="flex items-center space-x-2 min-w-0">
            <Trash2 className="w-4 h-4 text-rose-500 animate-bounce" />
            <span className="font-black text-xs md:text-sm truncate">
              {selectedIds.length} Student{selectedIds.length > 1 ? 's' : ''} Selected
            </span>
          </div>
          <div className={`grid ${showBulkDeleteAction ? 'grid-cols-3' : 'grid-cols-2'} gap-1.5 w-full`}>
            <button
              onClick={() => setSelectedIds([])}
              className="min-w-0 px-1 sm:px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] sm:text-xs font-bold hover:bg-slate-300 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
            >
              <span className="sm:hidden">Clear</span>
              <span className="hidden sm:inline">Clear Selection</span>
            </button>
            <button
              onClick={handleTriggerBulkDeactivate}
              title={`Deactivate Selected (${selectedIds.length})`}
              className="min-w-0 px-1 sm:px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[10px] sm:text-xs font-black flex items-center justify-center gap-1 sm:gap-1.5 shadow-md transition-transform transform hover:scale-105 whitespace-nowrap"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">Deactivate</span>
              <span className="hidden sm:inline">Deactivate Selected ({selectedIds.length})</span>
            </button>
            {showBulkDeleteAction && (
              <button
                onClick={handleTriggerBulkDelete}
                title={`Delete Permanently (${selectedIds.length})`}
                className="min-w-0 px-1 sm:px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[10px] sm:text-xs font-black flex items-center justify-center gap-1 sm:gap-1.5 shadow-lg transition-transform transform hover:scale-105 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">Delete</span>
                <span className="hidden sm:inline">Delete Permanently ({selectedIds.length})</span>
              </button>
            )}
          </div>
        </div>
      )}


      <div className="responsive-table-container w-full min-w-0 overflow-x-hidden md:overflow-x-auto md:rounded-2xl md:border md:border-slate-200 md:dark:border-navy-800 md:shadow-sm md:bg-white md:dark:bg-navy-950 flex flex-col">
        {/* Table Header Wrapper (Sticky, Executive Clean Light & Dark UI) */}
        <div
          className="!hidden md:!grid bg-slate-100/95 dark:bg-navy-900 text-slate-800 dark:text-slate-100 font-black border-b-2 border-slate-200/90 dark:border-navy-700/90 uppercase tracking-wider text-xs sm:text-[13px] w-full min-w-full md:min-w-[1150px] items-center min-h-[62px] py-4.5 sm:py-5 md:rounded-t-2xl shadow-xs select-none"
          style={LEADERBOARD_TABLE_GRID_STYLE}
        >
          {/* 1. Checkbox */}
          <div className="px-3 flex items-center justify-center">
            <input
              type="checkbox"
              checked={deferredSortedStudents.length > 0 && selectedIds.length === deferredSortedStudents.length}
              onChange={toggleAll}
              className="rounded-md border-slate-300 dark:border-slate-600 bg-white dark:bg-navy-800 text-brand-600 focus:ring-brand-500 w-4.5 h-4.5 cursor-pointer transition-all hover:border-brand-500"
              title="Select / Deselect all students"
            />
          </div>

          {/* 2. Rank */}
          <div className="px-3 text-left flex items-center text-slate-800 dark:text-slate-100">
            <span className="whitespace-nowrap">Rank</span>
          </div>

          {/* 3. Register No */}
          <div className="px-3 text-left flex items-center text-slate-800 dark:text-slate-100">
            <span className="whitespace-nowrap">Register No</span>
          </div>

          {/* 4. Student */}
          <div className="px-3 flex items-center text-left min-w-0 text-slate-800 dark:text-slate-100">
            <span className="whitespace-nowrap">Student</span>
          </div>

          {/* 5. Dept / Year */}
          <div className="px-3 text-left min-w-0 flex items-center text-slate-800 dark:text-slate-100">
            <span className="whitespace-nowrap">Dept / Year</span>
          </div>

          {/* 6. LeetCode Handle */}
          <div className="px-3 text-left min-w-0 flex items-center text-slate-800 dark:text-slate-100">
            <span className="whitespace-nowrap">LeetCode Handle</span>
          </div>

          {/* 7. Solved */}
          <div className="px-3 text-center flex items-center justify-center text-emerald-700 dark:text-emerald-400 font-black">
            <span className="whitespace-nowrap">Solved</span>
          </div>

          {/* 8. Contest */}
          <div className="px-3 text-center flex items-center justify-center text-rose-700 dark:text-rose-400 font-black">
            <span className="whitespace-nowrap">Contest</span>
          </div>

          {/* 9. Rating */}
          <div className="px-3 text-center flex items-center justify-center text-amber-700 dark:text-amber-400 font-black">
            <span className="whitespace-nowrap">Rating</span>
          </div>

          {/* 10. Contest Rank */}
          <div className="px-3 text-center flex items-center justify-center text-indigo-700 dark:text-indigo-400 font-black">
            <span className="whitespace-nowrap">Contest Rank</span>
          </div>

          {/* 11. Actions */}
          <div className="px-3 text-center flex items-center justify-center text-slate-700 dark:text-slate-300 font-black">
            <span className="whitespace-nowrap">Actions</span>
          </div>
        </div>

        {/* Virtualized Body */}
        <div className="flex-1 w-full min-w-full md:min-w-[1100px]">
          {loading ? (
            <div className="w-full py-2">
              <div className="hidden md:block">
                <TableSkeleton rows={8} />
              </div>
              <div className="block md:hidden">
                <MobileCardListSkeleton count={6} />
              </div>
            </div>
          ) : deferredSortedStudents.length === 0 ? (
            <div className="flex flex-col items-center justify-center space-y-2 h-full py-12">
              <AlertCircle className="w-6 h-6 text-amber-500" />
              <span className="text-sm font-bold text-slate-800 dark:text-slate-200">No students match the selected filters.</span>
            </div>
          ) : (
            (!isMobile && paginatedStudents.length > 50) ? (
              <List
                height={800}
                itemCount={paginatedStudents.length}
                itemSize={68}
                width="100%"
                itemData={paginatedStudents}
                style={{ overflowX: 'auto' }}
              >
                {({ index, style, data }) => {
                  const student = data[index];
                  return (
                    <FastStudentRow
                      key={student.id}
                      studentId={student.id.toString()}
                      initialStudent={student}
                      index={index + (currentPage - 1) * Number(pageSize)}
                      style={style}
                      isSelected={selectedIds.includes(Number(student.id))}
                      toggleStudent={handleToggleStudentAction}
                      onView={memoizedHandleView}
                      onEdit={memoizedHandleEdit}
                      onRefresh={memoizedHandleRefresh}
                      onDelete={memoizedHandleDelete}
                      isRefreshing={Boolean(syncingIds[String(student.id)])}
                    />
                  );
                }}
              </List>
            ) : (
              <div className="flex flex-col gap-2.5 md:gap-0 pb-2 md:pb-0">
                {paginatedStudents.slice(0, renderedCount).map((student, idx) => (
                  <FastStudentRow
                    key={student.id}
                    studentId={student.id.toString()}
                    initialStudent={student}
                    index={idx + (currentPage - 1) * Number(pageSize)}
                    style={{}}
                    isSelected={selectedIds.includes(Number(student.id))}
                    toggleStudent={handleToggleStudentAction}
                    onView={memoizedHandleView}
                    onEdit={memoizedHandleEdit}
                    onRefresh={memoizedHandleRefresh}
                    onDelete={memoizedHandleDelete}
                    isRefreshing={Boolean(syncingIds[String(student.id)])}
                  />
                ))}
              </div>
            )
          )}
        </div>
      </div>

      {/* Sleek Ultra-Fast Pagination Bar */}
      {totalSolvers > 0 && (
        <div className="flex flex-col sm:flex-row flex-wrap items-center justify-between gap-4 p-4 mt-3 bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-800 rounded-2xl text-xs font-semibold text-slate-600 dark:text-slate-300 shadow-sm w-full overflow-hidden mb-24 md:mb-0">
          <div className="flex items-center justify-center w-full sm:w-auto space-x-2 text-center sm:text-left min-w-0">
            <span className="min-w-0 break-words">Showing <strong className="text-slate-900 dark:text-white font-extrabold">{startSolver}</strong> to <strong className="text-slate-900 dark:text-white font-extrabold">{endSolver}</strong> of <strong className="text-brand-600 dark:text-brand-400 font-extrabold">{totalSolvers}</strong> solvers</span>
          </div>

          <div className="flex flex-col lg:flex-row items-center justify-center gap-4 w-full sm:w-auto">
            {/* Rows Per Page Selector */}
            {totalSolvers > 10 && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap">Per Page:</span>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {(['10', '20', '50', '100', '200'] as const).map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => handlePageSizeChange(size)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${pageSize === size
                        ? 'bg-brand-600 text-white shadow-sm'
                        : 'bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-navy-700'
                        }`}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handlePageChange(1)}
                  disabled={currentPage === 1}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-navy-700 disabled:opacity-40 font-bold"
                  title="First Page"
                >
                  «
                </button>
                <button
                  type="button"
                  onClick={() => handlePageChange(Math.max(1, currentPage - 1))}
                  disabled={currentPage === 1}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-navy-700 disabled:opacity-40 font-bold flex items-center gap-1"
                >
                  <span>‹</span>
                  <span className="hidden sm:inline">Prev</span>
                </button>
                <span className="px-3 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                  {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => handlePageChange(Math.min(totalPages, currentPage + 1))}
                  disabled={currentPage === totalPages}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-navy-700 disabled:opacity-40 font-bold flex items-center gap-1"
                >
                  <span className="hidden sm:inline">Next</span>
                  <span>›</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePageChange(totalPages)}
                  disabled={currentPage === totalPages}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-navy-700 disabled:opacity-40 font-bold"
                  title="Last Page"
                >
                  »
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Viewport-Centered Sticky Floating Student Edit Overlay */}
      <StudentEditOverlay
        isOpen={Boolean(editingStudent)}
        student={editingStudent}
        onClose={() => setEditingStudent(null)}
        onSaveSuccess={(updated) => {
          if (updated && updated.id) {
            studentLiveStore.updateStudent(updated.id, updated);
          }
          queryClient.invalidateQueries({ queryKey: ['students'] });
          queryClient.invalidateQueries({ queryKey: ['students-master'] });
          queryClient.setQueriesData({ queryKey: ['students'] }, (oldData: any) => {
            if (!oldData) return oldData;
            if (Array.isArray(oldData)) {
              return oldData.map((s: any) => s.id === updated.id ? { ...s, ...updated } : s);
            }
            if (oldData.items && Array.isArray(oldData.items)) {
              return {
                ...oldData,
                items: oldData.items.map((s: any) => s.id === updated.id ? { ...s, ...updated } : s)
              };
            }
            return oldData;
          });

          if (onUpdateStudent) {
            onUpdateStudent(updated);
          }
          setEditingStudent(null);
        }}
      />

      {/* Viewport-Centered Student Delete Confirmation Modal */}
      {deletingStudent && typeof document !== 'undefined' && createPortal(
        <div
          className="modal-overlay-responsive animate-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isDeleting) setDeletingStudent(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Deactivate student record for ${deletingStudent.name}`}
            className="modal-container-responsive max-w-md bg-white dark:bg-navy-950 rounded-3xl shadow-lg border border-rose-200 dark:border-rose-900/50 p-6 space-y-4 animate-modal-content"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <div className="text-center space-y-2">
              <h3 className="text-lg font-black text-slate-900 dark:text-white">Deactivate Student?</h3>
              <p className="text-sm text-slate-700 dark:text-slate-200 font-medium leading-relaxed">
                Are you sure you want to deactivate <strong className="text-slate-900 dark:text-white">{deletingStudent.name}</strong> ({deletingStudent.reg_no})?
              </p>
            </div>
            <div className="flex items-center space-x-3 pt-2">
              <button
                type="button"
                onClick={() => setDeletingStudent(null)}
                disabled={isDeleting}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-navy-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSoftDelete}
                disabled={isDeleting}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-lg shadow-rose-600/30 transition-colors disabled:opacity-50"
              >
                {isDeleting ? 'Deactivating...' : 'Confirm Deactivate'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ================================================================
          STUDENT PROFILE MODAL — Portal-Mounted Viewport-Safe Dialog
          ================================================================ */}
      {viewingStudent && typeof document !== 'undefined' && createPortal(
        <div
          className="modal-overlay-responsive animate-modal-backdrop"
          onClick={(e) => { if (e.target === e.currentTarget) startTransition(() => setViewingStudent(null)); }}
        >
          {/* Modal panel — centered with safe margins from top & bottom */}
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Student profile for ${viewingStudent.name}`}
            className="modal-container-responsive mobile-responsive-modal bg-white dark:bg-navy-950 rounded-3xl shadow-lg border border-slate-200 dark:border-slate-800 animate-modal-content"
            onClick={(e) => e.stopPropagation()}
          >

            {/* A. STICKY HEADER */}
            <div className="shrink-0 p-5 sm:p-6 bg-gradient-to-r from-brand-900 via-indigo-900 to-navy-950 text-white flex items-start justify-between relative overflow-hidden">

              {/* Identity */}
              <div className="flex items-center space-x-3 sm:space-x-4 z-10 min-w-0 flex-1 pr-3">
                {/* Avatar */}
                <div className="shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-brand-500 to-indigo-600 text-white font-black text-lg sm:text-xl flex items-center justify-center shadow-lg border border-white/20">
                  {viewingStudent.name ? viewingStudent.name.charAt(0).toUpperCase() : 'S'}
                </div>

                {/* Name + meta */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <h2 className="text-base sm:text-xl font-black text-white leading-tight break-words uppercase">
                      {(viewingStudent.name || '').toUpperCase()}
                    </h2>
                    {viewingStudent.college_rank && (
                      <span className="shrink-0 px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-400 text-amber-950 shadow-sm">
                        Rank #{viewingStudent.college_rank}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] sm:text-xs text-brand-200 font-mono font-bold break-all">
                    {viewingStudent.reg_no}
                    {' | '}
                    <span className="text-white font-bold">
                      {viewingStudent.department?.name || viewingStudent.department?.code}
                    </span>
                    {' | '}
                    {viewingStudent.year_level} Year
                  </p>
                </div>
              </div>

              {/* Close button */}
              <button
                type="button"
                onClick={() => startTransition(() => setViewingStudent(null))}
                aria-label="Close student profile"
                className="shrink-0 z-10 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-rose-500 text-white transition-all font-black text-xs flex items-center gap-1.5 cursor-pointer shadow-sm"
              >
                <X className="w-4 h-4" />
                <span>Close</span>
              </button>
            </div>

            {/* B. SCROLLABLE CONTENT */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-4">

              {/* LeetCode Handle */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-brand-50/60 dark:bg-brand-950/30 border border-brand-200/60 dark:border-brand-800/40">
                <div className="flex items-center space-x-2.5 min-w-0">
                  <div className="shrink-0 p-2 rounded-xl bg-amber-500 text-white font-black text-xs">LC</div>
                  <div className="min-w-0">
                    <span className="text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300 block">LeetCode Username</span>
                    <p className="font-mono font-bold text-sm text-brand-600 dark:text-brand-400 break-all">
                      {viewingStudent.username || viewingStudent.canonical_username || 'Not Linked'}
                    </p>
                  </div>
                </div>
                {viewingStudent.leetcode_url && (
                  <a
                    href={viewingStudent.leetcode_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 inline-flex items-center space-x-1.5 px-3.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold shadow-md transition-all cursor-pointer"
                  >
                    <span>View on LeetCode</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {/* Problem Stats: Total + Easy + Medium + Hard */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-center flex flex-col justify-center">
                  <span className="text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">Total Solved</span>
                  <span className="text-3xl font-black text-slate-900 dark:text-white mt-1">
                    {viewingStudent.stats?.total_solved ?? (viewingStudent.total_solved ?? 0)}
                  </span>
                </div>
                <div className="p-4 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/60 dark:border-emerald-800/40 text-center">
                  <span className="text-[10px] uppercase font-bold text-emerald-600 dark:text-emerald-400">Easy</span>
                  <span className="text-2xl font-black text-emerald-700 dark:text-emerald-300 block mt-1">
                    {viewingStudent.stats?.easy_solved ?? (viewingStudent.easy_solved ?? 0)}
                  </span>
                </div>
                <div className="p-4 rounded-2xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-800/40 text-center">
                  <span className="text-[10px] uppercase font-bold text-amber-600 dark:text-amber-400">Medium</span>
                  <span className="text-2xl font-black text-amber-700 dark:text-amber-300 block mt-1">
                    {viewingStudent.stats?.medium_solved ?? (viewingStudent.medium_solved ?? 0)}
                  </span>
                </div>
                <div className="p-4 rounded-2xl bg-rose-50/60 dark:bg-rose-950/30 border border-rose-200/60 dark:border-rose-800/40 text-center">
                  <span className="text-[10px] uppercase font-bold text-rose-600 dark:text-rose-400">Hard</span>
                  <span className="text-2xl font-black text-rose-700 dark:text-rose-300 block mt-1">
                    {viewingStudent.stats?.hard_solved ?? (viewingStudent.hard_solved ?? 0)}
                  </span>
                </div>
              </div>

              {/* Contest Performance */}
              <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-indigo-50/60 via-purple-50/30 to-brand-50/60 dark:from-navy-950 dark:via-indigo-950/30 dark:to-navy-950 border border-indigo-200/60 dark:border-indigo-800/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center space-x-2 min-w-0">
                    <Award className="w-4 h-4 sm:w-5 sm:h-5 text-amber-500 shrink-0" />
                    <h4 className="text-sm font-black text-slate-900 dark:text-white break-words">
                      {viewingStudent.contest_name || viewingStudent.public_contest_result?.contest_name || viewingStudent.stats?.recent_contest_name || 'Weekly Contest'}
                    </h4>
                  </div>
                  <span className="shrink-0 px-3 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-400/30">
                    {viewingStudent.public_contest_result?.status === 'PUBLIC_ATTENDED' || viewingStudent.public_contest_result?.status === 'ATTENDED'
                      ? 'Public Attended'
                      : viewingStudent.public_contest_result?.status === 'VIRTUAL_ATTENDED'
                        ? 'Virtual Attended'
                        : viewingStudent.public_contest_result?.score_display && !viewingStudent.public_contest_result.score_display.includes('Not Attended')
                          ? 'Public Attended'
                          : 'Not Attended'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <div className="p-3 rounded-xl bg-white/80 dark:bg-navy-950/80 border border-slate-200/80 dark:border-slate-800 text-center">
                    <span className="text-[10px] font-bold text-slate-500 block">Contest Score</span>
                    <p className="text-sm sm:text-base font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
                      {viewingStudent.public_contest_result?.score_display || viewingStudent.stats?.recent_contest_score || '0'}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-white/80 dark:bg-navy-950/80 border border-slate-200/80 dark:border-slate-800 text-center">
                    <span className="text-[10px] font-bold text-slate-500 block">Contest Rating</span>
                    <p
                      className="text-sm sm:text-base font-black text-amber-500 mt-0.5 cursor-pointer"
                      title={(() => {
                        const r = viewingStudent.public_contest_result?.contest_rating || viewingStudent.stats?.contest_rating;
                        return r && !isNaN(Number(r)) ? `Exact Rating: ${Number(r).toFixed(3)}` : undefined;
                      })()}
                    >
                      {(() => {
                        const r = viewingStudent.public_contest_result?.contest_rating || viewingStudent.stats?.contest_rating;
                        const att = (viewingStudent as any).lc_contest_standing?.attended_count ?? (viewingStudent.stats as any)?.official_contests;
                        return formatContestRating(r, '—', att);
                      })()}
                    </p>
                  </div>
                  {(() => {
                    const rInfo = getRankBadgeInfo(viewingStudent);
                    return (
                      <div className="p-3 rounded-xl bg-white/80 dark:bg-navy-950/80 border border-slate-200/80 dark:border-slate-800 text-center">
                        <span className="text-[10px] font-bold text-slate-500 block">{rInfo.label}</span>
                        <p className="text-sm sm:text-base font-black text-indigo-600 dark:text-indigo-400 mt-0.5">
                          {rInfo.value}
                        </p>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Activity & Consistency */}
              <div className="grid grid-cols-3 gap-3">
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-center">
                  <div className="flex items-center justify-center space-x-1 text-orange-500">
                    <Activity className="w-4 h-4" />
                    <span className="text-xs font-black">{viewingStudent.streak_count || 0} Days</span>
                  </div>
                  <span className="text-[10px] font-bold text-slate-500 mt-1 block">Active Streak</span>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-center">
                  <div className="flex items-center justify-center space-x-1 text-purple-500">
                    <Award className="w-4 h-4" />
                    <span className="text-xs font-black">{viewingStudent.longest_streak || 0} Days</span>
                  </div>
                  <span className="text-[10px] font-bold text-slate-500 mt-1 block">Longest Streak</span>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-center">
                  <div className="flex items-center justify-center space-x-1 text-emerald-500">
                    <TrendingUp className="w-4 h-4" />
                    <span className="text-xs font-black">
                      {viewingStudent.consistency_score !== undefined && viewingStudent.consistency_score !== null
                        ? `${Math.min(100, Math.round(viewingStudent.consistency_score > 1 ? viewingStudent.consistency_score : viewingStudent.consistency_score * 100))}%`
                        : '—'}
                    </span>
                  </div>
                  <span className="text-[10px] font-bold text-slate-500 mt-1 block">Consistency</span>
                </div>
              </div>

            </div>
            {/* END SCROLLABLE CONTENT */}


            {/* C. STICKY FOOTER */}
            <div className="shrink-0 px-4 sm:px-6 py-3 sm:py-4 bg-slate-50 dark:bg-navy-950 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="text-[11px] text-slate-600 dark:text-slate-300 font-bold hidden sm:block">
                Nandha Engineering College - LeetCode Tracker
              </div>
              <div className="flex flex-wrap gap-2 sm:gap-3 ml-auto">
                {onSelectStudent && (
                  <button
                    type="button"
                    onClick={() => {
                      const s = viewingStudent;
                      startTransition(() => setViewingStudent(null));
                      onSelectStudent(s);
                    }}
                    className="px-4 sm:px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-md transition-all cursor-pointer"
                  >
                    View Full Analytics
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => startTransition(() => setViewingStudent(null))}
                  className="px-4 sm:px-5 py-2 bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-black shadow-sm transition-all cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
            {/* END FOOTER */}

          </div>
        </div>,
        document.body
      )}



    </div>
  );
};


export const LeaderboardTable = React.memo(LeaderboardTableComponent);
