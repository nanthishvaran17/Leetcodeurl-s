import React, { useState, useEffect, useMemo, useRef } from 'react';
import { downloadManager } from '../services/download/downloadManager';
import { formatContestRating, getValidContestRating } from '../utils/ratingUtils';
import { motion, AnimatePresence } from 'framer-motion';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { safeDeptLabel } from '../utils/safeRender';
import {
  AlertOctagon,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Search,
  Filter,
  Download,
  ExternalLink,
  Copy,
  Check,
  Layers,
  GraduationCap,
  Building2,
  Sliders,
  RotateCcw,
  Clock,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
  FileSpreadsheet,
  FileText,
  Bookmark,
  ChevronRight,
  Eye,
  Edit3,
  HelpCircle,
  Info,
  ArrowUpDown,
  Send,
  Trash2,
  ChevronDown,
  X,
  Loader2
} from 'lucide-react';
import api from '../services/api';
import { useNotification } from '../context/NotificationContext';
import { triggerDownload } from '../utils/mobileDownload';
import { DownloadState } from '../services/download/downloadTypes';
import { normalizeAcademicYear, formatDepartmentCode, formatRomanYear, formatRomanYearLabel } from '../utils/filterUtils';
import { ExportStatus } from '../components/ExportStatus';
import { useDepartments } from '../contexts/DepartmentContext';
import { useAuth } from '../context/AuthContext';
import { getUserCollege, isCollegeFilterAllowed, isStaffRole, isHodRole, isGlobalAccessRole } from '../services/auth/authTypes';
import { GlobalFilter } from '../components/GlobalFilter';
import { ModernSearchInput } from '../components/ui/ModernSearchInput';

interface StudentIssue {
  id: number;
  name: string;
  reg_no: string;
  department_code: string;
  department_name: string;
  department_short: string;
  year_level: string;
  username: string | null;
  leetcode_url: string | null;
  url_status: 'VERIFIED' | 'NEEDS_CHECK' | 'INVALID' | 'NO_USERNAME';
  issue_category: string;
  issue_label: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO' | 'HEALTHY';
  error_description: string;
  recommended_action: string;
  total_solved: number;
  contest_rating?: number | null;
  sync_status: string;
  last_sync: string;
  last_sync_raw?: string | null;
  is_active: boolean;
}

interface IssueSummaryCounts {
  total_students: number;
  not_started: number;
  sync_failed: number;
  never_synced: number;
  missing_username: number;
  duplicate_username?: number;
  invalid_username: number;
  invalid_url: number;
  stale_data: number;
  data_mismatch: number;
  healthy: number;
  critical_issues: number;
  warning_issues: number;
}

interface SavedView {
  id: string;
  name: string;
  dept: string;
  year: string;
  issue: string;
  search: string;
}

const DEFAULT_SAVED_VIEWS: SavedView[] = [
  { id: 'all_critical', name: 'All Critical Issues', dept: 'all', year: 'all', issue: 'CRITICAL', search: '' },
  { id: 'duplicate_user', name: 'Duplicate Username Conflicts', dept: 'all', year: 'all', issue: 'DUPLICATE_USERNAME', search: '' },
  { id: 'sync_failures', name: 'Sync Failures Only', dept: 'all', year: 'all', issue: 'SYNC_FAILED', search: '' },
  { id: 'missing_user', name: 'Missing Username Profiles', dept: 'all', year: 'all', issue: 'MISSING_USERNAME', search: '' },
  { id: 'never_synced', name: 'Never Synced Roster', dept: 'all', year: 'all', issue: 'NEVER_SYNCED', search: '' },
  { id: 'not_started_only', name: 'Not Started (0 Solved)', dept: 'all', year: 'all', issue: 'NOT_STARTED', search: '' },
  { id: 'stale_records', name: 'Stale Data (>7 Days)', dept: 'all', year: 'all', issue: 'STALE_DATA', search: '' }
];

export const StudentDataIssuesPage: React.FC = () => {
  const { notify, confirmAction } = useNotification();
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Primary Data State
  const [summary, setSummary] = useState<IssueSummaryCounts | null>(null);
  const [deptBreakdown, setDeptBreakdown] = useState<any[]>([]);
  const [yearBreakdown, setYearBreakdown] = useState<any[]>([]);
  const [students, setStudents] = useState<StudentIssue[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [searchFallbackScope, setSearchFallbackScope] = useState<'dept' | 'college' | 'global' | null>(null);

  // Filter States
  const { departments } = useDepartments();
  const { user } = useAuth();
  const userCollege = useMemo(() => getUserCollege(user), [user]);
  const isGlobalAccess = isCollegeFilterAllowed(user);
  const [selectedCollege, setSelectedCollege] = useState<string>(() => isGlobalAccess ? 'all' : userCollege);

  useEffect(() => {
    if (!isGlobalAccess && selectedCollege.toUpperCase() !== userCollege.toUpperCase()) {
      setSelectedCollege(userCollege);
    }
  }, [isGlobalAccess, userCollege, selectedCollege]);
  const isGlobalUser = isGlobalAccessRole(user);
  const isStaffUser = !isGlobalUser && isStaffRole(user);
  const isHodUser = !isGlobalUser && isHodRole(user);
  const isDeptScopedUser = isStaffUser || isHodUser;
  const userDeptCode = useMemo(() => {
    if (!isDeptScopedUser || !user) return 'all';
    const raw =
      (Array.isArray(user.authorized_department_codes) && user.authorized_department_codes[0]) ||
      (user as any)?.department_code ||
      (typeof user.department === 'object' ? (user.department as any)?.code || (user.department as any)?.name : user.department) ||
      departments?.[0]?.code ||
      '';
    const formatted = raw ? (formatDepartmentCode(raw) || String(raw).trim()) : '';
    return formatted && formatted.toUpperCase() !== 'ALL' ? formatted : 'all';
  }, [isDeptScopedUser, user, departments]);
  const isSingleDeptScoped = isDeptScopedUser && departments.length <= 1 && userDeptCode !== 'all';
  const [selectedDept, setSelectedDept] = useState<string>(() => (isDeptScopedUser && departments.length <= 1 && userDeptCode !== 'all') ? userDeptCode : 'all');

  useEffect(() => {
    if (isSingleDeptScoped && userDeptCode !== 'all' && selectedDept.toLowerCase() !== userDeptCode.toLowerCase()) {
      setSelectedDept(userDeptCode);
    }
  }, [isSingleDeptScoped, userDeptCode, selectedDept]);
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [selectedIssue, setSelectedIssue] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Selection & Bulk State
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [isBulking, setIsBulking] = useState<boolean>(false);
  const [bulkProgress, setBulkProgress] = useState<string | null>(null);

  // Saved Views State
  const [savedViews, setSavedViews] = useState<SavedView[]>(() => {
    try {
      const stored = localStorage.getItem('nec_saved_issue_views');
      return stored ? JSON.parse(stored) : DEFAULT_SAVED_VIEWS;
    } catch {
      return DEFAULT_SAVED_VIEWS;
    }
  });
  const [showSaveViewModal, setShowSaveViewModal] = useState<boolean>(false);
  const [newViewName, setNewViewName] = useState<string>('');

  // Profile Repair Modal State
  const [repairStudent, setRepairStudent] = useState<StudentIssue | null>(null);
  const [newUsernameInput, setNewUsernameInput] = useState<string>('');
  const [verifyingUser, setVerifyingUser] = useState<boolean>(false);
  const [verifyResult, setVerifyResult] = useState<any | null>(null);
  const [savingRepair, setSavingRepair] = useState<boolean>(false);

  // Live URL Verification Single Row Indicator
  const [verifyingRowId, setVerifyingRowId] = useState<number | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // Export State
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [downloadState, setDownloadState] = useState<any | null>(null);

  // Responsive Pagination State
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);

  // Auto-reset page and selection when filters change
  useEffect(() => {
    setCurrentPage(1);
    setSelectedStudentIds([]);
  }, [selectedCollege, selectedDept, selectedYear, selectedIssue, searchQuery]);

  // Memoized filter options for GlobalFilter
  const deptFilterOptions = useMemo(() => [
    ...(isSingleDeptScoped ? [] : [{ value: 'all', label: 'All Departments', pillText: 'ALL' }]),
    ...departments.map(d => ({
      value: d.code,
      label: d.name,
      pillText: d.code
    }))
  ], [departments, isSingleDeptScoped]);

  const yearFilterOptions = useMemo(() => [
    { value: 'all', label: 'All Academic Years', pillText: 'ALL' },
    { value: 'I', label: 'I Year', pillText: 'I' },
    { value: 'II', label: 'II Year', pillText: 'II' },
    { value: 'III', label: 'III Year', pillText: 'III' },
    { value: 'IV', label: 'IV Year', pillText: 'IV' },
  ], []);

  const issueFilterOptions = useMemo(() => [
    { value: 'all', label: `All Categories (${summary?.total_students ?? 0})`, pillText: 'ALL' },
    { value: 'CRITICAL', label: `Critical Issues (${summary?.critical_issues ?? 0})`, pillText: 'ERR', pillColorClass: 'bg-rose-500 text-white' },
    { value: 'SYNC_FAILED', label: `Sync Failed (${summary?.sync_failed ?? 0})`, pillText: 'FAIL', pillColorClass: 'bg-red-500 text-white' },
    { value: 'NOT_STARTED', label: `Not Started — 0 Solved (${summary?.not_started ?? 0})`, pillText: 'NEW', pillColorClass: 'bg-orange-500 text-white' },
    { value: 'NEVER_SYNCED', label: `Never Synced (${summary?.never_synced ?? 0})`, pillText: 'NONE', pillColorClass: 'bg-amber-500 text-white' },
    { value: 'MISSING_USERNAME', label: `Missing Username (${summary?.missing_username ?? 0})`, pillText: 'MISS', pillColorClass: 'bg-yellow-500 text-slate-950' },
    { value: 'DUPLICATE_USERNAME', label: `Duplicate Username (${summary?.duplicate_username ?? 0})`, pillText: 'DUP', pillColorClass: 'bg-rose-600 text-white' },
    { value: 'INVALID_USERNAME', label: `Profile Not Found (${summary?.invalid_username ?? 0})`, pillText: '404', pillColorClass: 'bg-pink-500 text-white' },
    { value: 'INVALID_URL', label: `Invalid URL (${summary?.invalid_url ?? 0})`, pillText: 'URL', pillColorClass: 'bg-fuchsia-500 text-white' },
    { value: 'STALE_DATA', label: `Stale Data >7 Days (${summary?.stale_data ?? 0})`, pillText: 'OLD', pillColorClass: 'bg-purple-500 text-white' },
    { value: 'DATA_MISMATCH', label: `Data Mismatch (${summary?.data_mismatch ?? 0})`, pillText: 'DIFF', pillColorClass: 'bg-indigo-500 text-white' },
    { value: 'HEALTHY', label: `Healthy Records (${summary?.healthy ?? 0})`, pillText: 'OK', pillColorClass: 'bg-emerald-500 text-white' },
  ], [summary]);

  const getPresetFilterLabel = (
    value: string,
    options: Array<{ value: string; label: string }>,
    fallback: string
  ) => {
    const normalizedValue = value.toLowerCase();
    if (normalizedValue === 'all') return fallback;
    return options.find(option => option.value.toLowerCase() === normalizedValue)?.label.split(' (')[0] || value;
  };

  // Keyboard Shortcuts (ESC to close modals/reset search, Ctrl+K / '/' to focus search)
  useEscapeKey(() => {
    if (repairStudent) {
      setRepairStudent(null);
    } else if (showSaveViewModal) {
      setShowSaveViewModal(false);
    } else if (searchQuery) {
      setSearchQuery('');
    }
  }, Boolean(repairStudent || showSaveViewModal || searchQuery));
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (repairStudent) setRepairStudent(null);
        else if (showSaveViewModal) setShowSaveViewModal(false);
        else if (searchQuery) setSearchQuery('');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [repairStudent, showSaveViewModal, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(students.length / pageSize));
  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return students.slice(start, start + pageSize);
  }, [students, currentPage, pageSize]);

  useEffect(() => {
    fetchSummaryData();
    fetchStudentsData();
  }, [selectedCollege, selectedDept, selectedYear, selectedIssue, searchQuery]);

  const fetchSummaryData = async () => {
    try {
      const res = await api.get('/data-issues/summary', {
        params: {
          college: selectedCollege,
          department: selectedDept,
          year_level: selectedYear,
        }
      });
      if (res.data) {
        setSummary(res.data.counts);
        setDeptBreakdown(res.data.dept_breakdown || []);
        setYearBreakdown(res.data.year_breakdown || []);
      }
    } catch (err) {
      console.error("Failed to fetch data issues summary:", err);
    }
  };

  const fetchStudentsData = async () => {
    setLoading(true);
    try {
      const trimmedSearch = searchQuery.trim();
      const res = await api.get('/data-issues/students', {
        params: {
          college: selectedCollege,
          department: selectedDept,
          year_level: selectedYear,
          issue_type: selectedIssue,
          search: trimmedSearch || undefined,
          limit: 500
        }
      });
      if (res.data && res.data.students) {
        const raw = res.data.students;
        const usedFallback = Boolean(res.data.fallback_used);
        setSearchFallbackScope(usedFallback ? (res.data.fallback_scope || 'global') : null);
        // Preserve backend cross-filter search fallback results instead of discarding them by college
        const filtered = (trimmedSearch && usedFallback)
          ? raw
          : raw.filter((s: any) => selectedCollege === 'all' || ((s.college || 'NEC') as string).toUpperCase() === selectedCollege.toUpperCase());
        setStudents(filtered);
      } else {
        setSearchFallbackScope(null);
      }
    } catch (err) {
      console.error("Failed to fetch students issues list:", err);
      setSearchFallbackScope(null);
    } finally {
      setLoading(false);
    }
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    notify.info('Refreshing Issues Ledger', 'Calculating real-time database issue telemetry...', { category: 'DATA ISSUES' });
    await fetchSummaryData();
    await fetchStudentsData();
    setRefreshing(false);
    notify.success('Ledger Refreshed', 'Real-time student data issues updated.', { category: 'DATA ISSUES' });
  };

  // Pull-to-refresh & live sync listener: reload summary metrics and student issues list
  useEffect(() => {
    const handlePull = () => {
      fetchSummaryData();
      fetchStudentsData();
    };
    window.addEventListener('pull_to_refresh', handlePull);
    window.addEventListener('refresh_students_data', handlePull);
    window.addEventListener('nec_realtime_sync', handlePull);
    return () => {
      window.removeEventListener('pull_to_refresh', handlePull);
      window.removeEventListener('refresh_students_data', handlePull);
      window.removeEventListener('nec_realtime_sync', handlePull);
    };
  }, [selectedCollege, selectedDept, selectedYear, selectedIssue, searchQuery]);

  // Copy canonical URL to clipboard
  const handleCopyUrl = (student: StudentIssue) => {
    if (!student.leetcode_url) return;
    navigator.clipboard.writeText(student.leetcode_url);
    setCopiedId(student.id);
    setTimeout(() => setCopiedId(null), 2000);
    notify.info('URL Copied', `Copied ${student.leetcode_url} to clipboard.`, { category: 'CLIPBOARD' });
  };

  // Live single-row URL verify
  const handleVerifySingleUrl = async (student: StudentIssue) => {
    if (!student.username) {
      notify.warning('Missing Username', 'Student has no LeetCode username configured. Please repair first.', { category: 'URL VALIDATOR' });
      return;
    }

    setVerifyingRowId(student.id);
    try {
      const res = await api.post('/data-issues/verify-url', { username: student.username });
      if (res.data.valid) {
        notify.success('Profile Verified', `LeetCode user @${student.username} is ACTIVE (${res.data.total_solved} solved).`, { category: 'URL VALIDATOR' });
      } else {
        notify.error('Verification Failed', res.data.message || `User @${student.username} not found on LeetCode.`, { category: 'URL VALIDATOR' });
      }
      await fetchStudentsData();
      await fetchSummaryData();
    } catch (err: any) {
      notify.error('Verification Error', err.response?.data?.detail || 'Failed to verify URL with LeetCode.', { category: 'URL VALIDATOR' });
    } finally {
      setVerifyingRowId(null);
    }
  };

  // Single-row Retry Sync
  const handleRetrySyncSingle = async (student: StudentIssue) => {
    notify.info('Syncing Student', `Initiating live stats refresh for ${student.name}...`, { category: 'SYNC ENGINE' });
    try {
      const res = await api.post('/data-issues/bulk-sync', { student_ids: [student.id] });
      if (res.data && res.data.synced > 0) {
        notify.success('Sync Successful', `Fresh stats fetched for ${student.name}.`, { category: 'SYNC ENGINE' });
      } else {
        notify.warning('Sync Incomplete', 'Could not retrieve fresh stats. Profile may be invalid.', { category: 'SYNC ENGINE' });
      }
      await fetchStudentsData();
      await fetchSummaryData();
    } catch (err: any) {
      notify.error('Sync Error', 'Failed to synchronize student data.', { category: 'SYNC ENGINE' });
    }
  };

  // Open Repair Profile Modal
  const handleOpenRepairModal = (student: StudentIssue) => {
    setRepairStudent(student);
    setNewUsernameInput(student.username || '');
    setVerifyResult(null);
  };

  // Live Test in Modal
  const handleTestUsernameInModal = async () => {
    const cleanUser = newUsernameInput.trim();
    if (!cleanUser) {
      notify.warning('Input Required', 'Please enter a LeetCode username.', { category: 'REPAIR ENGINE' });
      return;
    }

    setVerifyingUser(true);
    setVerifyResult(null);
    try {
      const res = await api.post('/data-issues/verify-url', { username: cleanUser });
      setVerifyResult(res.data);
      if (res.data.valid) {
        notify.success('Profile Exists', `Found @${res.data.username} with ${res.data.total_solved} solved problems.`, { category: 'REPAIR ENGINE' });
      } else {
        notify.error('Not Found', res.data.message || 'Username does not exist on LeetCode.', { category: 'REPAIR ENGINE' });
      }
    } catch (err: any) {
      notify.error('Check Failed', 'Could not connect to LeetCode.', { category: 'REPAIR ENGINE' });
    } finally {
      setVerifyingUser(false);
    }
  };

  // Save Repaired Profile
  const handleSaveRepairedProfile = async () => {
    if (!repairStudent || !verifyResult || !verifyResult.valid) {
      notify.warning('Verify First', 'Please verify the username successfully before saving.', { category: 'REPAIR ENGINE' });
      return;
    }

    setSavingRepair(true);
    try {
      await api.put(`/data-issues/repair-profile/${repairStudent.id}`, {
        new_username: verifyResult.username,
        admin_name: "Admin Officer"
      });
      notify.success('Profile Repaired', `Updated ${repairStudent.name} (${repairStudent.reg_no}) with @${verifyResult.username}.`, { category: 'REPAIR ENGINE' });

      window.dispatchEvent(new Event('refresh_dashboard_summary'));
      window.dispatchEvent(new CustomEvent('student_updated', { detail: { id: repairStudent.id, reg_no: repairStudent.reg_no, username: verifyResult.username } }));

      setRepairStudent(null);
      await fetchStudentsData();
      await fetchSummaryData();
    } catch (err: any) {
      notify.error('Repair Failed', err.response?.data?.detail || 'Failed to save student profile.', { category: 'REPAIR ENGINE' });
    } finally {
      setSavingRepair(false);
    }
  };

  // Bulk URL Verify
  const handleBulkVerifySelected = async () => {
    if (selectedStudentIds.length === 0) {
      notify.warning('Select Students', 'Please check at least one student for bulk verification.', { category: 'BULK OPERATIONS' });
      return;
    }

    const confirmed = await confirmAction({
      title: `Verify ${selectedStudentIds.length} LeetCode URLs?`,
      message: `Execute controlled sequential verification against LeetCode GraphQL API for ${selectedStudentIds.length} students?`,
      confirmLabel: 'Run Verification',
      category: 'BULK VALIDATOR',
      variant: 'info',
    });
    if (!confirmed) return;

    setIsBulking(true);
    setBulkProgress(`Checking ${selectedStudentIds.length} profiles...`);
    try {
      let verifiedCount = 0;
      let failedCount = 0;

      for (let i = 0; i < selectedStudentIds.length; i++) {
        const id = selectedStudentIds[i];
        const student = students.find(s => s.id === id);
        if (student && student.username) {
          try {
            const res = await api.post('/data-issues/verify-url', { username: student.username });
            if (res.data.valid) verifiedCount++;
            else failedCount++;
          } catch {
            failedCount++;
          }
        } else {
          failedCount++;
        }
        setBulkProgress(`Checked ${i + 1}/${selectedStudentIds.length} (${verifiedCount} Verified, ${failedCount} Issues)`);
      }

      notify.success('Bulk Check Complete', `Completed verification: ${verifiedCount} valid, ${failedCount} issues.`, { category: 'BULK VALIDATOR' });
      await fetchStudentsData();
      await fetchSummaryData();
    } catch (err) {
      notify.error('Bulk Verify Failed', 'An error occurred during bulk verification.', { category: 'BULK VALIDATOR' });
    } finally {
      setIsBulking(false);
      setBulkProgress(null);
      setSelectedStudentIds([]);
    }
  };

  // Bulk Sync Selected
  const handleBulkSyncSelected = async () => {
    if (selectedStudentIds.length === 0) {
      notify.warning('Select Students', 'Please select at least one student to sync.', { category: 'BULK OPERATIONS' });
      return;
    }

    setIsBulking(true);
    notify.info('Bulk Syncing', `Refreshing LeetCode performance for ${selectedStudentIds.length} selected students...`, { category: 'BULK SYNC' });
    try {
      const res = await api.post('/data-issues/bulk-sync', { student_ids: selectedStudentIds });
      notify.success('Bulk Sync Done', `Successfully synced ${res.data.synced} out of ${res.data.total} students.`, { category: 'BULK SYNC' });
      await fetchStudentsData();
      await fetchSummaryData();
    } catch (err) {
      notify.error('Bulk Sync Failed', 'Failed to synchronize batch records.', { category: 'BULK SYNC' });
    } finally {
      setIsBulking(false);
      setSelectedStudentIds([]);
    }
  };

  // Helper to generate dynamic, descriptive filename based on active filters
  const generateExportFilename = (ext: 'xlsx' | 'csv') => {
    const parts: string[] = [];

    // 1. College Prefix
    const cUpper = (selectedCollege || 'all').trim().toUpperCase();
    if (cUpper === 'NEC' || cUpper === 'NCT') {
      parts.push(cUpper);
    } else {
      parts.push('NANDHA');
    }

    parts.push('Data_Issues');

    // 2. Selected students mode
    if (selectedStudentIds.length > 0) {
      parts.push(`Selected_${selectedStudentIds.length}_Students`);
    }

    // 3. Department
    if (selectedDept && selectedDept.toLowerCase() !== 'all') {
      const foundDept = departments.find(d => d.code.toLowerCase() === selectedDept.toLowerCase());
      const rawDept = foundDept ? foundDept.code : selectedDept.toUpperCase();
      const cleanDept = rawDept.replace(/[/\\?%*:|"<> ]/g, '_');
      parts.push(cleanDept);
    }

    // 4. Academic Year
    if (selectedYear && selectedYear.toLowerCase() !== 'all') {
      let yrLabel = selectedYear;
      if (yrLabel === '1' || yrLabel.toLowerCase().includes('1st') || yrLabel.toLowerCase().includes('i year')) yrLabel = '1st_Year';
      else if (yrLabel === '2' || yrLabel.toLowerCase().includes('2nd') || yrLabel.toLowerCase().includes('ii year')) yrLabel = '2nd_Year';
      else if (yrLabel === '3' || yrLabel.toLowerCase().includes('3rd') || yrLabel.toLowerCase().includes('iii year')) yrLabel = '3rd_Year';
      else if (yrLabel === '4' || yrLabel.toLowerCase().includes('4th') || yrLabel.toLowerCase().includes('iv year')) yrLabel = '4th_Year';
      else yrLabel = yrLabel.replace(/[/\\?%*:|"<> ]/g, '_');
      parts.push(yrLabel);
    }

    // 5. Issue Category
    if (selectedIssue && selectedIssue.toLowerCase() !== 'all') {
      const issueLabel = selectedIssue.replace(/[/\\?%*:|"<> ]/g, '_').toUpperCase();
      parts.push(issueLabel);
    }

    // 6. Date
    const dateTag = new Date().toISOString().split('T')[0];
    parts.push(dateTag);

    return `${parts.join('_')}.${ext}`;
  };

  // Download Excel (Instant Direct Download <1s, supports selected student filter)
  const handleDownloadExcel = async () => {
    setIsExporting(true);
    notify.dismissCategory('EXPORT CENTER');
    const isSelectedMode = selectedStudentIds.length > 0;
    const countMsg = isSelectedMode ? `Preparing report for ${selectedStudentIds.length} selected students...` : 'Preparing instant report download...';
    notify.info('Downloading Excel', countMsg, { category: 'EXPORT CENTER' });
    try {
      const filename = generateExportFilename('xlsx');

      const res = await downloadManager.download({
        endpoint: '/data-issues/export-excel',
        filename,
        params: {
          college: selectedCollege,
          department: selectedDept,
          year_level: selectedYear,
          issue_type: selectedIssue,
          search: searchQuery || undefined,
          student_ids: isSelectedMode ? selectedStudentIds.join(',') : undefined,
          filename
        },
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });

      if (res.success) {
        const succMsg = isSelectedMode ? `Excel report for ${selectedStudentIds.length} selected students saved.` : `${filename} generated and saved.`;
        notify.success('Download Complete', succMsg, { category: 'EXPORT CENTER' });
      } else {
        notify.error('Export Error', res.error || 'Failed to download Excel report.', { category: 'EXPORT CENTER' });
      }
    } catch (err: any) {
      console.error(err);
      notify.error('Export Error', err.message || 'Failed to download Excel report.', { category: 'EXPORT CENTER' });
    } finally {
      setIsExporting(false);
    }
  };

  // Download CSV (Instant Direct Download <1s, supports selected student filter)
  const handleDownloadCsv = async () => {
    setIsExporting(true);
    notify.dismissCategory('EXPORT CENTER');
    const isSelectedMode = selectedStudentIds.length > 0;
    const countMsg = isSelectedMode ? `Preparing CSV report for ${selectedStudentIds.length} selected students...` : 'Preparing instant report download...';
    notify.info('Downloading CSV', countMsg, { category: 'EXPORT CENTER' });
    try {
      const filename = generateExportFilename('csv');

      const res = await downloadManager.download({
        endpoint: '/data-issues/export-csv',
        filename,
        params: {
          college: selectedCollege,
          department: selectedDept,
          year_level: selectedYear,
          issue_type: selectedIssue,
          search: searchQuery || undefined,
          student_ids: isSelectedMode ? selectedStudentIds.join(',') : undefined,
          filename
        },
        mimeType: 'text/csv'
      });

      if (res.success) {
        const succMsg = isSelectedMode ? `CSV report for ${selectedStudentIds.length} selected students saved.` : `${filename} generated and saved.`;
        notify.success('Download Complete', succMsg, { category: 'EXPORT CENTER' });
      } else {
        notify.error('Export Error', res.error || 'Failed to download CSV report.', { category: 'EXPORT CENTER' });
      }
    } catch (err: any) {
      console.error(err);
      notify.error('Export Error', err.message || 'Failed to download CSV report.', { category: 'EXPORT CENTER' });
    } finally {
      setIsExporting(false);
    }
  };

  // Apply a Saved View
  const handleApplySavedView = (view: SavedView) => {
    setSelectedDept(isSingleDeptScoped && userDeptCode !== 'all' ? userDeptCode : view.dept);
    setSelectedYear(view.year);
    setSelectedIssue(view.issue);
    setSearchQuery(view.search);
    notify.info('Applied View', `Applied preset: "${view.name}".`, { category: 'SAVED VIEWS' });
  };

  // Save current active filters as a preset
  const handleSaveCurrentFilter = () => {
    if (!newViewName.trim()) {
      notify.warning('View Name Required', 'Please enter a name for this custom view.', { category: 'SAVED VIEWS' });
      return;
    }
    const newView: SavedView = {
      id: `custom_${Date.now()}`,
      name: newViewName.trim(),
      dept: selectedDept,
      year: selectedYear,
      issue: selectedIssue,
      search: searchQuery
    };
    const updated = [newView, ...savedViews];
    setSavedViews(updated);
    localStorage.setItem('nec_saved_issue_views', JSON.stringify(updated));
    setShowSaveViewModal(false);
    setNewViewName('');
    notify.success('View Saved', `Custom view "${newView.name}" saved for future administrative use.`, { category: 'SAVED VIEWS' });
  };

  // Delete saved view
  const handleDeleteSavedView = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = savedViews.filter(v => v.id !== id);
    setSavedViews(updated);
    localStorage.setItem('nec_saved_issue_views', JSON.stringify(updated));
    notify.info('View Removed', 'Saved view preset removed.', { category: 'SAVED VIEWS' });
  };

  const isAllSelected = students.length > 0 && selectedStudentIds.length === students.length;

  // Select all checkbox handler
  const handleToggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedStudentIds([]);
    } else {
      setSelectedStudentIds(students.map(s => s.id));
    }
  };

  const handleToggleSelectRow = (id: number) => {
    if (selectedStudentIds.includes(id)) {
      setSelectedStudentIds(selectedStudentIds.filter(x => x !== id));
    } else {
      setSelectedStudentIds([...selectedStudentIds, id]);
    }
  };

  return (
    <div className="w-full max-w-full min-w-0 overflow-x-hidden space-y-6 pb-32 sm:pb-20 animate-fade-in text-slate-900 dark:text-slate-100 font-sans">

      {/* 1. TOP HERO BANNER */}
      <div className="relative overflow-hidden rounded-3xl bg-[#111622] text-white p-4 sm:p-6 md:p-8 shadow-sm border border-white/[0.08] w-full max-w-full min-w-0">

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2.5 max-w-2xl min-w-0">
            <h1 className="text-[20px] sm:text-3xl md:text-4xl font-black tracking-tight leading-tight text-white">
              Data Issues &amp; <span className="text-slate-300 font-bold">Recovery</span>
            </h1>

            <p className="text-xs md:text-sm text-slate-300 font-bold tracking-wide">
              Identify exact problems, verify canonical LeetCode URLs, filter by Department & Academic Year, repair usernames live, and download administrative reports.
            </p>
          </div>

          {/* Right Hero Action Buttons - Side-by-side on same line */}
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:gap-2.5 w-full sm:w-auto shrink-0">
            <button
              onClick={handleManualRefresh}
              disabled={refreshing}
              className="flex items-center justify-center space-x-1.5 px-3 sm:px-4 py-2.5 bg-slate-800/90 hover:bg-slate-700 text-white rounded-xl sm:rounded-2xl text-xs font-bold border border-slate-700/80 shadow-md transition-all cursor-pointer w-full sm:w-auto active:scale-95 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="truncate">{refreshing ? 'Refreshing...' : 'Refresh Ledger'}</span>
            </button>

            <button
              onClick={handleDownloadExcel}
              disabled={isExporting || students.length === 0}
              className="flex items-center justify-center space-x-1.5 px-3 sm:px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white rounded-xl sm:rounded-2xl text-xs font-black shadow-lg shadow-emerald-600/30 transition-all cursor-pointer transform hover:scale-[1.02] active:scale-95 w-full sm:w-auto shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span className="truncate">{isExporting ? 'Exporting...' : `Download Excel (${students.length})`}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. MULTI-DIMENSIONAL SMART FILTERING WORKSPACE — MOBILE-FIRST APP LAYOUT */}
      <div className="p-3.5 sm:p-5 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3 w-full max-w-full min-w-0">
        {/* Header with Title & Reset Button */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800/80 pb-2.5">
          <div className="flex items-center space-x-1.5 min-w-0">
            <Filter className="w-4 h-4 text-indigo-600 dark:text-brand-400 shrink-0" />
            <h3 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white uppercase tracking-wider truncate">
              Filter &amp; Search Ledger
            </h3>
          </div>

          <button
            onClick={() => {
              setSelectedCollege(isGlobalAccess ? 'all' : userCollege);
              setSelectedDept(isSingleDeptScoped && userDeptCode !== 'all' ? userDeptCode : 'all');
              setSelectedYear('all');
              setSelectedIssue('all');
              setSearchQuery('');
            }}
            className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-navy-900 dark:hover:bg-navy-800 text-slate-800 dark:text-slate-200 text-xs font-black border border-slate-200 dark:border-slate-800 transition-all cursor-pointer flex items-center space-x-1 shadow-2xs shrink-0 active:scale-95"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        </div>

        {/* College, Department, and Academic Year Pill Selectors (1-Tap Fast Filter) */}
        <div className="flex flex-col gap-2 pt-0.5 pb-1 w-full min-w-0">
          {/* COLLEGE PILLS */}
          {/* College Selector — Admin & Management only */}
          {isGlobalAccess && (
            <div className="flex flex-wrap items-center gap-1.5 py-0.5 text-xs select-none">
              <span className="text-[10px] font-black uppercase text-slate-400 shrink-0 mr-0.5">College:</span>
              {[
                { id: 'all', label: 'All Colleges', shortLabel: 'All' },
                { id: 'NEC', label: 'NEC (Nandha Engineering)', shortLabel: 'NEC' },
                { id: 'NCT', label: 'NCT (Nandha Tech)', shortLabel: 'NCT' }
              ].map(c => {
                const isSelected = selectedCollege.toLowerCase() === c.id.toLowerCase();
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedCollege(c.id)}
                    aria-label={`Filter by ${c.label}`}
                    title={c.label}
                    className={`shrink-0 px-3 py-1 rounded-full font-extrabold text-[11px] uppercase tracking-wide whitespace-nowrap transition-all cursor-pointer active:scale-95 ${isSelected
                      ? c.id === 'NCT'
                        ? 'bg-teal-600 text-white shadow-xs'
                        : c.id === 'NEC'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'bg-brand-600 text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-300 border border-slate-200/60 dark:border-navy-700 hover:bg-slate-200 dark:hover:bg-navy-700'
                      }`}
                  >
                    <span className="sm:hidden">{c.shortLabel}</span>
                    <span className="hidden sm:inline">{c.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* DEPT PILLS */}
          <div className="flex flex-wrap items-center gap-1.5 py-0.5 text-xs select-none">
            <span className="text-[10px] font-black uppercase text-slate-400 shrink-0 mr-0.5">Dept:</span>
            {[
              ...(isSingleDeptScoped ? [] : [{ id: 'all', label: 'All Depts' }]),
              ...departments.map(d => ({ id: d.code, label: d.code || d.name }))
            ].map(d => {
              const isSelected = selectedDept.toLowerCase() === d.id.toLowerCase() || (d.id === 'all' && (selectedDept.toLowerCase() === 'all'));
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    if (!isSingleDeptScoped) setSelectedDept(d.id);
                  }}
                  className={`shrink-0 px-3 py-1 rounded-full font-extrabold text-[11px] uppercase tracking-wide whitespace-nowrap transition-all cursor-pointer active:scale-95 ${isSelected
                    ? 'bg-brand-600 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-300 border border-slate-200/60 dark:border-navy-700 hover:bg-slate-200 dark:hover:bg-navy-700'
                    }`}
                >
                  {d.label}
                </button>
              );
            })}
          </div>

          {/* YEAR PILLS */}
          <div className="flex flex-wrap items-center gap-1.5 py-0.5 text-xs select-none">
            <span className="text-[10px] font-black uppercase text-slate-400 shrink-0 mr-0.5">Year:</span>
            {[
              { value: 'all', label: 'All Years', shortLabel: 'All' },
              { value: 'I', label: 'I Year', shortLabel: 'I' },
              { value: 'II', label: 'II Year', shortLabel: 'II' },
              { value: 'III', label: 'III Year', shortLabel: 'III' },
              { value: 'IV', label: 'IV Year', shortLabel: 'IV' }
            ].map(y => {
              const isSelected = normalizeAcademicYear(selectedYear) === normalizeAcademicYear(y.value);
              return (
                <button
                  key={y.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedYear(y.value)}
                  className={`shrink-0 px-3 py-1 rounded-full font-extrabold text-[11px] uppercase tracking-wide whitespace-nowrap transition-all cursor-pointer active:scale-95 ${isSelected
                    ? 'bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-500/40'
                    : 'bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-300 border border-slate-200/60 dark:border-navy-700 hover:bg-slate-200 dark:hover:bg-navy-700'
                    }`}
                >
                  <span className="sm:hidden">{y.shortLabel}</span>
                  <span className="hidden sm:inline">{y.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Search & Issue Category Row (2-Column Desktop, 1-Column Mobile) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 sm:gap-3 items-end pt-1 border-t border-slate-100 dark:border-navy-800/80 min-w-0">
          {/* Search Input */}
          <div className="space-y-1 min-w-0">
            <label className="text-[11px] font-black text-slate-700 dark:text-slate-300 uppercase tracking-wide flex items-center space-x-1 truncate">
              <Search className="w-3 h-3 text-indigo-600 dark:text-brand-400 shrink-0" />
              <span className="truncate">Search Student</span>
            </label>
            <ModernSearchInput
              ref={searchInputRef}
              value={searchQuery}
              onChange={(val) => setSearchQuery(val)}
              placeholder="Search name, reg no, or handle..."
              enableAutocomplete={false}
            />
          </div>

          {/* Issue Category Selector */}
          <div className="space-y-1 min-w-0">
            <label className="text-[11px] font-black text-slate-700 dark:text-slate-300 uppercase tracking-wide flex items-center space-x-1 truncate">
              <Sliders className="w-3 h-3 text-amber-500 shrink-0" />
              <span className="truncate">Issue Category</span>
            </label>
            <GlobalFilter
              label=""
              value={selectedIssue}
              onChange={setSelectedIssue}
              options={issueFilterOptions}
              icon={<Sliders size={15} />}
              showSearch={true}
              searchPlaceholder="Search issue category..."
              dropdownWidth="w-full max-w-[calc(100vw-2rem)] sm:min-w-[340px]"
            />
          </div>
        </div>
      </div>

      {/* 3. ADMINISTRATIVE QUICK VIEWS & SAVED PRESETS BAR — Sleek App-Style Pill Strip */}
      <div className="p-3 sm:p-4 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2 w-full max-w-full min-w-0 overflow-hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center space-x-1.5 min-w-0">
            <Bookmark className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <h3 className="text-xs font-black text-slate-700 dark:text-slate-300 uppercase tracking-wider truncate">
              Quick Views &amp; Presets
            </h3>
          </div>
          <button
            onClick={() => setShowSaveViewModal(true)}
            className="px-2.5 py-1 sm:px-3 sm:py-1.5 bg-brand-500/10 hover:bg-brand-500/20 text-brand-600 dark:text-brand-300 border border-brand-500/30 rounded-xl text-xs font-black transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1 shadow-2xs active:scale-95"
          >
            <span>+ Save View</span>
          </button>
        </div>

        {/* Mobile Horizontal Scrolling Strip / Desktop Grid */}
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1 sm:pb-0 sm:grid sm:grid-cols-3 lg:grid-cols-6 scrollbar-none [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden w-full">
          {savedViews.map((view) => (
            <button
              key={view.id}
              onClick={() => handleApplySavedView(view)}
              className={`px-3 py-2 rounded-xl text-xs font-extrabold transition-all border cursor-pointer whitespace-nowrap shrink-0 sm:whitespace-normal sm:h-full flex items-center justify-center text-center active:scale-95 shadow-2xs ${selectedDept === view.dept && selectedYear === view.year && selectedIssue === view.issue && searchQuery === view.search
                ? 'bg-amber-500 text-white border-amber-600 shadow-sm font-black'
                : 'bg-slate-50 hover:bg-slate-100 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                }`}
            >
              <span>{view.name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* 4. DEPARTMENT & ACADEMIC YEAR BREAKDOWN MATRICES */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 w-full min-w-0">
        {/* Department Breakdown */}
        <div className="p-3.5 sm:p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3 min-w-0 overflow-hidden">
          <div className="flex items-center justify-between flex-wrap gap-1.5">
            <h4 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center space-x-1.5 min-w-0">
              <Building2 className="w-4 h-4 text-indigo-600 dark:text-amber-400 shrink-0" />
              <span className="truncate">Department Issue Breakdown</span>
            </h4>
            <span className="text-[10px] sm:text-[11px] text-slate-400 font-bold shrink-0">Click row to filter</span>
          </div>

          <div className="rounded-2xl border border-slate-100 dark:border-slate-800 overflow-x-auto sm:overflow-x-visible">
            <table className="w-full text-center text-xs table-fixed">
              <thead>
                <tr className="bg-navy-950 text-white uppercase font-black text-[8px] sm:text-[10px]">
                  <th className="py-2 px-1 sm:px-3 text-center w-[23%] sm:w-[26%]">Dept</th>
                  <th className="py-2 px-0.5 sm:px-2 text-center w-[13%] sm:w-[12%]">Total</th>
                  <th className="py-2 px-0.5 sm:px-2 text-center text-rose-400 w-[16%] sm:w-[15%]">
                    <span className="sm:hidden">Fail</span>
                    <span className="hidden sm:inline">Sync Fail</span>
                  </th>
                  <th className="py-2 px-0.5 sm:px-2 text-center text-purple-400 w-[16%] sm:w-[15%]">No User</th>
                  <th className="py-2 px-0.5 sm:px-2 text-center text-sky-400 w-[16%]">
                    <span className="sm:hidden">Pending</span>
                    <span className="hidden sm:inline">Not Started</span>
                  </th>
                  <th className="py-2 px-0.5 sm:px-2 text-center text-emerald-400 w-[16%]">Healthy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800 font-bold text-slate-800 dark:text-slate-200 text-[10px] sm:text-xs">
                {deptBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 px-3 text-center text-[11px] font-medium text-slate-400 dark:text-slate-500">
                      No students in active filter scope ({selectedCollege.toUpperCase()} | {selectedDept.toUpperCase()} | {selectedYear === 'all' ? 'All Years' : selectedYear}).
                    </td>
                  </tr>
                ) : (
                  deptBreakdown.map((row, idx) => {
                    const rowDeptLabel = safeDeptLabel(row.department, '—');
                    return (
                    <tr
                      key={idx}
                      onClick={() => { if (!isSingleDeptScoped) setSelectedDept(rowDeptLabel); }}
                      className="hover:bg-slate-50 dark:hover:bg-navy-800/60 transition-colors cursor-pointer"
                    >
                      <td className="py-2 px-1 sm:px-3 text-center font-extrabold text-slate-900 dark:text-white truncate text-[10px] sm:text-xs" title={rowDeptLabel}>{rowDeptLabel}</td>
                      <td className="py-2 px-0.5 sm:px-2 text-center font-mono text-[10.5px] sm:text-xs">{row.total}</td>
                      <td className="py-2 px-0.5 sm:px-2 text-center font-mono text-rose-600 dark:text-rose-400 text-[10.5px] sm:text-xs">{row.sync_failed}</td>
                      <td className="py-2 px-0.5 sm:px-2 text-center font-mono text-purple-600 dark:text-purple-400 text-[10.5px] sm:text-xs">{row.missing_username}</td>
                      <td className="py-2 px-0.5 sm:px-2 text-center font-mono text-sky-600 dark:text-sky-400 text-[10.5px] sm:text-xs">{row.not_started}</td>
                      <td className="py-2 px-0.5 sm:px-2 text-center font-mono text-emerald-600 dark:text-emerald-400 text-[10.5px] sm:text-xs">{row.healthy}</td>
                    </tr>
                  );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Academic Year Breakdown */}
        <div className="p-3.5 sm:p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3 min-w-0 overflow-hidden">
          <div className="flex items-center justify-between flex-wrap gap-1.5">
            <h4 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center space-x-1.5 min-w-0">
              <GraduationCap className="w-4 h-4 text-indigo-600 dark:text-amber-400 shrink-0" />
              <span className="truncate">Academic Year Issue Breakdown</span>
            </h4>
            <span className="text-[10px] sm:text-[11px] text-slate-400 font-bold shrink-0">Click row to filter</span>
          </div>

          <div className="rounded-2xl border border-slate-100 dark:border-slate-800 overflow-x-auto sm:overflow-x-visible">
            <table className="w-full text-center text-xs table-fixed">
              <thead>
                <tr className="bg-navy-950 text-white uppercase font-black text-[8px] sm:text-[10px]">
                  <th className="py-2 px-1 sm:px-3 text-center w-[23%] sm:w-[26%]">Year</th>
                  <th className="py-2 px-0.5 sm:px-2 text-center w-[13%] sm:w-[12%]">Total</th>
                  <th className="py-2 px-0.5 sm:px-2 text-center text-rose-400 w-[16%] sm:w-[15%]">
                    <span className="sm:hidden">Fail</span>
                    <span className="hidden sm:inline">Sync Fail</span>
                  </th>
                  <th className="py-2 px-0.5 sm:px-2 text-center text-purple-400 w-[16%] sm:w-[15%]">No User</th>
                  <th className="py-2 px-0.5 sm:px-2 text-center text-sky-400 w-[16%]">
                    <span className="sm:hidden">Pending</span>
                    <span className="hidden sm:inline">Not Started</span>
                  </th>
                  <th className="py-2 px-0.5 sm:px-2 text-center text-emerald-400 w-[16%]">Healthy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800 font-bold text-slate-800 dark:text-slate-200 text-[10px] sm:text-xs">
                {yearBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 px-3 text-center text-[11px] font-medium text-slate-400 dark:text-slate-500">
                      No students in active filter scope ({selectedCollege.toUpperCase()} | {selectedDept.toUpperCase()} | {selectedYear === 'all' ? 'All Years' : selectedYear}).
                    </td>
                  </tr>
                ) : (
                  yearBreakdown.map((row, idx) => {
                    const isRowActive = normalizeAcademicYear(selectedYear) === normalizeAcademicYear(row.year);
                    return (
                    <tr
                      key={idx}
                      onClick={() => {
                        const roman = formatRomanYear(row.year);
                        setSelectedYear(roman && roman !== '—' ? roman : 'all');
                      }}
                      className={`hover:bg-slate-50 dark:hover:bg-navy-800/60 transition-colors cursor-pointer ${isRowActive ? 'bg-emerald-50/70 dark:bg-emerald-950/30' : ''}`}
                    >
                      <td className="py-2 px-1 sm:px-3 text-center font-extrabold text-slate-900 dark:text-white truncate text-[10px] sm:text-xs" title={formatRomanYearLabel(row.year)}>{formatRomanYearLabel(row.year)}</td>
                      <td className="py-2 px-0.5 sm:px-2 text-center font-mono text-[10.5px] sm:text-xs">{row.total}</td>
                      <td className="py-2 px-0.5 sm:px-2 text-center font-mono text-rose-600 dark:text-rose-400 text-[10.5px] sm:text-xs">{row.sync_failed}</td>
                      <td className="py-2 px-0.5 sm:px-2 text-center font-mono text-purple-600 dark:text-purple-400 text-[10.5px] sm:text-xs">{row.missing_username}</td>
                      <td className="py-2 px-0.5 sm:px-2 text-center font-mono text-sky-600 dark:text-sky-400 text-[10.5px] sm:text-xs">{row.not_started}</td>
                      <td className="py-2 px-0.5 sm:px-2 text-center font-mono text-emerald-600 dark:text-emerald-400 text-[10.5px] sm:text-xs">{row.healthy}</td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 5. BULK ACTIONS TOOLBAR & SELECTION BANNER */}
      {selectedStudentIds.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="p-3 sm:p-4 rounded-2xl bg-gradient-to-r from-indigo-950 via-slate-900 to-navy-950 text-white border border-indigo-500/40 shadow-xl space-y-2.5 sm:space-y-0 sm:flex sm:items-center sm:justify-between sm:gap-4 text-xs font-bold"
        >
          {/* Header row: Selection count & mobile Deselect button */}
          <div className="flex items-center justify-between sm:justify-start gap-2.5 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-xl bg-indigo-500/25 border border-indigo-400/40 text-indigo-200 font-mono font-black text-xs whitespace-nowrap shadow-inner shrink-0">
                <span className="flex items-center justify-center min-w-[18px] h-4.5 px-1 rounded-md bg-indigo-500 text-white text-[11px] font-black">
                  {selectedStudentIds.length}
                </span>
                <span>Selected</span>
              </div>
              <span className="text-slate-300 font-medium text-[11px] truncate hidden sm:inline">
                {bulkProgress || "Choose an administrative bulk action for selected students:"}
              </span>
            </div>

            {/* Mobile Deselect Button */}
            <button
              onClick={() => setSelectedStudentIds([])}
              className="sm:hidden px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-slate-300 hover:text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-all active:scale-95"
            >
              <X className="w-3 h-3" />
              <span>Deselect</span>
            </button>
          </div>

          {/* Action buttons: Symmetrical 2x2 grid on mobile, flex row on desktop */}
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:space-x-2">
            <button
              onClick={handleDownloadExcel}
              disabled={isExporting}
              className="w-full sm:w-auto px-3 py-1.5 sm:py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-[11px] sm:text-xs font-bold shadow cursor-pointer transition-all flex items-center justify-center space-x-1.5 active:scale-95"
              title="Download Excel report containing only selected students"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Excel ({selectedStudentIds.length})</span>
            </button>

            <button
              onClick={handleDownloadCsv}
              disabled={isExporting}
              className="w-full sm:w-auto px-3 py-1.5 sm:py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-[11px] sm:text-xs font-bold shadow cursor-pointer transition-all flex items-center justify-center space-x-1.5 active:scale-95"
              title="Download CSV report containing only selected students"
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>CSV ({selectedStudentIds.length})</span>
            </button>

            <button
              onClick={handleBulkVerifySelected}
              disabled={isBulking}
              className="w-full sm:w-auto px-3 py-1.5 sm:py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-[11px] sm:text-xs font-bold shadow cursor-pointer transition-all flex items-center justify-center space-x-1.5 active:scale-95"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Verify URLs</span>
            </button>

            <button
              onClick={handleBulkSyncSelected}
              disabled={isBulking}
              className="w-full sm:w-auto px-3 py-1.5 sm:py-2 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-[11px] sm:text-xs font-bold shadow cursor-pointer transition-all flex items-center justify-center space-x-1.5 active:scale-95"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>Retry Sync</span>
            </button>

            {/* Desktop Deselect All */}
            <button
              onClick={() => setSelectedStudentIds([])}
              className="hidden sm:inline-flex px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl cursor-pointer"
            >
              Deselect All
            </button>
          </div>
        </motion.div>
      )}

      {/* 6. STUDENT ISSUE TABLE (ENTERPRISE GRADE) */}
      <div className="rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-navy-950 shadow-sm overflow-hidden space-y-0">

        {/* Table Header & Download Controls */}
        <div className="px-3.5 py-3 sm:px-6 sm:py-4 bg-slate-50 dark:bg-navy-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between flex-wrap gap-2.5 sm:gap-4">
          <div className="flex items-center space-x-2 sm:space-x-3">
            <span className="text-[11px] sm:text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center space-x-1.5 sm:space-x-2 min-w-0">
              <span className="break-words whitespace-normal text-left min-w-0">Matched Students Requiring Attention ({students.length})</span>
            </span>
          </div>

          <div className="flex items-center flex-wrap gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={handleToggleSelectAll}
              disabled={students.length === 0 || loading}
              className={`!min-h-0 px-2.5 sm:px-3.5 py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 border active:scale-95 disabled:opacity-50 ${
                isAllSelected
                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 shadow-sm'
                  : 'bg-white hover:bg-slate-100 dark:bg-navy-900 dark:hover:bg-navy-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700'
              }`}
              title={isAllSelected ? 'Deselect all students' : `Select all ${students.length} matched students`}
            >
              <span className={`w-3.5 h-3.5 rounded-[4px] border flex items-center justify-center shrink-0 transition-colors ${
                isAllSelected
                  ? 'bg-white border-white text-indigo-600'
                  : 'border-slate-400 dark:border-slate-500 bg-transparent'
              }`}>
                {isAllSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
              </span>
              <span>
                {isAllSelected
                  ? `Deselect All (${selectedStudentIds.length})`
                  : selectedStudentIds.length > 0
                    ? `Select All (${selectedStudentIds.length}/${students.length})`
                    : `Select All (${students.length})`}
              </span>
            </button>

            <button
              onClick={handleDownloadExcel}
              disabled={isExporting || students.length === 0}
              className="px-2.5 sm:px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold shadow-sm transition-all cursor-pointer flex items-center space-x-1 sm:space-x-1.5"
            >
              <FileSpreadsheet className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              <span>Export Excel</span>
            </button>

            <button
              onClick={handleDownloadCsv}
              disabled={isExporting || students.length === 0}
              className="px-2.5 sm:px-3.5 py-1.5 bg-slate-200 hover:bg-slate-300 dark:bg-navy-800 dark:hover:bg-navy-700 text-slate-800 dark:text-slate-200 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer flex items-center space-x-1 sm:space-x-1.5"
            >
              <FileText className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-500" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Cross-filter Search Fallback Notice */}
        {!loading && searchFallbackScope && students.length > 0 && searchQuery.trim() && (
          <div className="mx-3 mt-3 px-3.5 py-2.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-500/30 flex items-center justify-between flex-wrap gap-2 text-xs">
            <div className="flex items-center gap-2 text-indigo-800 dark:text-indigo-200 font-semibold min-w-0">
              <Search className="w-3.5 h-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <span className="leading-snug">
                No match in active filter ({selectedCollege.toUpperCase()} | {selectedDept.toUpperCase()} | {selectedYear === 'all' ? 'All Years' : selectedYear}) — showing {students.length} roster match{students.length > 1 ? 'es' : ''} across {searchFallbackScope === 'dept' ? 'all years & categories in this dept' : searchFallbackScope === 'college' ? 'all depts & years in this college' : 'the full roster'}.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedCollege(isGlobalAccess ? 'all' : userCollege);
                setSelectedDept(isSingleDeptScoped && userDeptCode !== 'all' ? userDeptCode : 'all');
                setSelectedYear('all');
                setSelectedIssue('all');
              }}
              className="px-2.5 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] shrink-0 cursor-pointer transition-colors"
            >
              Reset Filters
            </button>
          </div>
        )}

        {/* Mobile Cards View (block md:hidden) */}
        <div className="block md:hidden p-2.5 sm:p-4 space-y-3">
          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500 font-bold space-y-2">
              <RefreshCw className="w-5 h-5 animate-spin text-amber-500 mx-auto" />
              <p>Analyzing student records...</p>
            </div>
          ) : students.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 font-medium space-y-2.5">
              <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto" />
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                {searchQuery.trim()
                  ? `No student matched "${searchQuery.trim()}".`
                  : (summary?.total_students ?? 0) === 0
                    ? 'No students in active filter scope.'
                    : 'No issues found.'}
              </p>
              <p>
                {searchQuery.trim()
                  ? 'Try checking the spelling, register number, or resetting filters.'
                  : (summary?.total_students ?? 0) === 0
                    ? `Current selection (${selectedCollege.toUpperCase()} | ${selectedDept.toUpperCase()} | ${selectedYear === 'all' ? 'All Years' : selectedYear}) contains 0 student records.`
                    : 'All records within this selection meet verification standards.'}
              </p>
              {(selectedCollege !== (isGlobalAccess ? 'all' : userCollege) || selectedDept !== (isSingleDeptScoped ? userDeptCode : 'all') || selectedYear !== 'all' || selectedIssue !== 'all' || searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCollege(isGlobalAccess ? 'all' : userCollege);
                    setSelectedDept(isSingleDeptScoped && userDeptCode !== 'all' ? userDeptCode : 'all');
                    setSelectedYear('all');
                    setSelectedIssue('all');
                    setSearchQuery('');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Filters</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {paginatedStudents.map((student) => {
                const isSelected = selectedStudentIds.includes(student.id);
                const isVerifyingThis = verifyingRowId === student.id;
                const isCritical = student.severity === 'CRITICAL';
                const isWarning = student.severity === 'WARNING';
                const isInfo = student.severity === 'INFO';
                const hasIssue = isCritical || isWarning || isInfo;

                return (
                  <div
                    key={student.id}
                    className={`rounded-2xl border transition-all duration-150 p-3.5 sm:p-4 space-y-3 ${isSelected
                      ? 'bg-brand-50/40 dark:bg-brand-950/20 border-brand-500 ring-1 ring-brand-500/30 shadow-sm'
                      : isCritical
                        ? 'bg-white dark:bg-[#131926] border-rose-200 dark:border-rose-500/30 shadow-subtle'
                        : isWarning
                          ? 'bg-white dark:bg-[#131926] border-amber-200 dark:border-amber-500/30 shadow-subtle'
                          : 'bg-white dark:bg-[#131926] border-slate-200/90 dark:border-white/[0.08] shadow-subtle'
                      }`}
                  >
                    {/* Row 1: Checkbox + Avatar + Identity + Single Status Pill */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleSelectRow(student.id)}
                          aria-label={`Select ${student.name}`}
                          className="mt-1 rounded border-slate-300 text-brand-600 focus:ring-brand-500 cursor-pointer w-4 h-4 shrink-0"
                        />

                        <div className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                          isCritical
                            ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/20'
                            : isWarning
                              ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/20'
                              : isInfo
                                ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/20'
                                : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
                        }`}>
                          {(student.name || 'S').charAt(0).toUpperCase()}
                        </div>

                        <div className="min-w-0 flex-1">
                          <h4 className="font-bold text-slate-900 dark:text-white text-[13.5px] leading-snug truncate">
                            {student.name}
                          </h4>
                          <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                            <span className="font-semibold text-slate-700 dark:text-slate-300">{student.reg_no}</span>
                            <span>{student.department_short}</span>
                            <span>{formatRomanYear(student.year_level, student.reg_no)}</span>
                          </div>
                        </div>
                      </div>

                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 inline-flex items-center gap-1 border ${
                        isCritical
                          ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20'
                          : isWarning
                            ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20'
                            : isInfo
                              ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20'
                              : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20'
                      }`}>
                        <span>{student.issue_label}</span>
                      </span>
                    </div>

                    {/* Row 2: Clean Inline Handle + URL Verification + Sync Time */}
                    <div className="flex items-center justify-between gap-2 text-[11px] pt-2 border-t border-slate-100 dark:border-white/[0.06]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {student.username ? (
                          <a
                            href={student.leetcode_url || `https://leetcode.com/u/${student.username}/`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono font-semibold text-brand-600 dark:text-brand-400 hover:underline truncate"
                          >
                            <span className="truncate">@{student.username}</span>
                            <ExternalLink className="w-3 h-3 shrink-0 opacity-75" />
                          </a>
                        ) : (
                          <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                            No username linked
                          </span>
                        )}
                        {student.url_status && student.url_status !== 'VERIFIED' && (
                          <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase ${
                            student.url_status === 'INVALID'
                              ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                              : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
                          }`}>
                            {student.url_status}
                          </span>
                        )}
                      </div>

                      {student.last_sync && (
                        <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                          {student.last_sync}
                        </span>
                      )}
                    </div>

                    {/* Row 3: Diagnosis / Status Note */}
                    {hasIssue ? (
                      <div className={`px-3 py-2 rounded-xl border text-[11px] space-y-0.5 ${
                        isCritical
                          ? 'bg-rose-50/70 dark:bg-rose-950/20 border-rose-200/70 dark:border-rose-500/20'
                          : isWarning
                            ? 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200/70 dark:border-amber-500/20'
                            : 'bg-sky-50/70 dark:bg-sky-950/20 border-sky-200/70 dark:border-sky-500/20'
                      }`}>
                        <p className="font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                          {student.error_description}
                        </p>
                        {student.recommended_action && (
                          <p className="text-[10.5px] text-slate-600 dark:text-slate-300 leading-snug">
                            Next: {student.recommended_action}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        {student.error_description}
                      </p>
                    )}

                    {/* Row 4: Balanced Action Bar */}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
                      <div className="flex items-center gap-1.5">
                        {student.leetcode_url && (
                          <>
                            <a
                              href={student.leetcode_url}
                              target="_blank"
                              rel="noreferrer"
                              className="!min-h-0 w-8 h-8 rounded-xl bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200/80 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors active:scale-95 touch-manipulation"
                              title="Open LeetCode profile"
                              aria-label={`Open ${student.name} profile`}
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                            <button
                              type="button"
                              onClick={() => handleCopyUrl(student)}
                              className="!min-h-0 w-8 h-8 rounded-xl bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200/80 dark:border-white/[0.08] text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors active:scale-95 cursor-pointer touch-manipulation"
                              title="Copy profile URL"
                              aria-label={`Copy ${student.name} URL`}
                            >
                              {copiedId === student.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {student.username && (
                          <button
                            type="button"
                            onClick={() => handleVerifySingleUrl(student)}
                            disabled={isVerifyingThis}
                            className="!min-h-0 h-8 px-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200/80 dark:border-white/[0.08] text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors active:scale-95 disabled:opacity-50 touch-manipulation"
                          >
                            <ShieldCheck className={`w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 ${isVerifyingThis ? 'animate-spin' : ''}`} />
                            <span>Verify</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleOpenRepairModal(student); }}
                          className={`!min-h-0 h-8 px-2.5 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors active:scale-95 touch-manipulation ${
                            hasIssue
                              ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/30 text-amber-800 dark:text-amber-300'
                              : 'bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.08] border-slate-200/80 dark:border-white/[0.08] text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <Edit3 className="w-3.5 h-3.5 shrink-0" />
                          <span>Repair</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleRetrySyncSingle(student)}
                          className="!min-h-0 h-8 px-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200/80 dark:border-white/[0.08] text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors active:scale-95 touch-manipulation"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400 shrink-0" />
                          <span>Retry</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Desktop Table View (hidden md:block overflow-x-auto) */}
        <div className="hidden md:block overflow-x-auto p-3.5">
          {loading ? (
            <div className="p-16 text-center text-xs text-slate-500 font-bold space-y-3">
              <RefreshCw className="w-6 h-6 animate-spin text-amber-500 mx-auto" />
              <p>Analyzing and classifying student data issues from database...</p>
            </div>
          ) : students.length === 0 ? (
            <div className="p-16 text-center text-xs text-slate-500 font-medium space-y-2.5">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
              <p className="text-base font-bold text-slate-900 dark:text-white">
                {searchQuery.trim()
                  ? `No student matched "${searchQuery.trim()}".`
                  : (summary?.total_students ?? 0) === 0
                    ? 'No students in active filter scope.'
                    : 'No issues found matching the active filters.'}
              </p>
              <p>
                {searchQuery.trim()
                  ? 'Try checking the spelling, register number, or resetting active filters.'
                  : (summary?.total_students ?? 0) === 0
                    ? `Current selection (${selectedCollege.toUpperCase()} | ${selectedDept.toUpperCase()} | ${selectedYear === 'all' ? 'All Years' : selectedYear}) contains 0 student records.`
                    : 'All records within this selection meet verification and synchronization standards.'}
              </p>
              {(selectedCollege !== (isGlobalAccess ? 'all' : userCollege) || selectedDept !== (isSingleDeptScoped ? userDeptCode : 'all') || selectedYear !== 'all' || selectedIssue !== 'all' || searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCollege(isGlobalAccess ? 'all' : userCollege);
                    setSelectedDept(isSingleDeptScoped && userDeptCode !== 'all' ? userDeptCode : 'all');
                    setSelectedYear('all');
                    setSelectedIssue('all');
                    setSearchQuery('');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset All Filters</span>
                </button>
              )}
            </div>
          ) : (
            <table className="w-full text-left text-xs min-w-[760px]">
              <thead>
                <tr className="bg-slate-900 dark:bg-navy-900 text-white uppercase tracking-wider font-black text-[10px] shadow-sm">
                  <th className="py-3.5 px-4 w-10 text-center rounded-l-2xl">
                    <input
                      type="checkbox"
                      checked={selectedStudentIds.length === students.length && students.length > 0}
                      onChange={handleToggleSelectAll}
                      className="rounded border-slate-300 text-brand-600 focus:ring-brand-500 cursor-pointer"
                    />
                  </th>
                  <th className="py-3.5 px-4">Student & Register No</th>
                  <th className="py-3.5 px-3">Dept & Year</th>
                  <th className="py-3.5 px-3">LeetCode Username & URL</th>
                  <th className="py-3.5 px-3">Issue Category</th>
                  <th className="py-3.5 px-4">Exact Problem / Reason</th>
                  <th className="py-3.5 px-3">Last Sync</th>
                  <th className="py-3.5 px-4 text-center rounded-r-2xl">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800 font-medium text-slate-800 dark:text-slate-200">
                {paginatedStudents.map((student) => {
                  const isSelected = selectedStudentIds.includes(student.id);
                  const isVerifyingThis = verifyingRowId === student.id;

                  return (
                    <tr
                      key={student.id}
                      className={`hover:bg-slate-50 dark:hover:bg-navy-800/50 transition-colors ${isSelected ? 'bg-indigo-50/60 dark:bg-indigo-950/30' : ''
                        }`}
                    >
                      {/* Checkbox */}
                      <td className="py-3.5 px-4 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleSelectRow(student.id)}
                          className="rounded border-slate-300 text-brand-600 focus:ring-brand-500 cursor-pointer"
                        />
                      </td>

                      {/* Student Name + Register Number */}
                      <td className="py-3.5 px-4">
                        <div className="font-extrabold text-slate-900 dark:text-white text-sm">{student.name}</div>
                        <div className="font-mono text-xs text-indigo-600 dark:text-amber-400 font-bold mt-0.5">{student.reg_no}</div>
                      </td>

                      {/* Department & Year */}
                      <td className="py-3.5 px-3">
                        <span className="font-bold text-slate-900 dark:text-slate-200 block">{student.department_short}</span>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">{formatRomanYear(student.year_level, student.reg_no)}</span>
                      </td>

                      {/* LeetCode Username & URL Verification Status */}
                      <td className="py-3.5 px-3 space-y-1">
                        <div className="flex items-center space-x-1.5">
                          {student.username ? (
                            <span className="font-mono text-xs font-bold text-sky-600 dark:text-sky-400">@{student.username}</span>
                          ) : (
                            <span className="text-[10.5px] text-rose-600 dark:text-rose-400 italic font-bold">No username</span>
                          )}
                        </div>

                        {/* Canonical URL status chip */}
                        {student.leetcode_url ? (
                          <div className="flex items-center space-x-1.5">
                            <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase tracking-wider ${student.url_status === 'VERIFIED'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-500/30'
                              : student.url_status === 'INVALID'
                                ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-500/30'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-500/30'
                              }`}>
                              {student.url_status === 'VERIFIED' ? 'Verified URL' : student.url_status === 'INVALID' ? 'Invalid URL' : 'Needs Check'}
                            </span>

                            <button
                              onClick={() => handleCopyUrl(student)}
                              className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                              title="Copy URL"
                            >
                              {copiedId === student.id ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                            </button>
                          </div>
                        ) : (
                          <span className="text-[9.5px] text-slate-600 dark:text-slate-300 font-mono block">— No URL —</span>
                        )}
                      </td>

                      {/* Issue Category Badge */}
                      <td className="py-3.5 px-3">
                        <span className={`px-2.5 py-1 rounded-xl text-[10.5px] font-black uppercase tracking-wider block text-center ${student.severity === 'CRITICAL'
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-500/40 shadow-sm'
                          : student.severity === 'WARNING'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-500/40 shadow-sm'
                            : student.severity === 'INFO'
                              ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 border border-sky-500/40 shadow-sm'
                              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-500/40 shadow-sm'
                          }`}>
                          {student.issue_label}
                        </span>
                      </td>

                      {/* Exact Problem / Reason */}
                      <td className="py-3.5 px-4 max-w-xs">
                        <p className="text-xs text-slate-950 dark:text-white font-extrabold leading-snug">{student.error_description}</p>
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                          <span className="px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-900/50 text-amber-950 dark:text-amber-200 font-black text-[9.5px] uppercase tracking-wider border border-amber-400/60 dark:border-amber-700/50 shrink-0">Action</span>
                          <span className="font-bold text-slate-900 dark:text-slate-100 text-xs">{student.recommended_action}</span>
                        </div>
                      </td>

                      {/* Last Sync */}
                      <td className="py-3.5 px-3">
                        <div className="font-mono text-xs font-black text-slate-950 dark:text-white bg-slate-100 dark:bg-navy-950 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-navy-800 inline-block shadow-xs">
                          {student.last_sync || 'Never Synced'}
                        </div>
                      </td>

                      {/* Row Action Buttons */}
                      <td className="py-3.5 px-4 text-center">
                        <div className="flex items-center justify-center space-x-1.5">

                          {/* Open Profile */}
                          {student.leetcode_url && (
                            <a
                              href={student.leetcode_url}
                              target="_blank"
                              rel="noreferrer"
                              className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-sky-600 dark:text-sky-400 border border-slate-200 dark:border-slate-700 cursor-pointer shadow-sm"
                              title="Open verified LeetCode profile"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}

                          {/* Verify URL */}
                          {student.username && (
                            <button
                              onClick={() => handleVerifySingleUrl(student)}
                              disabled={isVerifyingThis}
                              className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-emerald-600 dark:text-emerald-400 border border-slate-200 dark:border-slate-700 cursor-pointer shadow-sm"
                              title="Verify URL live with LeetCode"
                            >
                              <ShieldCheck className={`w-3.5 h-3.5 ${isVerifyingThis ? 'animate-spin' : ''}`} />
                            </button>
                          )}

                          {/* Repair Username / Profile */}
                          <button
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleOpenRepairModal(student); }}
                            className="p-1.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30 cursor-pointer shadow-sm"
                            title="Repair / update student username"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          {/* Retry Sync */}
                          <button
                            onClick={() => handleRetrySyncSingle(student)}
                            className="p-1.5 rounded-xl bg-brand-50 dark:bg-brand-500/10 hover:bg-brand-100 text-brand-600 dark:text-brand-400 border border-brand-200 dark:border-brand-500/30 cursor-pointer shadow-sm"
                            title="Retry sync for this student"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Dynamic Pagination Controls */}
        {students.length > 0 && (
          <div className="p-4 bg-slate-50 dark:bg-navy-950 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div className="text-slate-700 dark:text-slate-200 font-bold">
              Showing <span className="font-extrabold text-slate-900 dark:text-white">{(currentPage - 1) * pageSize + 1}</span> to{' '}
              <span className="font-extrabold text-slate-900 dark:text-white">{Math.min(currentPage * pageSize, students.length)}</span> of{' '}
              <span className="font-extrabold text-slate-900 dark:text-white">{students.length}</span> issues
            </div>

            <div className="flex items-center gap-3 flex-wrap justify-center">
              {/* Page Size Selector */}
              {students.length > 10 && (
                <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-mono font-bold">
                  <span className="text-xs text-slate-800 dark:text-slate-200 font-bold">Per page:</span>
                  {[10, 20, 50, 100, 200].map(sz => (
                    <button
                      key={sz}
                      onClick={() => {
                        setPageSize(sz);
                        setCurrentPage(1);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${pageSize === sz
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'bg-white dark:bg-navy-800 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-navy-700 hover:bg-slate-100 hover:text-slate-900 dark:hover:text-white'
                        }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              )}

              {/* Page Navigation */}
              <div className="flex items-center gap-2">
                <button
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  className="px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-navy-700 bg-white dark:bg-navy-800 text-slate-900 dark:text-white font-extrabold hover:bg-slate-100 dark:hover:bg-navy-700 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer shadow-2xs"
                >
                  Previous
                </button>
                <span className="font-mono font-black text-slate-900 dark:text-white px-2.5 py-1 bg-slate-100 dark:bg-navy-900 rounded-lg border border-slate-200 dark:border-slate-800">
                  {currentPage} / {totalPages}
                </span>
                <button
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  className="px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-navy-700 bg-white dark:bg-navy-800 text-slate-900 dark:text-white font-extrabold hover:bg-slate-100 dark:hover:bg-navy-700 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer shadow-2xs"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 8. REPAIR USERNAME MODAL */}
      <AnimatePresence>
        {repairStudent && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 w-full max-w-full h-screen z-[1000000] flex items-center justify-center p-4 bg-slate-950/85 dark:bg-black/90 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 15 }}
              className="max-w-lg w-full p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl space-y-4 text-slate-900 dark:text-slate-100 my-auto"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center space-x-2.5">
                  <div className="p-2 rounded-xl bg-amber-100 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30">
                    <Edit3 className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-slate-900 dark:text-white">Repair LeetCode Profile</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Live Verification & Audit Trail Update</p>
                  </div>
                </div>
                <button
                  onClick={() => setRepairStudent(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Student Metadata */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 text-xs">
                <div className="flex justify-between font-bold">
                  <span className="text-slate-500 dark:text-slate-400">Student:</span>
                  <span className="text-slate-900 dark:text-white font-extrabold">{repairStudent.name}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span className="text-slate-500 dark:text-slate-400">Register No:</span>
                  <span className="font-mono text-brand-600 dark:text-amber-400 font-extrabold">{repairStudent.reg_no}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span className="text-slate-500 dark:text-slate-400">Department:</span>
                  <span className="text-slate-700 dark:text-slate-200">{repairStudent.department_name}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span className="text-slate-500 dark:text-slate-400">Current Username:</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">{repairStudent.username || 'None'}</span>
                </div>
              </div>

              {/* Username Input & Test */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  New LeetCode Username or Profile URL:
                </label>
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    placeholder="johndoe or profile URL"
                    value={newUsernameInput}
                    onChange={(e) => { setNewUsernameInput(e.target.value); setVerifyResult(null); }}
                    className="flex-1 px-3.5 py-2.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-xs text-slate-900 dark:text-white font-mono placeholder-slate-400 dark:placeholder-slate-500 focus:ring-2 focus:ring-brand-500 outline-none"
                  />
                  <button
                    onClick={handleTestUsernameInModal}
                    disabled={verifyingUser || !newUsernameInput.trim()}
                    className="px-4 py-2.5 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl transition-all cursor-pointer shrink-0 flex items-center space-x-1.5 shadow-md shadow-brand-500/20"
                  >
                    <ShieldCheck className={`w-3.5 h-3.5 ${verifyingUser ? 'animate-spin' : ''}`} />
                    <span>{verifyingUser ? 'Checking...' : 'Verify Profile'}</span>
                  </button>
                </div>
              </div>

              {/* Live Test Feedback Card */}
              <AnimatePresence>
                {verifyResult && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className={`p-3.5 rounded-2xl border text-xs space-y-1.5 overflow-hidden ${verifyResult.valid
                      ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                      }`}
                  >
                    <div className="flex items-center space-x-1.5 font-black text-sm">
                      {verifyResult.valid ? <CheckCircle2 className="w-4 h-4 text-emerald-500 dark:text-emerald-400" /> : <XCircle className="w-4 h-4 text-rose-500 dark:text-rose-400" />}
                      <span>{verifyResult.valid ? 'Profile Verified on LeetCode' : 'Verification Failed'}</span>
                    </div>
                    {verifyResult.valid ? (
                      <div className="text-[11.5px] space-y-1 pt-1">
                        <p>Username: <strong className="font-mono text-emerald-900 dark:text-white">@{verifyResult.username}</strong></p>
                        <p>URL: <span className="font-mono text-emerald-600 dark:text-emerald-200 underline">{verifyResult.canonical_url}</span></p>
                        <p>Solved Count: <strong className="text-emerald-900 dark:text-white">{verifyResult.total_solved} problems</strong></p>
                        {getValidContestRating(verifyResult.contest_rating) !== null && <p>Rating: <strong className="text-emerald-900 dark:text-white">{formatContestRating(verifyResult.contest_rating)}</strong></p>}
                      </div>
                    ) : (
                      <p className="text-[11px] text-rose-600 dark:text-rose-200 font-medium">{verifyResult.message}</p>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Action Buttons */}
              <div className="flex items-center space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setRepairStudent(null)}
                  className="flex-1 py-2.5 rounded-xl bg-white dark:bg-navy-900 hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white font-extrabold text-xs cursor-pointer border border-slate-300 dark:border-navy-700 shadow-xs transition-colors min-h-[42px]"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveRepairedProfile}
                  disabled={savingRepair || !verifyResult || !verifyResult.valid}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-black text-xs shadow-lg shadow-emerald-500/25 flex items-center justify-center space-x-2 cursor-pointer transition-colors"
                >
                  {savingRepair ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Updating...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 stroke-[2.5]" />
                      <span>Confirm & Update</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 9. SAVE CUSTOM VIEW MODAL */}
      <AnimatePresence>
        {showSaveViewModal && (
          <div role="dialog" aria-modal="true" className="fixed inset-0 z-[1000000] flex items-center justify-center p-4 bg-black/85 animate-modal-backdrop">
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 15 }}
              className="max-w-md w-full p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 shadow-2xl space-y-4 text-slate-900 dark:text-white"
            >
              <div className="flex items-center space-x-2.5 border-b border-slate-200 dark:border-navy-800 pb-3">
                <div className="p-2 rounded-xl bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400 border border-brand-200 dark:border-brand-800">
                  <Bookmark className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">Save Custom Administrative View</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Store current filter matrix for fast 1-click recall</p>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 gap-2.5">
                  <label className="space-y-1">
                    <span className="block font-bold text-slate-700 dark:text-slate-300">Primary Department Filter</span>
                    <select
                      value={selectedDept}
                      disabled={isSingleDeptScoped}
                      onChange={(e) => { if (!isSingleDeptScoped) setSelectedDept(e.target.value); }}
                      className="w-full rounded-xl border border-slate-300 dark:border-navy-700 bg-white dark:bg-navy-900 px-3 py-2.5 text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60"
                    >
                      {deptFilterOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                  </label>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-navy-900 border border-slate-200 dark:border-navy-800 space-y-1">
                  <div className="text-slate-500 dark:text-slate-400">Active Preset Configuration:</div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    College: {selectedCollege.toUpperCase()} - Dept: {getPresetFilterLabel(selectedDept, deptFilterOptions, 'All Departments')} - Year: {getPresetFilterLabel(selectedYear, yearFilterOptions, 'All Academic Years')} - Issue: {getPresetFilterLabel(selectedIssue, issueFilterOptions, 'All Categories')}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Preset View Name:</label>
                  <input
                    type="text"
                    placeholder="e.g. III Year Cyber Issues"
                    value={newViewName}
                    onChange={(e) => setNewViewName(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-white dark:bg-navy-900 border border-slate-300 dark:border-navy-700 rounded-xl text-xs text-slate-900 dark:text-white font-bold placeholder-slate-400 focus:ring-2 focus:ring-brand-500"
                  />
                </div>
              </div>

              <div className="flex items-center space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSaveViewModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-white dark:bg-navy-900 hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white font-bold text-xs cursor-pointer border border-slate-300 dark:border-navy-700 shadow-xs transition-colors min-h-[42px]"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveCurrentFilter}
                  className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-500 hover:to-brand-600 text-white font-black text-xs shadow-lg shadow-brand-600/25 flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Save Preset</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {downloadState && (
        <ExportStatus
          state={downloadState}
          onClose={() => setDownloadState(null)}
        />
      )}
    </div>
  );
};

export default StudentDataIssuesPage;
