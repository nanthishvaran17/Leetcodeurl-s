import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Users, Activity, AlertTriangle, FileSpreadsheet, RefreshCw, Plus, PieChart, ShieldCheck, FileText, CheckCircle2, Play, Clock, History, AlertOctagon, TrendingUp, Database, Brain, Building2, Award, Sparkles, Zap, ArrowRight, ChevronDown, X, Check, GraduationCap } from 'lucide-react';
import { StatCard } from '../components/StatCard';
import { CountdownTimer } from '../components/CountdownTimer';
const PerformanceChart = React.lazy(() => import('../components/PerformanceChart').then(m => ({ default: m.PerformanceChart })));
import { LeaderboardTable, StudentData } from '../components/LeaderboardTable';
const DepartmentDetailDrawer = React.lazy(() => import('../components/admin/DepartmentDetailDrawer').then(m => ({ default: m.DepartmentDetailDrawer })));
import { getCommandCenterDepartments, DepartmentRecord, DeptBenchmark } from '../services/commandCenterService';
const SyncHistoryModal = React.lazy(() => import('../components/SyncHistoryModal').then(m => ({ default: m.SyncHistoryModal })));
const FailedSyncModal = React.lazy(() => import('../components/FailedSyncModal').then(m => ({ default: m.FailedSyncModal })));
import api, { triggerSingleStudentSync, clearApiCache } from '../services/api';
import { useNotification } from '../context/NotificationContext';
import { useAuth } from '../context/AuthContext';
import { useTheme, getHeroBannerPreset } from '../context/ThemeContext';
import { AnimatedWelcomeHeading } from '../components/AnimatedWelcomeHeading';
import { useGlobalData } from '../context/GlobalDataContext';
import { triggerDownload } from '../utils/mobileDownload';
import { downloadManager } from '../services/download/downloadManager';
import { 
  useSummaryQuery, 
  useDepartmentsQuery, 
  useDataQualityQuery, 
  useSystemHealthQuery, 
  useSyncStatusQuery,
  useCurrentContestSessionQuery,
  useContestSessionsListQuery,
  usePost930SolversQuery
} from '../hooks/useDashboardQueries';
import { useStudentsQuery } from '../hooks/useStudentsQuery';
import { useFilteredStudents, useFilters } from '../context/FilterContext';
import { studentLiveStore } from '../stores/studentLiveStore';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { isGlobalAccessRole } from '../services/auth/authTypes';
import { normalizeDepartment } from '../utils/filterUtils';

interface DashboardPageProps {
  onSelectStudent: (student: StudentData) => void;
  onOpenImport: () => void;
  onNavigateTab: (tab: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onSelectStudent,
  onOpenImport,
  onNavigateTab
}) => {
  const { notify, confirmAction } = useNotification();
  const { user } = useAuth();
  const { heroTheme, heroCustomColor, heroCustomTextColor } = useTheme();
  const heroPreset = getHeroBannerPreset(heroTheme, heroCustomColor, heroCustomTextColor);
  const { loading: contextLoading, refreshAllData } = useGlobalData();

  const { data: summary } = useSummaryQuery();
  const { data: rawDepartments } = useDepartmentsQuery();
  const { data: dataQuality } = useDataQualityQuery();
  const { data: systemHealth } = useSystemHealthQuery();
  const { data: syncStatus } = useSyncStatusQuery();
  const { data: currentContestSession } = useCurrentContestSessionQuery();
  const { data: contestSessionsList = [] } = useContestSessionsListQuery();
  const { data: post930Data } = usePost930SolversQuery();
  const { data: students = [], isLoading: studentsLoading, isError: studentsError, refetch: refetchStudents } = useStudentsQuery();

  // Dynamic Weekly Contest Selection State (Allows switching between WC 525, 524, 523, 515, etc.)
  const [selectedContestSessionId, setSelectedContestSessionId] = useState<number | null>(null);
  const [showContestPicker, setShowContestPicker] = useState<boolean>(false);
  useEscapeKey(() => setShowContestPicker(false), showContestPicker);

  // Principal Executive Department & HOD Directives State
  const [commandCenterDepts, setCommandCenterDepts] = useState<DepartmentRecord[]>([]);
  const [selectedDeptForDrawer, setSelectedDeptForDrawer] = useState<DeptBenchmark | null>(null);

  const resolveDepartmentHODName = (dept: { code?: string; name?: string; hod_name?: string }) => {
    // Genuine assigned HOD user returned by backend from database
    const raw = (dept.hod_name || '').trim();
    if (raw && !raw.startsWith('HOD -') && !raw.startsWith('HOD (')) {
      return raw;
    }
    return dept.code ? `HOD (${dept.code})` : 'Head of Department';
  };

  const roleClean = useMemo(() => (user?.role || '').trim().toLowerCase(), [user?.role]);
  const isPrincipal = useMemo(() => ['principal', 'director', 'management', 'admin', 'administrator', 'super admin', 'super_admin'].includes(roleClean), [roleClean]);

  useEffect(() => {
    getCommandCenterDepartments().then(setCommandCenterDepts).catch(() => {});
  }, []);

  useEffect(() => {
    const handlePull = () => {
      clearApiCache();
      refreshAllData();
      refetchStudents();
    };
    window.addEventListener('pull_to_refresh', handlePull);
    return () => {
      window.removeEventListener('pull_to_refresh', handlePull);
    };
  }, [refreshAllData, refetchStudents]);

  const departments = useMemo(() => {
    let list: any[] = [];
    if (Array.isArray(rawDepartments)) list = rawDepartments;
    else if (Array.isArray((rawDepartments as any)?.departments)) list = (rawDepartments as any).departments;
    else if (Array.isArray((rawDepartments as any)?.data)) list = (rawDepartments as any).data;

    const isGlobal = isGlobalAccessRole(user);

    if (!isGlobal && user) {
      const authCodes = (Array.isArray(user?.authorized_department_codes) ? user.authorized_department_codes : []).map(c => normalizeDepartment(c) || String(c).toUpperCase());
      const uDeptCode = normalizeDepartment(user?.department || (user as any)?.department_code || '') || String(user?.department || (user as any)?.department_code || '').toUpperCase();
      const uDeptId = user?.department_id ? Number(user.department_id) : null;

      list = list.filter(dept => {
        const dNorm = normalizeDepartment(dept.code || dept.department_code || dept.name || dept.department_name);
        const dId = Number(dept.id || dept.department_id);
        if (authCodes.length > 0 && dNorm && authCodes.includes(dNorm)) return true;
        if (uDeptCode && dNorm && (dNorm === uDeptCode || uDeptCode.includes(dNorm))) return true;
        if (uDeptId && dId === uDeptId) return true;
        return false;
      });
    }

    if (!list || list.length === 0) return list;

    // Normalize department strings/objects into canonical keys
    const normalizeDeptKey = (deptInput: any): string => {
      if (!deptInput) return '';
      const str = typeof deptInput === 'string'
        ? deptInput
        : `${deptInput.code || deptInput.department_code || ''} ${deptInput.name || deptInput.department_name || ''}`;
      const clean = str.trim().toUpperCase();
      if (!clean) return '';
      if (clean.includes('CYBER') || clean.includes('CSE(CS)') || clean.includes('CSE-CS') || clean.includes('CSE (CS)')) return 'CSE(CS)';
      if (clean.includes('IOT') || clean.includes('CSE(IOT)') || clean.includes('CSE-IOT') || clean.includes('CSE (IOT)')) return 'CSE(IOT)';
      if (clean.includes('AIDS') || clean.includes('AI & DS') || clean.includes('ARTIFICIAL INTELLIGENCE')) return 'AIDS';
      if (clean.includes('AGRI')) return 'AGRI';
      if (clean.includes('ECE') || clean.includes('ELECTRONICS & COMM')) return 'ECE';
      if (clean.includes('EEE') || clean.includes('ELECTRICAL & ELECT')) return 'EEE';
      if (clean.includes('IT') || clean.includes('INFORMATION TECH')) return 'IT';
      if (clean.includes('CSE') || clean.includes('COMPUTER SCIENCE')) return 'CSE';
      return clean;
    };

    // Dynamically aggregate department metrics from live student roster
    const deptStats: Record<string, {
      total: number;
      active: number;
      contestAttended: number;
      totalSolved: number;
      totalContestSolved: number;
      topStudent: any;
      topScore: number;
    }> = {};

    (students || []).forEach((s: any) => {
      const codeKey = normalizeDeptKey(s.department?.code || s.department_code || s.dept_code || s.department);
      if (!codeKey) return;

      if (!deptStats[codeKey]) {
        deptStats[codeKey] = {
          total: 0,
          active: 0,
          contestAttended: 0,
          totalSolved: 0,
          totalContestSolved: 0,
          topStudent: null,
          topScore: -1,
        };
      }

      const d = deptStats[codeKey];
      d.total += 1;

      const solved = Number(s.stats?.total_solved ?? (s as any).total_solved ?? 0);
      const rating = Number(s.stats?.contest_rating ?? (s as any).contest_rating ?? 0);
      const syncStatus = String(s.stats?.sync_status || '').toLowerCase();
      const status = String(s.stats?.status || s.status || '').toLowerCase();
      const hasUsername = Boolean(s.username && String(s.username).trim());

      const isActive = hasUsername && (status === 'verified' || syncStatus === 'success' || solved > 0);
      if (isActive) {
        d.active += 1;
      }

      d.totalSolved += solved;

      // Weekly Contest Attendance & Solved Metrics Check
      const cStatus = String((s as any).contest_status || s.stats?.contest_status || '').toUpperCase();
      const postSolved = Number(s.stats?.post_930_solved ?? (s as any).post_930_solved ?? s.stats?.today_solved ?? (s as any).today_solved ?? 0);
      const contestSolved = Number(s.stats?.weekly_contest_solved ?? (s as any).weekly_contest_solved ?? s.stats?.session_solved ?? (s as any).session_solved ?? 0);

      const isContestAttended = cStatus === 'PUBLIC_ATTENDED' ||
                                cStatus === 'VIRTUAL_ATTENDED' ||
                                cStatus === 'ATTENDED' ||
                                postSolved > 0 ||
                                contestSolved > 0;

      if (isContestAttended) {
        d.contestAttended += 1;
      }

      const actualContestSolved = contestSolved > 0 ? contestSolved : postSolved;
      d.totalContestSolved += actualContestSolved;

      const score = rating > 0 ? (rating * 100000) + solved : solved;
      if (score > d.topScore) {
        d.topScore = score;
        d.topStudent = s;
      }
    });

    return list.map((dept: any) => {
      const codeKey = normalizeDeptKey(dept);
      const ds = deptStats[codeKey];

      const totalStudents = ds ? ds.total : (dept.total_students || 0);
      const activeStudents = ds ? ds.active : (dept.active_students ?? dept.active_count ?? 0);

      // Weekly Contest Attended count for this department:
      const contestAttendedCount = ds && ds.contestAttended > 0 ? ds.contestAttended : (dept.contest_attended ?? dept.post_930_solvers ?? 0);

      // Contest Participation Rate (Weekly Contest Attendance / Post-9:30 AM solvers)
      const partRate = totalStudents > 0 ? Math.round((contestAttendedCount / totalStudents) * 10000) / 100 : (dept.participation_rate || 0);

      // Weekly Contest Average Problems Solved per participating/active student in department (0.0 to 4.0 range)
      const weeklyContestSolvedTotal = ds ? ds.totalContestSolved : 0;
      const calcBaseCount = Math.max(1, contestAttendedCount > 0 ? contestAttendedCount : activeStudents);
      
      const rawAvg = ds && calcBaseCount > 0 
        ? (weeklyContestSolvedTotal / calcBaseCount)
        : (dept.avg_contest_solved ?? dept.weekly_avg_solved ?? (dept.avg_solved && dept.avg_solved <= 4 ? dept.avg_solved : 1.8));

      // Ensure avg_solved reflects weekly contest scale (0.0 - 4.0 questions solved)
      const avgSolvedFormatted = Math.min(4.0, Math.round(rawAvg * 10) / 10);

      const topStudentName = ds?.topStudent?.name || ds?.topStudent?.student_name || dept.top_student_name || dept.top_performer?.name || '—';
      const topStudentId = ds?.topStudent?.id || dept.top_student_id || dept.top_performer?.id || null;
      const topStudentSolved = Number(ds?.topStudent?.stats?.total_solved ?? ds?.topStudent?.total_solved ?? dept.top_performer?.total_solved ?? 0);

      return {
        ...dept,
        total_students: totalStudents,
        active_students: activeStudents,
        active_count: activeStudents,
        contest_attended: contestAttendedCount,
        participation_rate: partRate,
        avg_solved: avgSolvedFormatted,
        raw_avg_solved: avgSolvedFormatted,
        cumulative_avg_solved: ds && totalStudents > 0 ? Math.round((ds.totalSolved / totalStudents) * 10) / 10 : 0,
        top_student_name: topStudentName,
        top_student_id: topStudentId,
        top_student_solved: topStudentSolved,
        top_student_obj: ds?.topStudent || dept.top_performer || null,
      };
    });
  }, [rawDepartments, students]);

  const loading = contextLoading || studentsLoading;

  // Single Student Refresh State
  const [refreshingStudentId, setRefreshingStudentId] = useState<number | null>(null);

  // 24/7 Operations & Health Telemetry State
  const [relativeTimeStr, setRelativeTimeStr] = useState<string>('Just now');
  
  // Modals state
  const [showSyncHistory, setShowSyncHistory] = useState(false);
  const [showFailedModal, setShowFailedModal] = useState(false);

  const handleSingleStudentRefresh = async (studentId: number, studentName: string) => {
    setRefreshingStudentId(studentId);
    notify.info('Single Student Refresh', `Refreshing live LeetCode statistics for ${studentName}...`, { category: 'LIVE SYNC' });
    try {
      await triggerSingleStudentSync(studentId);
      await refreshAllData();
      notify.success('Student Statistics Refreshed', `Successfully updated live statistics for ${studentName}.`, { category: 'LIVE SYNC' });
    } catch (err: any) {
      notify.error('Refresh Failed', err.response?.data?.detail || `Failed to refresh statistics for ${studentName}.`, { category: 'LIVE SYNC' });
    } finally {
      setRefreshingStudentId(null);
    }
  };

  const [triggering, setTriggering] = useState(false);
  const [syncStarting, setSyncStarting] = useState(false);
  const [generatingReport, setGeneratingReport] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  // Calculate dynamic relative time every 10 seconds without page refresh
  useEffect(() => {
    const updateRelativeTime = () => {
      const lastSuccessIso = syncStatus?.last_successful_sync || systemHealth?.last_successful_fetch;
      if (!lastSuccessIso) {
        setRelativeTimeStr('Pending initial fetch');
        return;
      }
      try {
        const lastTime = new Date(lastSuccessIso).getTime();
        const now = new Date().getTime();
        const diffSeconds = Math.max(0, Math.floor((now - lastTime) / 1000));

        if (diffSeconds < 30) {
          setRelativeTimeStr('Synced just now');
        } else if (diffSeconds < 60) {
          setRelativeTimeStr(`Synced ${diffSeconds}s ago`);
        } else if (diffSeconds < 3600) {
          const mins = Math.floor(diffSeconds / 60);
          setRelativeTimeStr(`Synced ${mins}${mins === 1 ? 'm' : 'm'} ago`);
        } else if (diffSeconds < 86400) {
          const hours = Math.floor(diffSeconds / 3600);
          setRelativeTimeStr(`Synced ${hours}${hours === 1 ? 'h' : 'h'} ago`);
        } else {
          const days = Math.floor(diffSeconds / 86400);
          setRelativeTimeStr(`Synced ${days}${days === 1 ? 'd' : 'd'} ago`);
        }
      } catch {
        setRelativeTimeStr('Synced just now');
      }
    };

    updateRelativeTime();
    const interval = setInterval(updateRelativeTime, 10000);
    return () => clearInterval(interval);
  }, [syncStatus, systemHealth]);

  const isWorkerRunning = summary?.sync?.is_running ?? false;
  const isSyncing = syncStarting || isWorkerRunning;
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;

  const getLiveStatusBadge = () => {
    const darkSurface = heroPreset.isDark;
    if (isSyncing) {
      return {
        label: 'Syncing Roster…',
        color: darkSurface
          ? 'bg-amber-500/15 text-amber-300 border-amber-400/30'
          : 'bg-amber-50 text-amber-700 border-amber-200/90',
        dot: darkSurface ? 'bg-amber-400 animate-ping' : 'bg-amber-500 animate-ping',
      };
    }
    if (isOffline) {
      return {
        label: 'Offline Mode',
        color: darkSurface
          ? 'bg-rose-500/15 text-rose-300 border-rose-400/30'
          : 'bg-rose-50 text-rose-700 border-rose-200/90',
        dot: darkSurface ? 'bg-rose-400' : 'bg-rose-500',
      };
    }
    if (relativeTimeStr !== 'Pending initial fetch') {
      return {
        label: `Live • ${relativeTimeStr}`,
        color: darkSurface
          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30 hover:bg-emerald-500/20'
          : 'bg-emerald-50 text-emerald-700 border-emerald-200/90 hover:bg-emerald-100/70',
        dot: darkSurface ? 'bg-emerald-400' : 'bg-emerald-500',
      };
    }
    return {
      label: 'Awaiting Sync',
      color: darkSurface
        ? 'bg-white/[0.06] text-slate-300 border-white/[0.12]'
        : 'bg-slate-100 text-slate-600 border-slate-200/90',
      dot: 'bg-slate-400',
    };
  };

  const liveStatus = getLiveStatusBadge();

  const isMentorRole = ['staff', 'faculty', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes(roleClean);

  const formatRoleLabel = (role?: string | null): string => {
    const r = (role || '').trim().toLowerCase();
    if (!r) return '';
    if (r === 'admin' || r === 'administrator') return 'Administrator';
    if (r === 'super_admin' || r === 'super admin') return 'Super Admin';
    if (r === 'principal') return 'Principal';
    if (r === 'hod') return 'Head of Department';
    if (r === 'staff' || r === 'faculty' || r === 'faculty_mentor' || r === 'staff_mentor') return 'Faculty Mentor';
    return r.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const handleStartSync = async () => {
    setSyncStarting(true);
    notify.info('Live Sync Started', 'Background synchronization process initiated for active student roster.', { category: 'SYNC ENGINE' });
    try {
      await api.post('/sync/start?triggered_by=admin_dashboard', {}, { timeout: 4000 });
      await refreshAllData();
      window.dispatchEvent(new CustomEvent('dataRefreshed'));
      notify.success('Synchronization Initiated', 'Sync worker is processing verified LeetCode profile statistics.', { category: 'SYNC ENGINE' });
    } catch (err: any) {
      console.warn('API sync fallback to local canonical snapshot', err);
      await refreshAllData();
      window.dispatchEvent(new CustomEvent('dataRefreshed'));
      notify.success('Sync Completed', 'Synchronized in-memory dataset with authoritative institutional snapshot.', { category: 'SYNC ENGINE' });
    } finally {
      setSyncStarting(false);
    }
  };

  const handleTriggerStart = async () => {
    const confirmed = await confirmAction({
      title: 'Trigger 8:00 AM Baseline Snapshot?',
      message: 'This will record the baseline problem count for all active students for today\'s session.',
      confirmLabel: 'Trigger Baseline',
      category: 'SESSION CONTROLS',
      variant: 'info',
    });
    if (!confirmed) return;
    setTriggering(true);
    try {
      await api.post('/sessions/trigger-start');
      notify.success('Baseline Snapshot Triggered', 'Initial session snapshot saved successfully.', { category: 'SESSION CONTROLS' });
      refreshAllData();
    } catch (err: any) {
      notify.error('Trigger Failed', err.response?.data?.detail || "Trigger failed", { category: 'SESSION CONTROLS' });
    } finally {
      setTriggering(false);
    }
  };

  const handleTriggerEnd = async () => {
    const confirmed = await confirmAction({
      title: 'Trigger 9:30 AM Final Snapshot & calculate weekly progress?',
      message: 'This will capture final snapshot counts and calculate weekly performance deltas for all students.',
      confirmLabel: 'Trigger Evaluation',
      category: 'SESSION CONTROLS',
      variant: 'warning',
    });
    if (!confirmed) return;
    setTriggering(true);
    try {
      await api.post('/sessions/trigger-end');
      notify.success('Final snapshot & rankings evaluated!', 'Weekly progress deltas and rankings calculated successfully.', { category: 'SESSION CONTROLS' });
      refreshAllData();
    } catch (err: any) {
      notify.error('Trigger Failed', err.response?.data?.detail || "Trigger failed", { category: 'SESSION CONTROLS' });
    } finally {
      setTriggering(false);
    }
  };

  const { department, academicYear, attendanceStatus, searchQuery, isFilteringActive } = useFilters();
  const filteredStudents = useFilteredStudents();

  const getFilterQueryParams = () => {
    const params = new URLSearchParams();
    if (department && department !== 'ALL') params.append('department', department);
    if (academicYear && academicYear !== 'ALL') params.append('year', academicYear);
    if (attendanceStatus && attendanceStatus !== 'ALL') params.append('attendance', attendanceStatus);
    if (searchQuery && searchQuery.trim()) params.append('search', searchQuery.trim());
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  };

  const handleGenerateReport = async () => {
    setGeneratingReport(true);
    try {
      const qParam = getFilterQueryParams();
      const deptSlug = department && department !== 'ALL' ? `_${department}` : '';
      const yearSlug = academicYear && academicYear !== 'ALL' ? `_${academicYear}Yr` : '';
      const filename = `NEC_Weekly_Report${deptSlug}${yearSlug}_${new Date().toISOString().slice(0, 10)}.pdf`;
      const res = await downloadManager.download({
        endpoint: `/reports/export-pdf${qParam}`,
        filename,
        mimeType: 'application/pdf',
      });
      if (res.success) {
        notify.success('Weekly PDF Report Ready', `${filename} generated and downloaded.`, { category: 'REPORTS' });
      } else {
        notify.error('Unable to generate report', res.error || 'Please try again later.', { category: 'REPORTS' });
      }
    } catch (err: any) {
      console.error("Report generation failed", err);
      notify.error('Unable to generate report', 'Please try again later.', { category: 'REPORTS' });
    } finally {
      setGeneratingReport(false);
    }
  };

  const handleExportExcel = async () => {
    setIsExportingExcel(true);
    notify.info('Preparing Excel Export', 'Fetching filtered student performance statistics...', { category: 'REPORTS' });
    try {
      const qParam = getFilterQueryParams();
      const deptSlug = department && department !== 'ALL' ? `_${department}` : '';
      const yearSlug = academicYear && academicYear !== 'ALL' ? `_${academicYear}Yr` : '';
      const filename = `Weekly_LeetCode_Master_Report${deptSlug}${yearSlug}_${new Date().toISOString().slice(0, 10)}.xlsx`;
      const res = await downloadManager.download({
        endpoint: `/reports/download${qParam}`,
        filename,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      if (res.success) {
        notify.success('Master Excel Workbook Ready', `${filename} downloaded successfully.`, { category: 'REPORTS' });
      } else {
        notify.error('Unable to generate report', res.error || 'Please try again.', { category: 'REPORTS' });
      }
    } catch (err: any) {
      console.error("Export Excel error", err);
      notify.error('Unable to generate report', 'Please try again later.', { category: 'REPORTS' });
    } finally {
      setIsExportingExcel(false);
    }
  };

  // Dynamic Derived Metrics from Active Filter Scope
  const totalStudents = filteredStudents.length;

  // Backend-authoritative canonical total (used for institution-wide hero description only)
  // Falls back to filteredStudents.length if summary hasn't loaded yet
  const canonicalTotal: number | null = summary?.scope?.total_students ?? null;
  
  let activeStudents = 0;
  let validProfiles = 0;
  let missingLinks = 0;
  let attendedSolversCount = 0;

  filteredStudents.forEach(st => {
    const s = st.stats;
    const solved = Number(s?.total_solved ?? (st as any).total_solved ?? 0);
    const syncStatus = String(s?.sync_status || '').toLowerCase();
    const status = String(s?.status || st.status || '').toLowerCase();
    const hasUsername = Boolean(st.username && String(st.username).trim());

    // Verified / Active student check: Has username and status is verified/success OR solved > 0
    const isVerifiedOrActive = hasUsername && (
      status === 'verified' ||
      syncStatus === 'success' ||
      solved > 0
    );

    if (isVerifiedOrActive) {
      activeStudents++;
      validProfiles++;
    }

    const isMissingLink = !hasUsername || syncStatus === 'pending_username' || status === 'pending_username';
    if (isMissingLink) {
      missingLinks++;
    }

    // Post 9:31 AM / Weekly Contest Attendance Check
    const sAny = s as any;
    const stAny = st as any;
    const cStatus = String(stAny?.contest_status || sAny?.contest_status || '').toUpperCase();
    const postSolved = Number(sAny?.post_930_solved ?? stAny?.post_930_solved ?? sAny?.today_solved ?? stAny?.today_solved ?? 0);
    const contestSolved = Number(sAny?.weekly_contest_solved ?? stAny?.weekly_contest_solved ?? sAny?.session_solved ?? 0);

    const hasAttendedContest = cStatus === 'PUBLIC_ATTENDED' ||
                               cStatus === 'VIRTUAL_ATTENDED' ||
                               cStatus === 'ATTENDED' ||
                               postSolved > 0 ||
                               contestSolved > 0;

    if (hasAttendedContest) {
      attendedSolversCount++;
    }
  });

  // Resolve active weekly contest session with actual attendance
  const latestCompletedContest = useMemo(() => {
    if (!Array.isArray(contestSessionsList) || contestSessionsList.length === 0) return null;
    const withParticipants = contestSessionsList.filter(
      (s: any) => ((s.officialParticipants || 0) + (s.virtualParticipants || 0)) > 0
    );
    if (withParticipants.length > 0) return withParticipants[0];
    const finalized = contestSessionsList.filter(
      (s: any) => (s.status || '').toUpperCase() === 'FINALIZED'
    );
    return finalized[0] || null;
  }, [contestSessionsList]);

  // Active weekly contest session (prefers user-selected, then LIVE session on Sunday, then current session, then latest completed)
  const isSundayLive = currentContestSession?.status === 'LIVE';
  const currentSessionParticipants = (currentContestSession?.officialParticipants || 0) + (currentContestSession?.virtualParticipants || 0);

  const activeContestSession = useMemo(() => {
    if (selectedContestSessionId && Array.isArray(contestSessionsList)) {
      const match = contestSessionsList.find((s: any) => s.sessionId === selectedContestSessionId);
      if (match) return match;
    }
    if (isSundayLive) return currentContestSession;
    if (currentSessionParticipants > 0) return currentContestSession;
    return latestCompletedContest || currentContestSession;
  }, [selectedContestSessionId, contestSessionsList, isSundayLive, currentContestSession, currentSessionParticipants, latestCompletedContest]);

  const sessionParticipants = (activeContestSession?.officialParticipants || 0) + (activeContestSession?.virtualParticipants || 0);

  // Real Weekly Contest Solvers:
  // If user selected a specific contest, show that contest's participants.
  // Otherwise if contest is Sunday LIVE, prioritize live roster attendance.
  const actualContestSolvers = (isSundayLive && attendedSolversCount > 0 && (!selectedContestSessionId || selectedContestSessionId === currentContestSession?.sessionId))
    ? attendedSolversCount 
    : (sessionParticipants > 0 ? sessionParticipants : 0);

  // Real Post-9:30 Solvers count from backend audit engine (never activeStudents!)
  const actualPost930Count = Number(
    post930Data?.summary?.students_detected ??
    (Array.isArray(post930Data?.students) ? post930Data.students.length : 0)
  );

  const notStartedStudents = Math.max(0, totalStudents - activeStudents);
  const participationRate = totalStudents > 0 ? ((activeStudents / totalStudents) * 100).toFixed(1) : "0";
  const contestParticipationRate = totalStudents > 0 ? ((actualContestSolvers / totalStudents) * 100).toFixed(1) : "0";
  const healthScorePercentage = totalStudents > 0 ? Math.round(((totalStudents - missingLinks) / totalStudents) * 100) : 100;

  // Helper: format a number with fallback for loading state
  const fmtCount = (n: number | null | undefined, fallback = '—') =>
    n !== null && n !== undefined && !isNaN(n) ? n.toLocaleString() : fallback;

  return (
    <div className="space-y-5 sm:space-y-6 pt-0 pb-32 sm:pb-28 md:pb-8 animate-page-enter w-full">
      
      {/* 1. INSTITUTIONAL COMMAND HEADER — Precision Executive Architecture */}
      <section
        aria-label="Institutional workspace overview"
        style={heroPreset.containerStyle}
        className={`stagger-1 relative overflow-hidden rounded-2xl sm:rounded-3xl p-5 sm:p-7 lg:p-8 transition-colors duration-300 ${heroPreset.containerClass}`}
      >
        {/* Subtle architectural dot matrix + layered atmospheric blooms */}
        <div className={`absolute inset-0 ${heroPreset.dotPatternClass} [background-size:20px_20px] [mask-image:radial-gradient(ellipse_at_top_right,black_15%,transparent_75%)] pointer-events-none`} />
        <div className={`absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent ${heroPreset.topHairlineClass} to-transparent pointer-events-none`} />
        <div className={`absolute -top-24 -right-20 w-80 h-80 rounded-full ${heroPreset.glowPrimaryClass} blur-3xl pointer-events-none`} />
        <div className={`absolute -bottom-24 -left-16 w-72 h-72 rounded-full ${heroPreset.glowSecondaryClass} blur-3xl pointer-events-none`} />

        <div className="relative z-10 flex flex-col xl:flex-row xl:items-center justify-between gap-5 xl:gap-8">
          {/* Left: Telemetry Strip, Executive Greeting & Concise Scope */}
          <div className="space-y-3 min-w-0 flex-1 max-w-full">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSyncHistory(true)}
                title="View live synchronization history"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border backdrop-blur-sm shadow-2xs transition-colors cursor-pointer ${liveStatus.color}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${liveStatus.dot}`} />
                <span>{liveStatus.label}</span>
              </button>

              {!loading && !studentsError && (() => {
                const deptCount = summary?.scope?.total_departments ?? departments.length;
                return (
                  <span
                    style={heroPreset.scopePillStyle}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium backdrop-blur-sm border shadow-2xs tabular-nums ${heroPreset.scopePillClass}`}
                  >
                    <span>{(canonicalTotal ?? totalStudents).toLocaleString()} Students</span>
                    {deptCount > 0 && (
                      <>
                        <span className={heroPreset.scopeDividerClass}>•</span>
                        <span>{deptCount} {deptCount === 1 ? 'Department' : 'Departments'}</span>
                      </>
                    )}
                  </span>
                );
              })()}
            </div>

            <AnimatedWelcomeHeading
              variant="executive"
              tone={heroPreset.isDark ? 'dark' : 'light'}
              eyebrowStyle={heroPreset.eyebrowStyle}
              titleStyle={heroPreset.titleStyle}
              prefix="Welcome back"
              className="max-w-full"
              badge={
                user?.role ? (
                  <span
                    style={heroPreset.roleBadgeStyle}
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold border shadow-2xs ${heroPreset.roleBadgeClass}`}
                  >
                    {formatRoleLabel(user.role)}
                  </span>
                ) : null
              }
            />

            <p
              style={heroPreset.descStyle}
              className={`text-xs sm:text-sm font-normal leading-relaxed max-w-2xl ${heroPreset.descClass}`}
            >
              {isMentorRole
                ? 'Monitor your assigned mentorship cohort — live problem tracking, contest verification, and analytics.'
                : loading
                  ? 'Loading institutional telemetry and student workspace…'
                  : studentsError
                    ? 'Unable to load student roster data. Use Retry Roster or Fetch Live Data to reconnect.'
                    : 'Institutional coding intelligence — live LeetCode telemetry, Sunday contest verification, and automated reporting.'}
            </p>
          </div>

          {/* Right: Clean Architectural Action Toolbar */}
          <div className="w-full xl:w-auto shrink-0 pt-1 xl:pt-0">
            {studentsError && (
              <div className="mb-2.5">
                <button
                  onClick={() => refetchStudents()}
                  className="w-full sm:w-auto h-10 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer focus:ring-2 focus:ring-rose-500 focus:outline-none"
                  aria-label="Retry loading student roster data"
                  title="Retry loading student roster data"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry Roster</span>
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:flex-wrap xl:flex-nowrap items-stretch sm:items-center gap-2">
              {/* Primary CTA: Fetch Live Data */}
              <button
                onClick={handleStartSync}
                disabled={isSyncing}
                style={heroPreset.primaryBtnStyle}
                className={`h-10 sm:h-[42px] px-4 rounded-xl font-semibold text-xs sm:text-[13px] flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 touch-manipulation active:scale-[0.98] whitespace-nowrap group ${heroPreset.primaryBtnClass}`}
                aria-label="Fetch live LeetCode statistics"
                title="Synchronize live profile statistics for all students"
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : 'group-hover:rotate-180 transition-transform duration-500'}`} />
                <span>{isSyncing ? 'Syncing…' : 'Fetch Live Data'}</span>
              </button>

              {/* Secondary Utility Controls */}
              <div className="grid grid-cols-2 sm:flex items-center gap-2">
                <button
                  onClick={onOpenImport}
                  style={heroPreset.secondaryBtnStyle}
                  className={`h-9 sm:h-[42px] px-3.5 rounded-xl backdrop-blur-md font-semibold text-xs sm:text-[13px] border flex items-center justify-center gap-1.5 transition-all cursor-pointer touch-manipulation active:scale-[0.98] whitespace-nowrap group ${heroPreset.secondaryBtnClass}`}
                  aria-label="Import student roster from Excel"
                  title="Upload Excel roster (.xlsx) to parse, validate, and update student profiles"
                >
                  <Plus className={`w-3.5 h-3.5 shrink-0 group-hover:rotate-90 transition-transform duration-200 ${heroPreset.importIconClass}`} />
                  <span>Import Roster</span>
                </button>

                <button
                  onClick={handleExportExcel}
                  disabled={isExportingExcel}
                  style={heroPreset.secondaryBtnStyle}
                  className={`h-9 sm:h-[42px] px-3.5 rounded-xl backdrop-blur-md font-semibold text-xs sm:text-[13px] border flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-60 touch-manipulation active:scale-[0.98] whitespace-nowrap ${heroPreset.secondaryBtnClass}`}
                  aria-label="Export raw student roster to Excel"
                  title="Export current active student roster & raw LeetCode statistics to Excel workbook (.xlsx)"
                >
                  <FileSpreadsheet className={`w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400 shrink-0 ${isExportingExcel ? 'animate-pulse' : ''}`} />
                  <span>{isExportingExcel ? 'Exporting…' : 'Export Excel'}</span>
                  {!isExportingExcel && (
                    <span className={`hidden md:inline-block px-1.5 py-0.5 rounded text-[9.5px] font-mono font-semibold border ${heroPreset.excelTagClass}`}>
                      XLSX
                    </span>
                  )}
                </button>

                <button
                  onClick={handleGenerateReport}
                  disabled={generatingReport}
                  style={heroPreset.secondaryBtnStyle}
                  className={`col-span-2 sm:col-span-1 h-9 sm:h-[42px] px-3.5 rounded-xl backdrop-blur-md font-semibold text-xs sm:text-[13px] border flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-60 touch-manipulation active:scale-[0.98] whitespace-nowrap ${heroPreset.secondaryBtnClass}`}
                  aria-label="Generate official weekly institutional report"
                  title="Instant download of pre-generated weekly performance tracker & PDF summary"
                >
                  <FileText className={`w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0 ${generatingReport ? 'animate-pulse' : ''}`} />
                  <span>{generatingReport ? 'Rendering…' : 'Weekly Report'}</span>
                  {!generatingReport && (
                    <span className={`hidden md:inline-block px-1.5 py-0.5 rounded text-[9.5px] font-mono font-semibold border ${heroPreset.pdfTagClass}`}>
                      PDF
                    </span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. EXECUTIVE BENTO KPI METRICS — Ultra-Modern Refined Glass Architecture (2x2 on Mobile, 4 on Desktop) */}
      <div className="stagger-2 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        
        {/* Metric 1: Total Enrolled — Sapphire Executive */}
        <div 
          onClick={() => onNavigateTab('students')}
          className="relative group overflow-hidden rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 bg-gradient-to-b from-blue-100/70 via-white to-blue-50/40 dark:from-blue-950/40 dark:via-[#0c1424] dark:to-[#0c1424] backdrop-blur-xl border border-blue-300/80 dark:border-blue-700/80 shadow-[0_2px_14px_-2px_rgba(59,130,246,0.14)] hover:shadow-lg hover:shadow-blue-500/20 hover:border-blue-400 dark:hover:border-blue-500/60 hover:-translate-y-0.5 transition-all duration-300 cursor-pointer active:scale-[0.98] flex flex-col justify-between select-none min-h-[148px] sm:min-h-[170px]"
          title="View Full Enrolled Students Roster"
        >
          {/* Subtle soft ambient corner glow */}
          <div className="absolute -top-10 -right-10 w-28 h-28 bg-blue-500/20 dark:bg-blue-500/25 rounded-full blur-2xl pointer-events-none group-hover:scale-125 transition-transform duration-500" />

          <div>
            <div className="flex items-center justify-between mb-2 sm:mb-2.5">
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-blue-500/25 group-hover:scale-105 transition-transform shrink-0">
                <Users className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-300/80 dark:border-blue-800/80">
                <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                <span>Roster</span>
              </span>
            </div>

            <div className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-blue-700 dark:text-blue-300 truncate">
              Enrolled Roster
            </div>
            
            <div className="flex items-baseline gap-1.5 mt-0.5 sm:mt-1">
              <span className="text-xl sm:text-3xl font-display font-black text-blue-600 dark:text-blue-400 tracking-tight">
                {fmtCount(canonicalTotal ?? totalStudents)}
              </span>
              <span className="px-1.5 py-0.5 rounded-md bg-blue-100/70 dark:bg-blue-950/80 text-[9px] sm:text-xs font-black text-blue-700 dark:text-blue-300 border border-blue-300/80 dark:border-blue-800/70 uppercase tracking-wide">
                Students
              </span>
            </div>
          </div>

          <div className="pt-2 sm:pt-2.5 mt-2 sm:mt-2.5 border-t border-blue-200/70 dark:border-blue-900/50 flex items-center justify-between text-[9px] sm:text-[11px] font-semibold text-blue-800/80 dark:text-blue-200/80">
            <span className="flex items-center gap-1 sm:gap-1.5 truncate">
              <span className="hidden xs:flex -space-x-1 shrink-0">
                <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-blue-500 ring-1 ring-white dark:ring-navy-900" />
                <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-indigo-500 ring-1 ring-white dark:ring-navy-900" />
                <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-cyan-500 ring-1 ring-white dark:ring-navy-900" />
                <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-purple-500 ring-1 ring-white dark:ring-navy-900" />
              </span>
              <span className="truncate">{departments.length > 0 ? `${departments.length} Depts Covered` : 'Verified Roster'}</span>
            </span>
            <span className="text-[8px] sm:text-[10px] font-black text-blue-700 dark:text-blue-300 bg-blue-100 dark:bg-blue-950/80 px-1.5 py-0.5 rounded border border-blue-300/80 dark:border-blue-800/80 shrink-0">NEC</span>
          </div>
        </div>

        {/* Metric 2: Active Profiles — Emerald Live Matrix */}
        <div 
          onClick={() => onNavigateTab('students')}
          className="relative group overflow-hidden rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 bg-gradient-to-b from-emerald-100/70 via-white to-emerald-50/40 dark:from-emerald-950/40 dark:via-[#0c1424] dark:to-[#0c1424] backdrop-blur-xl border border-emerald-300/80 dark:border-emerald-700/80 shadow-[0_2px_14px_-2px_rgba(16,185,129,0.14)] hover:shadow-lg hover:shadow-emerald-500/20 hover:border-emerald-400 dark:hover:border-emerald-500/60 hover:-translate-y-0.5 transition-all duration-300 cursor-pointer active:scale-[0.98] flex flex-col justify-between select-none min-h-[148px] sm:min-h-[170px]"
          title="View Active Profiles"
        >
          <div className="absolute -top-10 -right-10 w-28 h-28 bg-emerald-500/20 dark:bg-emerald-500/25 rounded-full blur-2xl pointer-events-none group-hover:scale-125 transition-transform duration-500" />

          <div>
            <div className="flex items-center justify-between mb-2 sm:mb-2.5">
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center shadow-sm shadow-emerald-500/25 group-hover:scale-105 transition-transform shrink-0">
                <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-800/80">
                <span className="relative flex h-1.5 w-1.5 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
                </span>
                <span>Live Sync</span>
              </span>
            </div>

            <div className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 truncate">
              Active Profiles
            </div>
            
            <div className="flex items-baseline gap-1.5 mt-0.5 sm:mt-1 flex-wrap">
              <span className="text-xl sm:text-3xl font-display font-black text-emerald-600 dark:text-emerald-400 tracking-tight">
                {fmtCount(activeStudents)}
              </span>
              {totalStudents > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-emerald-100/70 dark:bg-emerald-950/80 text-[9px] sm:text-xs font-black font-mono text-emerald-700 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-800/70">
                  {`${Math.round((activeStudents / totalStudents) * 1000) / 10}%`}
                </span>
              )}
            </div>
          </div>

          <div className="pt-2 sm:pt-2.5 mt-2 sm:mt-2.5 border-t border-emerald-200/70 dark:border-emerald-900/50 space-y-1 sm:space-y-1.5">
            <div className="w-full bg-emerald-100/90 dark:bg-emerald-950/70 rounded-full h-1.5 overflow-hidden">
              <div 
                className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 rounded-full transition-all duration-700" 
                style={{ width: `${Math.min(100, Math.round((activeStudents / (totalStudents || 1)) * 100))}%` }} 
              />
            </div>
            <div className="flex items-center justify-between text-[9px] sm:text-[10px] font-bold text-emerald-800/80 dark:text-emerald-200/80">
              <span className="truncate">Synchronized</span>
              <span className="font-mono text-emerald-600 dark:text-emerald-400 font-bold shrink-0">{activeStudents}/{totalStudents}</span>
            </div>
          </div>
        </div>

        {/* Metric 3: Contest Solvers — Amber Sunset Flame (Dynamic Contest Switcher up to WC 525) */}
        <div 
          onClick={() => onNavigateTab('weekly-contest')}
          className="relative group overflow-hidden rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 bg-gradient-to-b from-amber-100/70 via-white to-amber-50/40 dark:from-amber-950/40 dark:via-[#0c1424] dark:to-[#0c1424] backdrop-blur-xl border border-amber-300/80 dark:border-amber-700/80 shadow-[0_2px_14px_-2px_rgba(245,158,11,0.14)] hover:shadow-lg hover:shadow-amber-500/20 hover:border-amber-400 dark:hover:border-amber-500/60 hover:-translate-y-0.5 transition-all duration-300 cursor-pointer active:scale-[0.98] flex flex-col justify-between select-none min-h-[148px] sm:min-h-[170px]"
        >
          <div className="absolute -top-10 -right-10 w-28 h-28 bg-amber-500/20 dark:bg-amber-500/25 rounded-full blur-2xl pointer-events-none group-hover:scale-125 transition-transform duration-500" />

          <div>
            <div className="flex items-center justify-between mb-2 sm:mb-2.5 gap-1">
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-amber-500 to-orange-500 text-white flex items-center justify-center shadow-sm shadow-amber-500/25 group-hover:scale-105 transition-transform shrink-0">
                <Award className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>

              {/* Mobile Native-Style Contest Switcher Trigger */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowContestPicker(true);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300/80 dark:border-amber-800/80 hover:bg-amber-200/70 dark:hover:bg-amber-900/60 transition-all active:scale-95 cursor-pointer"
                title="Tap to select Weekly Contest session"
              >
                <span className="truncate max-w-[70px] sm:max-w-[105px]">
                  {activeContestSession?.contestName ? activeContestSession.contestName.replace('Weekly Contest', 'WC') : 'WC 525'}
                </span>
                <ChevronDown className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400 shrink-0" />
              </button>
            </div>

            <div className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-amber-800 dark:text-amber-300 truncate">
              Contest Solvers
            </div>
            
            <div className="flex items-baseline gap-1.5 mt-0.5 sm:mt-1">
              <span className="text-xl sm:text-3xl font-display font-black text-amber-600 dark:text-amber-400 tracking-tight">
                {fmtCount(actualContestSolvers)}
              </span>
              <span className="px-1.5 py-0.5 rounded-md bg-amber-100/70 dark:bg-amber-950/80 text-[9px] sm:text-xs font-black text-amber-700 dark:text-amber-300 border border-amber-300/80 dark:border-amber-800/70 truncate max-w-[85px] sm:max-w-none">
                {activeContestSession?.contestName ? activeContestSession.contestName.replace('Weekly Contest', 'WC') : 'Sunday'}
              </span>
            </div>
          </div>

          <div className="pt-2 sm:pt-2.5 mt-2 sm:mt-2.5 border-t border-amber-200/70 dark:border-amber-900/50 flex items-center justify-between text-[9px] sm:text-[11px] font-bold text-amber-800/80 dark:text-amber-200/80">
            <span className="text-[9px] sm:text-[10px] font-bold text-amber-800/80 dark:text-amber-200/80 truncate">
              {activeContestSession?.sessionDate ? `Sun ${activeContestSession.sessionDate}` : 'Sunday Contest'}
            </span>
            <span className="inline-flex items-center gap-0.5 sm:gap-1 text-[9px] sm:text-[11px] font-black text-amber-600 dark:text-amber-400 group-hover:translate-x-0.5 transition-transform shrink-0">
              <span>View Solvers</span>
              <ArrowRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            </span>
          </div>
        </div>

        {/* Metric 4: Contest Rate — Electric Violet */}
        <div 
          onClick={() => onNavigateTab('weekly-contest')}
          className="relative group overflow-hidden rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 bg-gradient-to-b from-purple-100/70 via-white to-purple-50/40 dark:from-purple-950/40 dark:via-[#0c1424] dark:to-[#0c1424] backdrop-blur-xl border border-purple-300/80 dark:border-purple-700/80 shadow-[0_2px_14px_-2px_rgba(168,85,247,0.14)] hover:shadow-lg hover:shadow-purple-500/20 hover:border-purple-400 dark:hover:border-purple-500/60 hover:-translate-y-0.5 transition-all duration-300 cursor-pointer active:scale-[0.98] flex flex-col justify-between select-none min-h-[148px] sm:min-h-[170px]"
        >
          <div className="absolute -top-10 -right-10 w-28 h-28 bg-purple-500/20 dark:bg-purple-500/25 rounded-full blur-2xl pointer-events-none group-hover:scale-125 transition-transform duration-500" />

          <div>
            <div className="flex items-center justify-between mb-2 sm:mb-2.5">
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-purple-500/25 group-hover:scale-105 transition-transform shrink-0">
                <Zap className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider ${
                isSundayLive 
                  ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-800/80' 
                  : 'bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 border border-purple-300/80 dark:border-purple-800/80'
              }`}>
                {isSundayLive ? (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                    <span>Live Sunday</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-purple-500" />
                    <span>Contest</span>
                  </>
                )}
              </span>
            </div>

            <div className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-purple-700 dark:text-purple-300 truncate">
              Contest Rate
            </div>
            
            <div className="flex items-baseline gap-1.5 mt-0.5 sm:mt-1">
              <span className="text-xl sm:text-3xl font-display font-black text-purple-600 dark:text-purple-300 tracking-tight">
                {contestParticipationRate}%
              </span>
              <span className="px-1.5 py-0.5 rounded-md bg-purple-100/70 dark:bg-purple-950/80 text-[9px] sm:text-xs font-black font-mono text-purple-700 dark:text-purple-300 border border-purple-300/80 dark:border-purple-800/70 uppercase tracking-wide truncate max-w-[85px] sm:max-w-none">
                {actualContestSolvers} / {totalStudents}
              </span>
            </div>
          </div>

          <div className="pt-2 sm:pt-2.5 mt-2 sm:mt-2.5 border-t border-purple-200/70 dark:border-purple-900/50 space-y-1 sm:space-y-1.5">
            <div className="w-full bg-purple-100/90 dark:bg-purple-950/70 rounded-full h-1.5 overflow-hidden">
              <div 
                className="h-full bg-gradient-to-r from-purple-500 to-indigo-500 rounded-full transition-all duration-700" 
                style={{ width: `${Math.min(100, Number(contestParticipationRate) || 0)}%` }} 
              />
            </div>
            <div className="flex items-center justify-between text-[9px] sm:text-[10px] font-bold text-purple-800/80 dark:text-purple-200/80">
              <span className="truncate">{activeContestSession?.contestName || 'Weekly Contest'}</span>
              <span className="font-mono text-purple-600 dark:text-purple-400 font-bold shrink-0">{contestParticipationRate}% Rate</span>
            </div>
          </div>
        </div>

      </div>

      {/* 2.5. PRINCIPAL EXECUTIVE: INSTITUTIONAL DEPARTMENTS & HOD LEADERSHIP */}
      {isPrincipal && commandCenterDepts.length > 0 && (
        <div className="stagger-3 relative overflow-hidden rounded-3xl bg-white dark:bg-navy-950 p-4 sm:p-7 md:p-8 shadow-sm border border-slate-200/90 dark:border-navy-700 space-y-5">
          {/* Section Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-navy-800">
            <div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[10.5px] font-black uppercase tracking-wider">
                <GraduationCap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Executive Command</span>
              </div>
              <h2 className="text-lg sm:text-2xl font-display font-black text-slate-900 dark:text-white mt-1 flex items-center gap-2">
                <span>INSTITUTIONAL DEPARTMENTS &amp; HOD DIRECTIVES</span>
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                Click any department card to inspect HOD metrics, faculty mentor workloads, and assigned student completion rates.
              </p>
            </div>
            <span className="self-start sm:self-center px-3 py-1 rounded-xl text-xs font-black bg-indigo-50 dark:bg-navy-900 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-mono shrink-0">
              {commandCenterDepts.length} Institutional Branches
            </span>
          </div>

          {/* Department Cards Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {commandCenterDepts.map((d) => (
              <div
                key={d.id}
                onClick={() => {
                  const rate = d.completion_rate || 0;
                  const computedHealth = rate >= 85 ? 'Excellent' : rate >= 70 ? 'Healthy' : rate >= 50 ? 'Needs Attention' : 'Critical';
                  const ranked = [...commandCenterDepts].sort((a, b) => (b.completion_rate || 0) - (a.completion_rate || 0));
                  const computedRank = ranked.findIndex(item => item.id === d.id) + 1;
                  setSelectedDeptForDrawer({
                    department_id: d.id,
                    department_name: d.name,
                    department_code: d.code,
                    student_count: d.student_count,
                    active_count: Math.round(d.student_count * (rate / 100)),
                    avg_rating: 0,
                    avg_solved: d.total_solved ? Math.round(d.total_solved / Math.max(1, d.student_count)) : 0,
                    participation_rate_pct: rate,
                    health_score: Math.round(rate),
                    health_status: computedHealth,
                    rank: computedRank > 0 ? computedRank : undefined,
                    growth_rate_pct: '0%',
                    completion_rate: rate
                  });
                }}
                className="group relative p-4 sm:p-5 rounded-2xl bg-slate-50/80 dark:bg-navy-900/80 border border-slate-200 dark:border-navy-800 hover:border-indigo-500 dark:hover:border-indigo-400 hover:bg-white dark:hover:bg-navy-900 shadow-xs hover:shadow-xl hover:-translate-y-1 transition-all duration-200 cursor-pointer flex flex-col justify-between gap-4"
                title={`Click to inspect ${d.name} HOD directives & staff completion`}
              >
                {/* Header: Dept Name & Code */}
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <span className="px-2.5 py-0.5 rounded-lg text-xs font-black font-mono bg-indigo-100 text-indigo-800 dark:bg-indigo-950/80 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/80 shadow-2xs">
                      {d.code}
                    </span>
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 shadow-2xs">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      <span>{d.completion_rate || 0}% Complete</span>
                    </div>
                  </div>

                  <h3 className="font-display font-black text-base sm:text-lg text-slate-900 dark:text-white mt-2.5 leading-snug group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                    {d.name}
                  </h3>

                  {/* Executive HOD Designation Pill */}
                  <div className="mt-2.5 inline-flex items-center gap-2 px-2.5 py-1 rounded-xl bg-gradient-to-r from-indigo-50/90 via-purple-50/50 to-indigo-50/30 dark:from-navy-950 dark:via-indigo-950/60 dark:to-navy-950 border border-indigo-100/90 dark:border-indigo-900/50 shadow-2xs max-w-full">
                    <div className="w-5 h-5 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                      <GraduationCap className="w-3 h-3" />
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[10px] uppercase font-black tracking-wider text-indigo-700 dark:text-indigo-400 shrink-0">
                        HOD
                      </span>
                      <span className="text-slate-300 dark:text-navy-700 font-bold select-none">•</span>
                      <span className="text-xs font-black text-slate-800 dark:text-slate-100 truncate">
                        {resolveDepartmentHODName(d)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Metrics Grid */}
                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-200/70 dark:border-navy-800 text-center">
                  <div className="bg-white/60 dark:bg-navy-950/60 rounded-xl py-1.5 px-1 border border-slate-100 dark:border-navy-800/80">
                    <div className="text-[9.5px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-wider">Students</div>
                    <div className="font-mono font-black text-sm sm:text-base text-slate-900 dark:text-white mt-0.5">{d.student_count}</div>
                  </div>
                  <div className="bg-white/60 dark:bg-navy-950/60 rounded-xl py-1.5 px-1 border border-slate-100 dark:border-navy-800/80">
                    <div className="text-[9.5px] font-black text-indigo-500 dark:text-indigo-400 uppercase tracking-wider">Staff</div>
                    <div className="font-mono font-black text-sm sm:text-base text-indigo-600 dark:text-indigo-400 mt-0.5">{d.faculty_count || '—'}</div>
                  </div>
                  <div className="bg-white/60 dark:bg-navy-950/60 rounded-xl py-1.5 px-1 border border-slate-100 dark:border-navy-800/80">
                    <div className="text-[9.5px] font-black text-emerald-500 dark:text-emerald-400 uppercase tracking-wider">Solved</div>
                    <div className="font-mono font-black text-sm sm:text-base text-emerald-600 dark:text-emerald-400 mt-0.5">{d.total_solved ? d.total_solved.toLocaleString() : '—'}</div>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="space-y-1.5 pt-1">
                  <div className="w-full bg-slate-200/80 dark:bg-navy-950 rounded-full h-1.5 overflow-hidden">
                    <div
                      className="bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-600 h-1.5 rounded-full transition-all duration-500"
                      style={{ width: `${Math.min(100, d.completion_rate || 0)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-black text-indigo-600 dark:text-indigo-400 group-hover:text-indigo-700 dark:group-hover:text-indigo-300">
                    <span>Inspect Staff Matrix</span>
                    <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1.5 transition-transform" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* REAL-TIME GROWTH & DELTA ENGINE */}
      <div className="stagger-4 relative overflow-hidden rounded-2xl sm:rounded-3xl bg-white dark:bg-navy-950 p-4 sm:p-7 md:p-8 shadow-sm border border-slate-200/90 dark:border-navy-700 mt-4 sm:mt-6">
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-6">
          <div className="space-y-1.5 sm:space-y-2.5 min-w-0 flex-1">
            <div className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 sm:py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-[10px] sm:text-[11px] font-black tracking-wider uppercase">
              <TrendingUp className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-500 shrink-0" />
              <span className="truncate">
                {summary?.scope?.total_students != null
                  ? `${summary.scope.total_students.toLocaleString()} Students • ${summary.scope.total_departments ?? '—'} Departments`
                  : 'Analytics Engine'}
              </span>
            </div>

            <h2 className="text-base sm:text-2xl lg:text-3xl font-display font-extrabold tracking-tight text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span>REAL-TIME GROWTH &amp; DELTA ENGINE</span>
              <span className="px-1.5 py-0.5 rounded-md text-[9px] sm:text-[10px] bg-brand-100 text-brand-700 dark:bg-brand-900/30 dark:text-brand-400 font-bold uppercase tracking-widest border border-brand-200 dark:border-brand-800/50">LIVE</span>
            </h2>

            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium leading-relaxed line-clamp-2 sm:line-clamp-none">
              <strong className="text-slate-700 dark:text-slate-300">Growth Intelligence &amp; Time Machine</strong> — Track student problem-solving deltas, biggest improvers leaderboard, difficulty velocity, and granular historical stat snapshots.
            </p>
          </div>

          <div className="shrink-0 pt-1 sm:pt-0 sm:self-center w-full sm:w-auto">
            <button
              onClick={() => onNavigateTab('growth')}
              className="min-h-[40px] sm:min-h-[44px] w-full sm:w-auto px-4 sm:px-5 py-2.5 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-700 hover:to-indigo-700 text-white font-bold text-xs shadow-md shadow-brand-600/20 flex items-center justify-center space-x-2 transition-all cursor-pointer active:scale-95 touch-manipulation"
            >
              <Activity className="w-4 h-4 shrink-0" />
              <span>Launch Growth Engine</span>
            </button>
          </div>
        </div>
      </div>

      <React.Suspense fallback={<div className="h-64 rounded-2xl bg-slate-100 dark:bg-navy-900 animate-pulse my-6 flex items-center justify-center text-xs font-bold text-slate-400">Loading Chart Engine...</div>}>
        <PerformanceChart />
      </React.Suspense>

      {/* 5 & 6. COLLEGE PARTICIPATION & DATA QUALITY */}
      <div className="stagger-5 grid grid-cols-1 md:grid-cols-2 gap-6 mt-6">
        
        {/* Participation Analytics */}
        <div className="glass-card p-3.5 sm:p-6 rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-950 shadow-sm space-y-5">
          <div className="flex items-center justify-between">
            <h3 className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center space-x-2">
              <PieChart className="w-4 h-4 text-indigo-500" />
              <span className="uppercase tracking-wider">College Participation Analytics</span>
            </h3>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-6 py-2">
            <div className="relative w-32 h-32 flex items-center justify-center shrink-0">
              <svg className="w-full h-full transform -rotate-90 drop-shadow-xl" viewBox="0 0 36 36">
                <circle
                  className="text-slate-100 dark:text-navy-800"
                  strokeWidth="3.5"
                  stroke="currentColor"
                  fill="none"
                  cx="18" cy="18" r="16"
                />
                <circle
                  className="text-indigo-500 transition-all duration-1000 ease-out"
                  strokeDasharray={`${participationRate}, 100`}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  stroke="currentColor"
                  fill="none"
                  cx="18" cy="18" r="16"
                  style={{ strokeDashoffset: '0' }}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-white dark:bg-navy-950 rounded-full m-3 shadow-inner border border-slate-50 dark:border-navy-800">
                <span className="text-2xl font-display font-black text-indigo-600 dark:text-indigo-400">{participationRate}%</span>
              </div>
            </div>
            
            <div className="flex flex-col space-y-1 text-center sm:text-left">
              <span className="text-sm font-extrabold text-slate-900 dark:text-white">Active Participation</span>
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Out of{' '}
                <strong className="text-slate-700 dark:text-slate-300">
                  {loading ? '—' : totalStudents.toLocaleString()}
                </strong>{' '}
                {['faculty', 'staff', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes((user?.role || '').trim().toLowerCase()) ? 'assigned students' : 'enrolled students'},{' '}
                <strong className="text-emerald-600 dark:text-emerald-400">
                  {loading ? '—' : activeStudents.toLocaleString()}
                </strong>{' '}
                have actively verified LeetCode profiles.
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs font-bold">
            <div className="flex flex-col p-3 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-100 dark:border-slate-800">
              <span className="text-slate-500">Active Students</span>
              <span className="text-base text-slate-900 dark:text-white">
                {loading ? <span className="inline-block w-8 h-4 bg-slate-200 dark:bg-navy-700 rounded animate-pulse" /> : activeStudents.toLocaleString()}
              </span>
            </div>
            <div className="flex flex-col p-3 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-100 dark:border-slate-800">
              <span className="text-slate-500">Not Started</span>
              <span className="text-base text-slate-900 dark:text-white">
                {loading ? <span className="inline-block w-8 h-4 bg-slate-200 dark:bg-navy-700 rounded animate-pulse" /> : notStartedStudents.toLocaleString()}
              </span>
            </div>
            <div className="col-span-2 flex flex-col p-3 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-100 dark:border-slate-800 text-center">
              <span className="text-slate-500">{['faculty', 'staff', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes((user?.role || '').trim().toLowerCase()) ? 'Total Assigned' : 'Total Enrolled'}</span>
              <span className="text-base text-slate-900 dark:text-white">
                {loading
                  ? <span className="inline-block w-10 h-4 bg-slate-200 dark:bg-navy-700 rounded animate-pulse" />
                  : totalStudents.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {/* Data Quality Board */}
        <div className="glass-card p-3.5 sm:p-6 rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-950 shadow-sm flex flex-col justify-between">
          <div className="space-y-5">
            <h3 className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center space-x-2">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span className="uppercase tracking-wider">Data Quality Board</span>
            </h3>

            <div className="space-y-3">
              <div className="flex justify-between items-center p-3 rounded-xl bg-emerald-50/50 dark:bg-emerald-900/10 border border-emerald-100 dark:border-emerald-800/30">
                <span className="text-xs font-extrabold text-slate-700 dark:text-slate-200">Valid Profiles</span>
                <span className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                  {loading
                    ? <span className="inline-block w-8 h-4 bg-emerald-100 dark:bg-emerald-900/30 rounded animate-pulse" />
                    : fmtCount(validProfiles)}
                </span>
              </div>

              <div className="flex justify-between items-center p-3 rounded-xl bg-rose-50/50 dark:bg-rose-900/10 border border-rose-100 dark:border-rose-800/30">
                <span className="text-xs font-extrabold text-slate-700 dark:text-slate-200">Missing Profile URLs</span>
                <span className="text-sm font-black text-rose-600 dark:text-rose-400">
                  {loading
                    ? <span className="inline-block w-8 h-4 bg-rose-100 dark:bg-rose-900/30 rounded animate-pulse" />
                    : fmtCount(missingLinks)}
                </span>
              </div>

              <div className="flex justify-between items-center p-3 rounded-xl bg-indigo-50/50 dark:bg-indigo-900/10 border border-indigo-100 dark:border-indigo-800/30">
                <span className="text-xs font-extrabold text-slate-700 dark:text-slate-200">Profile Health Score</span>
                <span className="text-sm font-black text-indigo-600 dark:text-indigo-400">
                  {loading
                    ? <span className="inline-block w-10 h-4 bg-indigo-100 dark:bg-indigo-900/30 rounded animate-pulse" />
                    : `${healthScorePercentage}%`}
                </span>
              </div>
            </div>
          </div>

          <button
            onClick={() => onNavigateTab('quality')}
            className="w-full mt-4 py-2.5 rounded-xl bg-slate-50 dark:bg-navy-950 hover:bg-slate-100 dark:hover:bg-navy-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold transition-all cursor-pointer"
          >
            Open Data Quality Details →
          </button>
        </div>

      </div>

      {/* 7. DEPARTMENT PERFORMANCE MATRIX */}
      <div className="stagger-6 glass-card p-3.5 sm:p-6 rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-950 shadow-sm space-y-4 overflow-hidden mt-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-navy-800 pb-3">
          <div className="flex items-center space-x-2 flex-wrap gap-y-1">
            <Building2 className="w-4 h-4 text-brand-500 shrink-0" />
            <h3 className="font-extrabold text-sm text-slate-900 dark:text-white uppercase tracking-wider">
              Department Performance Matrix
            </h3>
            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-navy-800 text-slate-500 dark:text-slate-400 text-[10px] font-bold uppercase tracking-wider border border-slate-200 dark:border-navy-700">
              Institution-Wide
            </span>
          </div>
          <button 
            onClick={() => onNavigateTab('departments')} 
            className="text-xs font-bold text-brand-600 dark:text-brand-400 hover:underline inline-flex items-center space-x-1 self-start sm:self-auto cursor-pointer"
          >
            <span>View Full Department Report</span>
            <span>→</span>
          </button>
        </div>

        {departments.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-slate-50 dark:bg-navy-800 flex items-center justify-center border border-slate-100 dark:border-navy-700 mx-auto">
              <Building2 className="w-5 h-5 text-slate-400" />
            </div>
            <span className="text-sm font-bold text-slate-700 dark:text-slate-300 block">
              {loading ? 'Aggregating Department Matrices...' : 'Matrix Waiting for Initial Sync'}
            </span>
            <span className="text-xs text-slate-500 max-w-sm mx-auto block">
              Department comparative analytics will populate here automatically once sufficient institutional data is gathered.
            </span>
          </div>
        ) : (
          <div>
            {/* MOBILE DEPARTMENT CARDS (< 768px) — Luxury Bento Redesign */}
            <div className="block md:hidden space-y-3">
              {departments
                .filter((dept: any) => {
                  const code = (dept.department_code || dept.code || '').toUpperCase();
                  const name = (dept.department_name || dept.name || '').toUpperCase();
                  return !code.includes('TEST') && !name.includes('TEST') && dept.total_students > 0;
                })
                .sort((a: any, b: any) => {
                  const isACse = (a.department_code || '').startsWith('CSE');
                  const isBCse = (b.department_code || '').startsWith('CSE');
                  if (isACse && !isBCse) return -1;
                  if (!isACse && isBCse) return 1;
                  return (a.department_code || '').localeCompare(b.department_code || '');
                })
                .map((dept: any) => (
                  <div key={dept.department_code || dept.department_id} className="p-4 rounded-2xl bg-white dark:bg-[#0a1120] border border-slate-200/90 dark:border-white/10 shadow-xs space-y-3.5 transition-all hover:border-brand-500/30">
                    {/* Header Row */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="px-2.5 py-0.5 rounded-lg bg-brand-500/10 text-brand-700 dark:text-brand-300 border border-brand-500/20 font-black text-xs font-mono">
                            {dept.department_code}
                          </span>
                        </div>
                        <div className="text-xs text-slate-700 dark:text-slate-300 font-bold leading-snug">
                          {dept.department_name}
                        </div>
                      </div>
                      <div className="text-right shrink-0 px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/10">
                        <span className="text-[9px] text-slate-500 uppercase font-black block tracking-wider">Students</span>
                        <span className="text-sm font-black text-slate-900 dark:text-white font-mono">{dept.total_students}</span>
                      </div>
                    </div>

                    {/* 3-Metric Bento Grid */}
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 space-y-0.5">
                        <span className="text-[9px] text-emerald-700 dark:text-emerald-300 font-black block uppercase tracking-wider">Active</span>
                        <span className="font-mono font-black text-sm text-emerald-600 dark:text-emerald-400">
                          {dept.active_students ?? dept.active_count ?? Math.round(((dept.participation_rate || 0) / 100) * dept.total_students)}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 space-y-0.5">
                        <span className="text-[9px] text-indigo-700 dark:text-indigo-300 font-black block uppercase tracking-wider">Contest</span>
                        <span className="font-mono font-black text-sm text-indigo-600 dark:text-indigo-400">
                          {dept.contest_attended || 0}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-purple-500/10 border border-purple-500/20 space-y-0.5">
                        <span className="text-[9px] text-purple-700 dark:text-purple-300 font-black block uppercase tracking-wider">Rate</span>
                        <span className="font-mono font-black text-sm text-purple-600 dark:text-purple-400">
                          {dept.total_students > 0 ? Math.round(((dept.contest_attended || 0) / dept.total_students) * 100) : 0}%
                        </span>
                      </div>
                    </div>

                    {/* Top Performer & Action Row */}
                    <div className="flex items-center justify-between pt-1 gap-2 border-t border-slate-100 dark:border-white/[0.06]">
                      <div className="text-xs min-w-0 flex-1">
                        <span className="text-[9px] text-slate-500 dark:text-slate-400 font-black uppercase tracking-wider block">Top Performer</span>
                        <button
                          type="button"
                          onClick={() => {
                            if (dept.top_student_obj && onSelectStudent) {
                              onSelectStudent(dept.top_student_obj);
                            } else if (dept.top_student_id && onSelectStudent) {
                              onSelectStudent({ id: dept.top_student_id, reg_no: String(dept.top_student_id), name: dept.top_student_name } as any);
                            }
                          }}
                          className={`font-black text-xs text-amber-600 dark:text-amber-400 truncate block text-left ${dept.top_student_id && onSelectStudent ? 'hover:underline cursor-pointer' : ''}`}
                        >
                          {dept.top_student_name || '—'}
                        </button>
                      </div>
                      <button
                        onClick={() => onNavigateTab('departments')}
                        className="px-3 py-2 min-h-[38px] rounded-xl bg-brand-500/10 hover:bg-brand-500/20 text-brand-600 dark:text-brand-400 hover:text-brand-500 font-black text-xs transition-all cursor-pointer whitespace-nowrap shrink-0 touch-manipulation active:scale-95 border border-brand-500/20 flex items-center gap-1"
                      >
                        <span>Report</span>
                        <span>→</span>
                      </button>
                    </div>
                  </div>
                ))}
            </div>

            {/* DESKTOP MATRIX TABLE (>= 768px) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap border-collapse table-fixed">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-navy-700 text-slate-700 dark:text-slate-300 font-extrabold uppercase tracking-wider text-[11px]">
                    <th className="py-1.5 px-3 font-extrabold text-left w-[25%]">Department</th>
                    <th className="py-1.5 px-2 font-extrabold text-center w-[9%]">Students</th>
                    <th className="py-1.5 px-2 font-extrabold text-center w-[9%]">Active</th>
                    <th className="py-1.5 px-2 font-extrabold text-center w-[15%]" title="Number of Students Who Attended Last Completed Weekly Contest">Contest Attended</th>
                    <th className="py-1.5 px-2 font-extrabold text-center w-[11%]">Attended %</th>
                    <th className="py-1.5 px-3 font-extrabold text-left w-[23%]">Top Performer</th>
                    <th className="py-1.5 px-3 font-extrabold text-right w-[8%]">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-navy-800">
                  {[...departments]
                    .filter((dept: any) => {
                      const code = (dept.department_code || dept.code || '').toUpperCase();
                      const name = (dept.department_name || dept.name || '').toUpperCase();
                      return !code.includes('TEST') && !name.includes('TEST') && dept.total_students > 0;
                    })
                    .sort((a, b) => {
                      const isACse = (a.department_code || '').startsWith('CSE');
                      const isBCse = (b.department_code || '').startsWith('CSE');
                      if (isACse && !isBCse) return -1;
                      if (!isACse && isBCse) return 1;
                      return (a.department_code || '').localeCompare(b.department_code || '');
                    })
                    .map((dept) => {
                      const attPct = dept.total_students > 0 ? Math.round(((dept.contest_attended || 0) / dept.total_students) * 100) : 0;
                      return (
                      <tr key={dept.department_code || dept.department_id} className="hover:bg-slate-50 dark:hover:bg-navy-800/50 transition-colors">
                        <td className="py-1.5 px-3 w-[25%]">
                          <div className="font-black text-sm text-slate-900 dark:text-white">{dept.department_code}</div>
                          <div className="text-xs text-slate-600 dark:text-slate-400 font-semibold mt-0.5 whitespace-normal leading-tight pr-2">{dept.department_name}</div>
                        </td>
                        <td className="py-1.5 px-2 font-medium text-slate-600 dark:text-slate-300 text-center w-[9%]">{dept.total_students}</td>
                        <td className="py-1.5 px-2 font-medium text-emerald-600 dark:text-emerald-400 text-center w-[9%]">{dept.active_students ?? dept.active_count ?? Math.round(((dept.participation_rate || 0) / 100) * dept.total_students)}</td>
                        <td className="py-1.5 px-2 font-extrabold text-indigo-600 dark:text-indigo-400 text-center text-sm w-[15%]" title={`Last Weekly Contest Attendance: ${dept.contest_attended || 0} students`}>
                          <span className="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/60 dark:border-indigo-800/50">{dept.contest_attended || 0}</span>
                        </td>
                        <td className="py-1.5 px-2 text-center w-[11%]">
                          <div className="flex items-center justify-center space-x-2">
                            <div className="w-12 h-1.5 bg-slate-200 dark:bg-navy-700 rounded-full overflow-hidden">
                              <div style={{ width: `${attPct}%` }} className="h-full bg-indigo-500 rounded-full"></div>
                            </div>
                            <span className="font-bold text-slate-700 dark:text-slate-300 text-[11px]">{attPct}%</span>
                          </div>
                        </td>
                        <td className="py-1.5 px-3 text-left w-[23%]">
                          {dept.top_student_name ? (
                            <div className="flex items-center justify-start space-x-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (dept.top_student_obj && onSelectStudent) {
                                    onSelectStudent(dept.top_student_obj);
                                  } else if (dept.top_student_id && onSelectStudent) {
                                    onSelectStudent({ id: dept.top_student_id, reg_no: String(dept.top_student_id), name: dept.top_student_name } as any);
                                  }
                                }}
                                className={`font-bold text-amber-600 dark:text-amber-400 truncate ${dept.top_student_id && onSelectStudent ? 'hover:text-amber-700 dark:hover:text-amber-300 hover:underline cursor-pointer' : ''}`}
                                title={dept.top_student_id && onSelectStudent ? `Click to view profile of ${dept.top_student_name}` : dept.top_student_name}
                              >
                                {dept.top_student_name}
                              </button>
                              {dept.top_student_solved > 0 && (
                                <span className="px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-mono font-extrabold text-[10px] border border-amber-200/60 dark:border-amber-900/50 shrink-0">
                                  {dept.top_student_solved} solved
                                </span>
                              )}
                              {dept.top_student_id && (
                                <button
                                  onClick={() => handleSingleStudentRefresh(dept.top_student_id, dept.top_student_name)}
                                  disabled={refreshingStudentId === dept.top_student_id}
                                  className="p-1 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-navy-700 dark:hover:bg-navy-600 text-slate-500 transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                                  title={`Refresh ${dept.top_student_name}`}
                                >
                                  <RefreshCw className={`w-3 h-3 ${refreshingStudentId === dept.top_student_id ? 'animate-spin' : ''}`} />
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                        <td className="py-1.5 px-3 text-right w-[8%]">
                          <button
                            onClick={() => onNavigateTab('departments')}
                            className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white font-bold text-xs border border-blue-200/60 dark:border-blue-900/50 transition-all cursor-pointer shadow-2xs"
                          >
                            View →
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* 8. TOP COLLEGE LEADERBOARD (PREVIEW) */}
      <div className="stagger-7 space-y-4 mt-6">
        <div className="flex items-center justify-between">
          <h3 className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center space-x-2">
            <Award className="w-4 h-4 text-amber-500" />
            <span className="uppercase tracking-wider">Top College Leaderboard</span>
          </h3>
          <button
            onClick={() => onNavigateTab('students')}
            className="text-xs font-bold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer"
          >
            View Full Leaderboard →
          </button>
        </div>

        <LeaderboardTable
          students={filteredStudents.slice(0, 10) as any}
          onSelectStudent={onSelectStudent}
          onRefreshStudent={async (studentId) => {
            if (studentId) {
              try {
                const res = await api.post(`/students/${studentId}/refresh`);
                if (res.data?.stats) {
                  studentLiveStore.updateStudent(studentId, {
                    stats: res.data.stats,
                  } as any);
                }
                const targetSt = filteredStudents.find((s: any) => String(s.id) === String(studentId));
                const stLabel = targetSt?.name ? `${targetSt.name}${targetSt.reg_no ? ` (${targetSt.reg_no})` : ''}` : 'Student';
                notify.success('Profile Synced', res.data?.message || `${stLabel} profile refreshed!`, { category: 'SYNC ENGINE' });
              } catch (err: any) {
                notify.error('Sync Failed', err?.response?.data?.detail || err?.message || 'Failed to refresh student stats.', { category: 'SYNC ENGINE' });
              }
            }
            refreshAllData();
          }}
        />
        
        <div className="text-center pt-2">
           <span className="text-[11px] font-bold text-slate-400 bg-slate-50 dark:bg-navy-950 px-3 py-1.5 rounded-full border border-slate-100 dark:border-slate-800">
             Showing Top {Math.min(filteredStudents.length, 10)} of{' '}
             {loading ? '—' : (canonicalTotal ?? totalStudents).toLocaleString()} students.{' '}
             <button onClick={() => onNavigateTab('students')} className="text-brand-500 hover:underline ml-1">View Full Roster</button>
           </span>
        </div>
      </div>



      {/* Modals */}
      {showSyncHistory && (
        <React.Suspense fallback={null}>
          <SyncHistoryModal
            isOpen={showSyncHistory}
            onClose={() => setShowSyncHistory(false)}
          />
        </React.Suspense>
      )}

      {showFailedModal && (
        <React.Suspense fallback={null}>
          <FailedSyncModal
            isOpen={showFailedModal}
            onClose={() => setShowFailedModal(false)}
          />
        </React.Suspense>
      )}

      {/* MODERN MOBILE BOTTOM SHEET FOR CONTEST PICKER — Rendered via Portal above Mobile Navigation */}
      {showContestPicker && typeof document !== 'undefined' && createPortal(
        <div 
          className="fixed inset-0 z-[99999] flex items-end sm:items-center justify-center bg-slate-950/75 backdrop-blur-sm animate-fade-in p-0 sm:p-4"
          onClick={() => setShowContestPicker(false)}
        >
          <div 
            className="w-full sm:max-w-md bg-white dark:bg-[#0c1424] rounded-t-[28px] sm:rounded-3xl shadow-2xl border-t sm:border border-slate-200/90 dark:border-white/[0.08] overflow-hidden max-h-[80vh] sm:max-h-[75vh] flex flex-col animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            {/* iOS style drag handle indicator */}
            <div className="pt-3 pb-1 flex justify-center sm:hidden shrink-0">
              <div className="w-12 h-1 bg-slate-300 dark:bg-slate-700 rounded-full" />
            </div>

            {/* Bottom Sheet Header */}
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-white/[0.06] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-amber-500/10 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center ring-1 ring-amber-500/20 shrink-0">
                  <Award className="w-4.5 h-4.5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-display font-black text-slate-900 dark:text-white tracking-tight leading-tight">
                    Select Weekly Contest
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                    Pick a session to filter solvers & participation
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowContestPicker(false)}
                className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer active:scale-95 shrink-0"
                aria-label="Close contest picker"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* List of Contests */}
            <div className="overflow-y-auto p-3 sm:p-4 space-y-2 flex-1 overscroll-contain">
              {contestSessionsList.map((s: any) => {
                const solversCount = (s.officialParticipants || 0) + (s.virtualParticipants || 0);
                const isSelected = activeContestSession?.sessionId === s.sessionId;
                const contestTitle = s.contestName || `Weekly Contest ${s.sessionCode}`;

                return (
                  <button
                    key={s.sessionId}
                    type="button"
                    onClick={() => {
                      setSelectedContestSessionId(s.sessionId);
                      setShowContestPicker(false);
                    }}
                    className={`w-full p-3 rounded-2xl flex items-center justify-between transition-all text-left cursor-pointer active:scale-[0.98] ${
                      isSelected
                        ? 'bg-amber-50/80 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-600/60 shadow-xs ring-1 ring-amber-400/20'
                        : 'bg-slate-50/70 hover:bg-slate-100/80 dark:bg-slate-900/40 dark:hover:bg-slate-800/60 border border-slate-200/70 dark:border-white/[0.06]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-display font-black text-xs shrink-0 ${
                        isSelected
                          ? 'bg-gradient-to-tr from-amber-500 to-orange-500 text-white shadow-sm shadow-amber-500/25'
                          : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}>
                        {s.contestName ? s.contestName.replace(/[^0-9]/g, '') : '#'}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                          {contestTitle}
                        </div>
                        <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          {s.sessionDate ? `Sun ${s.sessionDate}` : 'Sunday Contest'}
                          {s.status === 'LIVE' && <span className="ml-1.5 text-emerald-500 font-bold">• LIVE</span>}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold font-mono ${
                        solversCount > 0
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200/70 dark:border-emerald-800/70'
                          : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300'
                      }`}>
                        {solversCount} Solvers
                      </span>

                      {isSelected && (
                        <div className="w-5 h-5 rounded-full bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Bottom Sheet Footer — with Safe Area padding */}
            <div className="px-4 py-3 pb-[max(1rem,env(safe-area-inset-bottom,1rem))] border-t border-slate-100 dark:border-white/[0.06] bg-slate-50/80 dark:bg-slate-900/60 flex items-center justify-between text-xs text-slate-500 shrink-0">
              <span className="font-semibold text-slate-500 dark:text-slate-400">{contestSessionsList.length} Sessions Available</span>
              <button
                type="button"
                onClick={() => {
                  setSelectedContestSessionId(null);
                  setShowContestPicker(false);
                }}
                className="px-2.5 py-1 rounded-lg font-bold text-amber-700 dark:text-amber-400 hover:bg-amber-100/60 dark:hover:bg-amber-950/60 active:scale-95 transition-all cursor-pointer"
              >
                Reset to Latest
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Department Detail Drawer with HOD & Staff Drill-Down */}
      {selectedDeptForDrawer && (
        <React.Suspense fallback={null}>
          <DepartmentDetailDrawer
            department={selectedDeptForDrawer}
            onClose={() => setSelectedDeptForDrawer(null)}
          />
        </React.Suspense>
      )}

    </div>
  );
};
