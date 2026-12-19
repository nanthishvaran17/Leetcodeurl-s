import React, { useState, useEffect, useMemo, startTransition } from 'react';
import { createPortal } from 'react-dom';
import { FileSpreadsheet, Download, Mail, CheckCircle2, FileText, Send, ShieldCheck, Camera, History, LayoutTemplate, PlayCircle, Layers, Inbox, Trash2, Award, Clock, Building2, GraduationCap, ChevronDown, Check, Target, Loader2, RefreshCw, Search, X, AlertTriangle } from 'lucide-react';
import PremiumDepartmentSelect from '../components/ui/PremiumDepartmentSelect';
import api, { getApiUrl } from '../services/api';
const ReportPreview = React.lazy(() => import('../components/ReportPreview').then(m => ({ default: m.ReportPreview })));
const EmailDeliveryTab = React.lazy(() => import('../components/EmailDeliveryTab').then(m => ({ default: m.EmailDeliveryTab })));
const CertificateManagementModal = React.lazy(() => import('../components/CertificateManagementModal').then(m => ({ default: m.CertificateManagementModal })));
const SyncStatusModal = React.lazy(() => import('../components/SyncStatusModal').then(m => ({ default: m.SyncStatusModal })));
import { ConfirmDeleteModal, DeleteItemInfo } from '../components/ConfirmDeleteModal';
import { useNotification } from '../context/NotificationContext';
import { useAuth } from '../context/AuthContext';
import { useDepartments } from '../context/DepartmentContext';
import { isGlobalAccessRole, isHodRole, isStaffRole, getUserCollege, isCollegeFilterAllowed } from '../services/auth/authTypes';
import { formatDepartmentName } from '../utils/filterUtils';
import { downloadFromUrl } from '../utils/mobileDownload';
import { downloadManager } from '../services/download/downloadManager';
import { ExportStatus } from '../components/ExportStatus';
import { DownloadState } from '../services/download/downloadTypes';
import { useKeyboardContext } from '../context/KeyboardContext';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useScrollLock } from '../hooks/useScrollLock';
import { SwipeHandle } from '../components/SwipeHandle';

const REPORT_TYPE_LABELS: Record<string, string> = {
  FRIDAY_OFFICIAL_CONTEST: 'Friday Contest Result',
  SATURDAY_BIWEEKLY_CONTEST: 'Saturday Biweekly Contest Result',
  SUNDAY_LIVE_CONTEST: 'Sunday Live Contest',
  WEEKLY_CONTEST_INTELLIGENCE: 'Weekly Contest Intelligence',
  CONTEST_ATTENDANCE_PARTICIPATION: 'Contest Attendance & Participation',
  CONTEST_PERFORMANCE_RANKING: 'Contest Performance & Ranking',
  WEEK_ON_WEEK_INTELLIGENCE: 'Week-on-Week Intelligence',
  HISTORICAL_CONTEST_INTELLIGENCE: 'Historical Contest Intelligence',
  WEEKLY_STUDENT_PERFORMANCE: 'Weekly Student Performance',
  STUDENT_PERFORMANCE: 'Weekly Student Performance',
  FIVE_WEEK_PERFORMANCE_TREND: 'Five-Week Performance Trend',
  BATCH_PERFORMANCE: 'Five-Week Performance Trend',
  PROBLEM_DIFFICULTY_INTELLIGENCE: 'Problem Difficulty Intelligence',
  FACULTY_CONSOLIDATED: 'Faculty Consolidated Performance',
  FACULTY_COORDINATOR_CONSOLIDATED: 'Faculty Coordinator Consolidated',
  HOD_DEPARTMENT_INTELLIGENCE: 'HOD Department Intelligence',
  DEPARTMENT_PERFORMANCE: 'HOD Department Intelligence',
  WEEKLY_PERFORMANCE: 'Coordinator Weekly Performance',
  PRINCIPAL_EXECUTIVE: 'Principal Executive Intelligence',
  COLLEGE_EXECUTIVE: 'Principal Executive Intelligence',
  MANAGEMENT_EXECUTIVE_SUMMARY: 'Management Executive Summary',
  '12TH_TNEA_CUTOFF_ANALYSIS': '12th TNEA Cutoff Intelligence',
};

export const ReportsPage: React.FC = () => {
  const { notify } = useNotification();
  const { user, token } = useAuth();
  const { departments } = useDepartments();

  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.innerWidth < 640 || window.matchMedia('(max-width: 639px)').matches;
  });

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 640 || window.matchMedia('(max-width: 639px)').matches);
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  const [activeTab, setActiveTab] = useState<'reports' | 'email' | 'manual_email' | 'auto_email'>('reports');
  const [showCertModal, setShowCertModal] = useState<boolean>(false);
  const [showSyncModal, setShowSyncModal] = useState<boolean>(false);
  const [emailLogs, setEmailLogs] = useState<any[]>([]);
  const [hodSnapshots, setHodSnapshots] = useState<any[]>([]);
  const [isSendingEmail, setIsSendingEmail] = useState<boolean>(false);
  const [isGeneratingSnapshot, setIsGeneratingSnapshot] = useState<boolean>(false);
  const [selectedSnapshotPreview, setSelectedSnapshotPreview] = useState<any>(null);
  const [activeUniversalPreviewId, setActiveUniversalPreviewId] = useState<string | null>(null);
  const [activeUniversalPreviewData, setActiveUniversalPreviewData] = useState<any>(null);
  const [isGeneratingUniversal, setIsGeneratingUniversal] = useState<boolean>(false);
  const [selectedReportType, setSelectedReportType] = useState<string>('WEEKLY_PERFORMANCE');

  const userRole = (user?.role || '').trim().toLowerCase();
  const isGlobalAccess = isCollegeFilterAllowed(user);
  const isGlobalUser = isGlobalAccessRole(user);
  const isPlacementUser = ['placement', 'placement coordinator', 'placement_coordinator', 'placement officer', 'placement_officer'].includes(userRole);
  const isHodUser = !isPlacementUser && isHodRole(user);
  const isStaffUser = isStaffRole(user);
  const userCollege = useMemo(() => getUserCollege(user), [user]);

  const hodDeptDefault = useMemo(() => {
    if (isGlobalUser) return 'ALL';
    const codes = Array.isArray(user?.authorized_department_codes) ? user.authorized_department_codes.filter(Boolean) : [];
    const directCode = ((user as any)?.department_code || '').trim();
    const matchedDeptById = user?.department_id
      ? departments.find((d) => Number(d.id) === Number(user.department_id))?.code
      : undefined;

    if (isStaffUser && !isHodUser) {
      if (directCode) return directCode;
      if (codes.length > 0) return codes[0];
      if (matchedDeptById) return matchedDeptById;
      if (departments.length === 1 && departments[0]?.code) return departments[0].code;
      const rawDept = (user?.department || (user as any)?.department_name || '').trim();
      if (rawDept && rawDept.toUpperCase() !== 'ALL') return rawDept;
      return 'ALL';
    }
    if (isHodUser) {
      if (codes.length === 1) return codes[0];
      if (codes.length > 1) return 'ALL';
      if (directCode) return directCode;
      if (matchedDeptById) return matchedDeptById;
      if (departments.length === 1 && departments[0]?.code) return departments[0].code;
      const rawDept = (user?.department || (user as any)?.department_name || '').trim();
      if (rawDept && rawDept.toUpperCase() !== 'ALL') return rawDept;
      return 'ALL';
    }
    return 'ALL';
  }, [user, isGlobalUser, isStaffUser, isHodUser, departments]);

  const [selectedCollege, setSelectedCollege] = useState<'ALL' | 'NEC' | 'NCT'>(() => {
    return isGlobalAccess ? 'ALL' : userCollege;
  });
  const [selectedDept, setSelectedDept] = useState<string>(() => hodDeptDefault);

  useEffect(() => {
    if (!isGlobalAccess && selectedCollege !== userCollege) {
      setSelectedCollege(userCollege);
    }
  }, [isGlobalAccess, userCollege, selectedCollege]);

  useEffect(() => {
    if ((isHodUser || isStaffUser) && !isGlobalUser && hodDeptDefault !== 'ALL') {
      if (!selectedDept || selectedDept === 'ALL') {
        setSelectedDept(hodDeptDefault);
      }
    }
  }, [isHodUser, isStaffUser, isGlobalUser, hodDeptDefault, selectedDept]);

  const effectiveDept = useMemo(() => {
    if ((isHodUser || isStaffUser) && !isGlobalUser && hodDeptDefault !== 'ALL' && (!selectedDept || selectedDept === 'ALL')) {
      return hodDeptDefault;
    }
    return selectedDept;
  }, [isHodUser, isStaffUser, isGlobalUser, hodDeptDefault, selectedDept]);

  const [selectedYear, setSelectedYear] = useState<string>('ALL');
  const [selectedOutputScope, setSelectedOutputScope] = useState<string>('COLLEGE');
  const [selectedSessionId, setSelectedSessionId] = useState<string>('latest');
  const [availableSundays, setAvailableSundays] = useState<any[]>([]);
  // Track which download is currently in progress (filename → boolean)
  const [downloadingFiles, setDownloadingFiles] = useState<Record<string, boolean>>({});
  const [downloadState, setDownloadState] = useState<DownloadState | null>(null);

  const [rptYearOpen, setRptYearOpen] = useState<boolean>(false);
  const [rptCollegeOpen, setRptCollegeOpen] = useState<boolean>(false);
  const [rptScopeOpen, setRptScopeOpen] = useState<boolean>(false);
  const [rptTypeOpen, setRptTypeOpen] = useState<boolean>(false);
  const [rptSessionOpen, setRptSessionOpen] = useState<boolean>(false);
  const [rptSearch, setRptSearch] = useState<string>('');
  const [moreFormatsOpen, setMoreFormatsOpen] = useState<boolean>(false);

  useEffect(() => {
    if (selectedReportType === 'WEEKLY_PERFORMANCE') {
      setSelectedYear('ALL');
    }
  }, [selectedReportType]);

  // Floating Center Delete Modal & Toast States
  const [deleteModalItem, setDeleteModalItem] = useState<DeleteItemInfo | null>(null);
  const [isDeletingSnapshot, setIsDeletingSnapshot] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const { pushContext, popContext, registerEscHandler } = useKeyboardContext();
  useEscapeKey(() => {
    if (moreFormatsOpen) { setMoreFormatsOpen(false); return; }
    if (deleteModalItem) { setDeleteModalItem(null); return; }
    if (showCertModal) { setShowCertModal(false); return; }
    if (activeUniversalPreviewId) { setActiveUniversalPreviewId(null); return; }
    if (showSyncModal) { setShowSyncModal(false); return; }
  }, Boolean(moreFormatsOpen || deleteModalItem || showCertModal || activeUniversalPreviewId || showSyncModal));

  useScrollLock(Boolean(deleteModalItem || showCertModal || activeUniversalPreviewId || showSyncModal));

  useEffect(() => {
    if (deleteModalItem || showCertModal || activeUniversalPreviewId || showSyncModal) {
      pushContext('MODAL');
      const unregister = registerEscHandler(() => {
        if (deleteModalItem) setDeleteModalItem(null);
        if (showCertModal) setShowCertModal(false);
        if (activeUniversalPreviewId) setActiveUniversalPreviewId(null);
        if (showSyncModal) setShowSyncModal(false);
      });
      return () => {
        unregister();
        popContext('MODAL');
      };
    }
  }, [deleteModalItem, showCertModal, activeUniversalPreviewId, showSyncModal, pushContext, popContext, registerEscHandler]);

  useEffect(() => {
    fetchEmailLogs();
    fetchHodSnapshots();
    fetchAvailableSundays();

    const handlePull = () => {
      fetchEmailLogs();
      fetchHodSnapshots();
      fetchAvailableSundays();
    };
    window.addEventListener('pull_to_refresh', handlePull);
    return () => window.removeEventListener('pull_to_refresh', handlePull);
  }, []);

  const fetchAvailableSundays = async () => {
    try {
      const res = await api.get('/reports/available-sundays');
      setAvailableSundays(res.data.sundays || []);
      if (res.data.sundays && res.data.sundays.length > 0) {
        setSelectedSessionId(res.data.sundays[0].session_id);
      }
    } catch (err) {
      console.error("Failed to fetch available Sundays", err);
    }
  };

  const fetchEmailLogs = async () => {
    try {
      const res = await api.get('/reports/email-logs');
      setEmailLogs(res.data);
    } catch (err) {
      console.error("Failed to fetch email logs", err);
    }
  };

  const handleTriggerSync = async () => {
    try {
      await api.post('/sync/trigger');
      setShowSyncModal(true);
      notify.success('Sync Started', 'Background live sync initialized.', { category: 'SYNC' });
    } catch (err: any) {
      notify.error('Sync Failed', err.response?.data?.detail || "Failed to trigger sync.", { category: 'SYNC' });
    }
  };

  const fetchHodSnapshots = async () => {
    try {
      const res = await api.get('/reports/hod-snapshots');
      setHodSnapshots(res.data);
    } catch (err) {
      console.error("Failed to fetch HOD snapshots", err);
    }
  };

  const handleGenerateHodSnapshot = async () => {
    setIsGeneratingSnapshot(true);
    try {
      const res = await api.post('/reports/generate-hod-snapshot');
      const newSnapshot = {
        snapshot_id: res.data.snapshot_id || `snap_${Date.now()}`,
        title: res.data.title || "Executive HOD Snapshot",
        created_at: new Date().toISOString(),
        metrics: res.data.metrics || {}
      };
      setToastMessage("HOD Executive Snapshot captured successfully!");
      setTimeout(() => setToastMessage(null), 4000);
      setHodSnapshots(prev => [newSnapshot, ...prev.filter(s => s.snapshot_id !== newSnapshot.snapshot_id)]);
      setSelectedSnapshotPreview(newSnapshot);
      fetchHodSnapshots();
    } catch (err: any) {
      setToastMessage(`${err.response?.data?.detail || "Failed to generate HOD snapshot."}`);
      setTimeout(() => setToastMessage(null), 5000);
    } finally {
      setIsGeneratingSnapshot(false);
    }
  };

  const promptDeleteHodSnapshot = (snap: any) => {
    setDeleteError(null);
    setDeleteModalItem({
      id: snap.snapshot_id,
      title: snap.title || "HOD Executive Snapshot",
      type: "HOD Snapshot",
      metrics: `${snap.metrics?.synced_students || 0} / ${snap.metrics?.total_students || 0} Verified | ${(snap.metrics?.total_solved_college || 0).toLocaleString()} Solved`,
      created_at: new Date(snap.created_at).toLocaleString()
    });
  };

  const executeDeleteHodSnapshot = async () => {
    if (!deleteModalItem) return;
    setIsDeletingSnapshot(true);
    setDeleteError(null);
    try {
      await api.delete(`/reports/hod-snapshots/${deleteModalItem.id}`);
      setHodSnapshots(prev => prev.filter(s => s.snapshot_id !== deleteModalItem.id));
      if (selectedSnapshotPreview?.snapshot_id === deleteModalItem.id) {
        setSelectedSnapshotPreview(null);
      }
      setDeleteModalItem(null);
      setToastMessage("HOD Snapshot deleted successfully");
      setTimeout(() => setToastMessage(null), 4000);
    } catch (err: any) {
      setDeleteError(err.response?.data?.detail || err.message || "Failed to delete snapshot.");
    } finally {
      setIsDeletingSnapshot(false);
    }
  };
  const [reportError, setReportError] = useState<string | null>(null);

  const downloadReportFile = async (endpoint: string, filename: string) => {
    // 1. Clear previous error state & previous report toasts before starting new request
    setReportError(null);
    notify.dismissCategory('REPORTS');
    setDownloadingFiles(prev => ({ ...prev, [filename]: true }));

    // Format target endpoint
    const effEndpoint = endpoint.startsWith('http')
      ? endpoint
      : (endpoint.startsWith('/api') ? endpoint : `/api${endpoint.startsWith('/') ? '' : '/'}${endpoint}`);

    const effMime = filename.endsWith('.pdf')
      ? 'application/pdf'
      : (filename.endsWith('.docx')
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

    // High-Speed Direct Stream: Directly fetch pre-cached file in single request (<200ms)
    const result = await downloadManager.download({
      endpoint: effEndpoint,
      filename,
      mimeType: effMime,
      onStateChange: (state) => setDownloadState(state)
    });

    setDownloadingFiles(prev => ({ ...prev, [filename]: false }));

    if (result.success) {
      setReportError(null);
      notify.dismissCategory('REPORTS');
    } else {
      const userFacingMsg = result.error && !result.error.includes('500') && !result.error.includes('status code')
        ? result.error
        : 'Please try again.';

      setReportError(userFacingMsg);
    }
  };

  const buildReportFilename = (ext: string) => {
    const rawLabel = REPORT_TYPE_LABELS[selectedReportType] || selectedReportType;
    const formatSlug = rawLabel.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_');
    const deptRaw = (effectiveDept || 'ALL').trim();
    const deptSlug = (!deptRaw || deptRaw.toUpperCase() === 'ALL')
      ? 'All-Depts'
      : deptRaw.replace(/[\(\)\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    const yrMap: Record<string, string> = { '1': 'I-Yr', 'I': 'I-Yr', '2': 'II-Yr', 'II': 'II-Yr', '3': 'III-Yr', 'III': 'III-Yr', '4': 'IV-Yr', 'IV': 'IV-Yr' };
    const yrSlug = (!selectedYear || selectedYear.toUpperCase() === 'ALL') ? 'All-Yrs' : (yrMap[selectedYear.toUpperCase()] || `${selectedYear}-Yr`);
    const selSession = availableSundays.find(s => String(s.session_id) === String(selectedSessionId));
    const dateSlug = selSession?.date ? `_${String(selSession.date).replace(/[./]/g, '-')}` : '';
    return `NEC_${formatSlug}_${deptSlug}_${yrSlug}${dateSlug}.${ext}`;
  };

  const getActiveFilterQueryParams = (extraParams?: Record<string, string>) => {
    const params = new URLSearchParams();
    if (selectedCollege && selectedCollege !== 'ALL') params.append('college', selectedCollege);
    if (effectiveDept && effectiveDept !== 'ALL') params.append('department', effectiveDept);
    if (selectedYear && selectedYear !== 'ALL') params.append('year', selectedYear);
    if (selectedOutputScope && selectedOutputScope !== 'ALL') params.append('output_scope', selectedOutputScope);
    if (selectedReportType) params.append('report_type', selectedReportType);
    if (selectedSessionId) params.append('session_id', selectedSessionId);
    if (extraParams) {
      Object.entries(extraParams).forEach(([k, v]) => {
        if (v && v !== 'ALL') params.set(k, v);
      });
    }
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  };

  const handleDownloadOfficialSummary = () => {
    const q = getActiveFilterQueryParams();
    downloadReportFile(`/reports/export-official-college-summary${q}`, 'Nandha_College_Official_Weekly_Report.xlsx');
  };

  const handleDownloadStudentDetail = () => {
    const q = getActiveFilterQueryParams();
    downloadReportFile(`/reports/export-student-performance-detail${q}`, 'Nandha_Student_Performance_Detail.xlsx');
  };

  const handleDownloadMatrix2028 = () => {
    const q = getActiveFilterQueryParams({ batch: '2028' });
    downloadReportFile(`/reports/export-weekly-contest-matrix${q}`, 'Batch_2028_Contest_Matrix.xlsx');
  };

  const handleDownloadMatrix2029 = () => {
    const q = getActiveFilterQueryParams({ batch: '2029' });
    downloadReportFile(`/reports/export-weekly-contest-matrix${q}`, 'Batch_2029_Contest_Matrix.xlsx');
  };

  const handleDownloadMasterTracker = () => {
    const q = getActiveFilterQueryParams();
    downloadReportFile(`/reports/export-master-tracker${q}`, 'Full_8_Sheet_Master_Tracker.xlsx');
  };

  const handleDownloadPDF = async () => {
    const q = getActiveFilterQueryParams();
    const today = new Date().toISOString().slice(0, 10);
    const filename = `Nandha_LeetCode_Intelligence_Report_${today}.pdf`;
    setReportError(null);
    notify.dismissCategory('REPORTS');
    setDownloadingFiles(prev => ({ ...prev, [filename]: true }));
    const result = await downloadManager.download({
      endpoint: `/reports/export-pdf${q}`,
      filename,
      mimeType: 'application/pdf',
      onStateChange: (state) => setDownloadState(state),
    });
    setDownloadingFiles(prev => ({ ...prev, [filename]: false }));
    if (!result.success) {
      const msg = result.error && !result.error.includes('500') ? result.error : 'Please try again.';
      setReportError(msg);
    }
  };

  const handleDownloadWord = async () => {
    const q = getActiveFilterQueryParams();
    const filename = 'Executive_Word_Summary.docx';
    setReportError(null);
    notify.dismissCategory('REPORTS');
    setDownloadingFiles(prev => ({ ...prev, [filename]: true }));
    const result = await downloadManager.download({
      endpoint: `/reports/export-word${q}`,
      filename,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      onStateChange: (state) => setDownloadState(state),
    });
    setDownloadingFiles(prev => ({ ...prev, [filename]: false }));
    if (!result.success) {
      const msg = result.error && !result.error.includes('500') ? result.error : 'Please try again.';
      setReportError(msg);
    }
  };

  const [recipientInput, setRecipientInput] = useState<string>("");

  const handleSendWeeklyEmail = async () => {
    setIsSendingEmail(true);
    notify.info('Sending Email Report', 'Dispatching automated email report...', { category: 'EMAIL ENGINE' });
    try {
      const res = await api.post('/reports/send-weekly-email', {
        recipient_emails: recipientInput
      });
      notify.success('Email Dispatched', res.data.message || 'Weekly report dispatched successfully.', { category: 'EMAIL ENGINE' });
      fetchEmailLogs();
    } catch (err: any) {
      notify.error('Email Dispatch Failed', err.response?.data?.detail || "Failed to dispatch email report.", { category: 'EMAIL ENGINE' });
    } finally {
      setIsSendingEmail(false);
    }
  };

  const handleGenerateUniversalReport = async (overrideType?: string, overrideFilters?: any) => {
    // Instant offline check to prevent endless spinning
    if (!navigator.onLine) {
      notify.error('Network Offline', 'Please check your internet connection and try again.', { category: 'REPORTS' });
      return;
    }

    setIsGeneratingUniversal(true);
    setReportError(null);
    notify.dismissCategory('REPORTS');

    try {
      const reportType = overrideType || selectedReportType;
      const rawDept = overrideFilters?.department || effectiveDept;
      const department = ((isHodUser || isStaffUser) && !isGlobalUser && (rawDept === 'ALL' || !rawDept)) ? hodDeptDefault : rawDept;
      const year = overrideFilters?.year || selectedYear;
      const output_scope = overrideFilters?.output_scope || selectedOutputScope;

      const col = overrideFilters?.college || selectedCollege;
      const res = await api.post('/reports/generate', {
        report_type: reportType,
        college: col,
        department: department,
        year: year,
        output_scope: output_scope,
        filters: { session_id: selectedSessionId, college: col, ...(overrideFilters || {}) }
      }, {
        headers: {
          'Cache-Control': 'no-cache, no-store',
          'Pragma': 'no-cache'
        }
      });

      if (!res.data || typeof res.data !== 'object') {
        throw new Error('Unable to retrieve report dataset. Please try again.');
      }

      setActiveUniversalPreviewData(res.data);
      setActiveUniversalPreviewId(res.data.reportId || res.data.report_id || `rpt_${Date.now()}`);

      const reportKey = String(reportType || '').toUpperCase();
      const shortLabel =
        REPORT_TYPE_LABELS[reportKey] ||
        reportKey.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()) ||
        'Report';
      const fullTitle = (res.data?.title || res.data?.reportTitle || shortLabel).trim();
      const scopeParts = [
        col && col !== 'ALL' ? col : null,
        department && department !== 'ALL' && !fullTitle.toUpperCase().includes(String(department).toUpperCase()) ? department : null,
        year && year !== 'ALL' && !fullTitle.toUpperCase().includes(String(year).toUpperCase()) ? `${year} Year` : null,
      ].filter(Boolean);
      const scopeSuffix = scopeParts.length > 0 ? ` (${scopeParts.join(' | ')})` : '';

      notify.success(
        `${shortLabel} Ready`,
        `${fullTitle}${scopeSuffix} generated successfully.`,
        { category: 'REPORTS' }
      );
    } catch (err: any) {
      const statusCode = err.response?.status;
      const detailMsg = err.response?.data?.detail || err.message;
      let userFacingMsg = detailMsg && !detailMsg.includes('500') && !detailMsg.includes('traceback') ? detailMsg : 'Please try again.';
      if (statusCode === 401) {
        userFacingMsg = 'Please sign in again.';
      } else if (statusCode === 403) {
        userFacingMsg = 'You do not have permission to generate this institutional report.';
      } else if (statusCode === 404) {
        userFacingMsg = 'Report resource not found.';
      } else if (statusCode === 422) {
        userFacingMsg = 'Invalid report parameters.';
      }

      setReportError(userFacingMsg);
      notify.error('Unable to generate report', userFacingMsg, {
        category: 'REPORTS',
        duration: 5000,
        onClose: () => setReportError(null),
      });
    } finally {
      setIsGeneratingUniversal(false);
    }
  };

  const handleDownloadCSV = () => {
    const q = getActiveFilterQueryParams();
    downloadReportFile(`/reports/export-csv${q}`, 'LeetCode_Student_Performance_Report.csv');
  };

  const formatSessionDateDisplay = (d?: string) => {
    if (!d) return 'Latest Date';
    if (d.includes('-')) {
      const p = d.split('-');
      if (p.length === 3) return `${p[2]}.${p[1]}.${p[0]}`;
    }
    if (d.includes('/')) return d.replace(/\//g, '.');
    return d;
  };

  const currentSessionObj = availableSundays.find(s => s.session_id === selectedSessionId) || availableSundays[0];
  const currentSessionDateStr = formatSessionDateDisplay(currentSessionObj?.date);
  const currentSessionSubtitle = currentSessionObj?.label
    ? (currentSessionObj.label.split(' - ')[1] || currentSessionObj.contest_name || '')
    : (currentSessionObj?.contest_name || '');
  const isCurrentSessionBiweekly = Boolean(
    currentSessionObj?.contest_type === 'biweekly' ||
    (currentSessionObj?.label && currentSessionObj.label.toLowerCase().includes('biweekly'))
  );
  const currentReportLabel = REPORT_TYPE_LABELS[selectedReportType] || selectedReportType;
  const currentReportCategoryTag = useMemo(() => {
    if (['FRIDAY_OFFICIAL_CONTEST', 'SATURDAY_BIWEEKLY_CONTEST', 'SUNDAY_LIVE_CONTEST', 'WEEKLY_CONTEST_INTELLIGENCE', 'CONTEST_ATTENDANCE_PARTICIPATION', 'CONTEST_PERFORMANCE_RANKING', 'WEEK_ON_WEEK_INTELLIGENCE', 'HISTORICAL_CONTEST_INTELLIGENCE'].includes(selectedReportType)) {
      return { label: 'Contest Report', cls: 'bg-brand-500/12 text-brand-700 dark:text-brand-300 border-brand-500/25' };
    }
    if (['WEEKLY_STUDENT_PERFORMANCE', 'STUDENT_PERFORMANCE', 'FIVE_WEEK_PERFORMANCE_TREND', 'BATCH_PERFORMANCE', 'PROBLEM_DIFFICULTY_INTELLIGENCE'].includes(selectedReportType)) {
      return { label: 'Performance', cls: 'bg-purple-500/12 text-purple-700 dark:text-purple-300 border-purple-500/25' };
    }
    if (['FACULTY_CONSOLIDATED', 'FACULTY_COORDINATOR_CONSOLIDATED', 'HOD_DEPARTMENT_INTELLIGENCE', 'DEPARTMENT_PERFORMANCE', 'WEEKLY_PERFORMANCE'].includes(selectedReportType)) {
      return { label: 'Consolidated', cls: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25' };
    }
    return { label: 'Executive', cls: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/25' };
  }, [selectedReportType]);
  const hasNonDefaultFilters = (isGlobalAccess && selectedCollege !== 'ALL') || selectedYear !== 'ALL' || selectedSessionId !== 'latest';

  const reportCards: any[] = [];

  return (
    <div className="w-full max-w-full overflow-x-hidden box-border space-y-4 sm:space-y-8 pt-0 pb-28 sm:pb-12 animate-fade-in">

      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl bg-[#111622] text-white p-3.5 sm:p-8 shadow-sm border border-white/[0.08]">

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-3.5 sm:gap-5">
          <div className="space-y-1.5 sm:space-y-3 max-w-2xl">

            <h1 className="text-xl sm:text-3xl md:text-4xl font-black tracking-tight uppercase">
              {['faculty', 'staff', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes((user?.role || '').trim().toLowerCase()) ? (
                <>
                  MY <span className="text-slate-300 font-bold">EXPORT SUITE</span>
                </>
              ) : (
                <>
                  Reports & <span className="text-slate-300 font-bold">Export Center</span>
                </>
              )}
            </h1>

            <p className="text-xs md:text-sm text-slate-300 font-medium sm:font-bold tracking-wide">
              {['faculty', 'staff', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes((user?.role || '').trim().toLowerCase())
                ? "Download individual formatted Excel workbooks and reports for your assigned students."
                : "Download individual formatted Excel workbooks, executive PDF summaries, and dispatch automated Sunday email reports to management"}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-row items-center gap-2.5 sm:gap-3 w-full md:w-auto shrink-0 pt-2 sm:pt-0">
            <button
              onClick={handleTriggerSync}
              className="flex items-center justify-center space-x-2 px-3.5 sm:px-5 py-2.5 min-h-[44px] bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white rounded-2xl text-xs font-bold shadow-lg shadow-emerald-600/30 transition-all transform active:scale-95 cursor-pointer w-full sm:w-auto shrink-0 touch-manipulation"
            >
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span className="truncate">Live Sync</span>
            </button>
            <button
              onClick={() => setShowCertModal(true)}
              className="flex items-center justify-center space-x-2 px-3.5 sm:px-5 py-2.5 min-h-[44px] bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-700 hover:to-brand-800 text-white rounded-2xl text-xs font-bold shadow-lg shadow-brand-600/25 transition-all transform active:scale-95 cursor-pointer w-full sm:w-auto shrink-0 touch-manipulation"
            >
              <Award className="w-4 h-4 shrink-0" />
              <span className="truncate">Merit Certificates</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Tab Navigation */}
      <div className="sticky top-14 sm:top-16 z-30 flex items-center gap-2 sm:gap-3 bg-white dark:bg-navy-950 p-1.5 sm:p-2 rounded-xl w-full sm:max-w-fit border border-slate-200 dark:border-white/[0.08] horizontal-pills-scroll mt-1 mb-3.5 sm:mt-2 sm:mb-8">
        <button
          onClick={() => startTransition(() => setActiveTab('reports'))}
          className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 px-3.5 sm:px-5 py-2.5 min-h-[44px] rounded-xl text-xs font-black transition-all cursor-pointer whitespace-nowrap touch-manipulation active-spring ${activeTab === 'reports'
            ? 'bg-gradient-to-r from-brand-600 to-brand-700 text-white shadow-md'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
        >
          <FileSpreadsheet className="w-4 h-4 shrink-0" />
          <span>Exports &amp; Hub</span>
        </button>

        <button
          onClick={() => startTransition(() => setActiveTab('email'))}
          className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 px-3.5 sm:px-5 py-2.5 min-h-[44px] rounded-xl text-xs font-black transition-all cursor-pointer whitespace-nowrap touch-manipulation active-spring ${activeTab === 'email' || activeTab === 'manual_email' || activeTab === 'auto_email'
            ? 'bg-gradient-to-r from-brand-600 to-brand-700 text-white shadow-md'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
        >
          <Mail className="w-4 h-4 shrink-0" />
          <span>Email Operations</span>
        </button>
      </div>



      {reportError && (
        <div role="alert" className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-rose-800 dark:text-rose-200 text-xs font-semibold">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>{reportError}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleGenerateUniversalReport()}
              className="px-3 h-8 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => setReportError(null)}
              aria-label="Dismiss error"
              className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-900/40 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {activeTab === 'email' || activeTab === 'manual_email' || activeTab === 'auto_email' ? (
        <React.Suspense fallback={<div className="p-12 text-center text-slate-400 animate-pulse">Loading email center...</div>}>
          <EmailDeliveryTab defaultSection="manual" />
        </React.Suspense>
      ) : (
        <>

          {/* Universal Institutional Reports Section — Mobile App Deck + Desktop Studio */}
          <div className={`p-3.5 sm:p-6 rounded-[26px] sm:rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-xl sm:shadow-2xl shadow-indigo-950/10 sm:shadow-indigo-950/20 space-y-3.5 sm:space-y-5 bg-white dark:bg-[#0b101e] relative mt-1 sm:mt-2 ${rptTypeOpen || rptCollegeOpen || rptYearOpen || rptScopeOpen || rptSessionOpen ? 'z-50' : 'z-10'}`}>
            <div className="flex items-center justify-between gap-2.5 border-b border-slate-200/80 dark:border-white/[0.08] pb-3 sm:pb-4">
              <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1">
                <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl sm:rounded-2xl bg-gradient-to-br from-brand-600 to-brand-700 text-white flex items-center justify-center shrink-0 shadow-md shadow-brand-600/25 border border-white/20">
                  <Layers className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-[13px] sm:text-base font-black text-slate-900 dark:text-white tracking-tight truncate">
                      Universal Reports
                    </h2>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[9px] sm:text-[10px] font-mono font-bold border border-emerald-400/30 whitespace-nowrap">
                      <span className="sm:hidden">LIVE</span>
                      <span className="hidden sm:inline">LIVE ENGINE</span>
                    </span>
                  </div>
                  <p className="text-[10.5px] sm:text-xs text-slate-500 dark:text-slate-400 font-medium truncate sm:whitespace-normal">
                    <span className="sm:hidden">Tap filters below to preview or export</span>
                    <span className="hidden sm:inline">Standardized export datasets for <span className="font-bold text-slate-700 dark:text-slate-200">Preview</span>, <span className="font-bold text-brand-600 dark:text-brand-400">Excel</span>, <span className="font-bold text-rose-600 dark:text-rose-400">PDF</span>, & <span className="font-bold text-indigo-600 dark:text-indigo-400">Word</span>.</span>
                  </p>
                </div>
              </div>
              {hasNonDefaultFilters && (
                <button
                  type="button"
                  onClick={() => {
                    if (isGlobalAccess) setSelectedCollege('ALL');
                    setSelectedYear('ALL');
                    setSelectedSessionId(availableSundays.find(s => s.is_latest)?.session_id || 'latest');
                  }}
                  className="sm:hidden shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-white/10 text-[10px] font-black active:scale-95 transition-all"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>

            {/* MOBILE APP STUDIO LAYOUT (< 640px): Tactile Native App Cards & 1-Tap Segmented Controls */}
            <div className="sm:hidden space-y-3">
              {/* 1. Featured Report Format Card */}
              <button
                type="button"
                onClick={() => { setRptTypeOpen(true); setRptCollegeOpen(false); setRptYearOpen(false); setRptScopeOpen(false); setRptSessionOpen(false); }}
                className="w-full flex items-center gap-3 p-3 rounded-2xl bg-gradient-to-br from-indigo-50/90 via-white to-slate-50/90 dark:from-indigo-950/35 dark:via-[#10182b] dark:to-[#0c1322] border border-indigo-200/80 dark:border-indigo-500/25 shadow-xs text-left active:scale-[0.985] transition-all touch-manipulation cursor-pointer"
              >
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-brand-600 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-brand-600/20">
                  <LayoutTemplate className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <span className="text-[9px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                      Report Format
                    </span>
                    <span className={`text-[9px] font-black uppercase tracking-wider px-1.5 py-0.2 rounded-md border ${currentReportCategoryTag.cls}`}>
                      {currentReportCategoryTag.label}
                    </span>
                  </div>
                  <div className="text-[13px] font-black text-slate-900 dark:text-white leading-snug truncate">
                    {currentReportLabel}
                  </div>
                </div>
                <div className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white dark:bg-white/[0.08] border border-slate-200/90 dark:border-white/10 text-[10px] font-black text-brand-600 dark:text-brand-300 shadow-2xs">
                  <span>Change</span>
                  <ChevronDown className="w-3 h-3" />
                </div>
              </button>

              {/* 2. Campus 1-Tap Segmented Bar (Global Access roles only) */}
              {isGlobalAccess && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Building2 className="w-3 h-3 text-brand-500" />
                      College Campus
                    </span>
                    <span className="text-[10px] font-bold text-brand-600 dark:text-brand-400">
                      {selectedCollege === 'ALL' ? 'NEC + NCT' : selectedCollege}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-slate-100/90 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.07]">
                    {([
                      { value: 'ALL' as const, label: 'All Campus' },
                      { value: 'NEC' as const, label: 'NEC' },
                      { value: 'NCT' as const, label: 'NCT' },
                    ]).map((opt) => {
                      const active = selectedCollege === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setSelectedCollege(opt.value)}
                          className={`min-h-[36px] rounded-xl text-[11px] font-black transition-all active:scale-95 touch-manipulation cursor-pointer ${active
                            ? 'bg-white dark:bg-brand-600 text-slate-900 dark:text-white shadow-sm border border-slate-200/80 dark:border-brand-500/50'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                            }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. Academic Year / Batch 1-Tap Quick Pills */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                    <GraduationCap className="w-3 h-3 text-indigo-500" />
                    Year / Batch
                  </span>
                  <span className="text-[10px] font-black text-indigo-600 dark:text-indigo-400">
                    {selectedYear === 'ALL' ? 'All Academic Years' : selectedYear === '1' ? '1st Year' : selectedYear === '2' ? '2nd Year' : selectedYear === '3' ? '3rd Year' : '4th Year'}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1 p-1 rounded-2xl bg-slate-100/90 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.07]">
                  {[
                    { value: 'ALL', label: 'All' },
                    { value: '1', label: 'I Yr' },
                    { value: '2', label: 'II Yr' },
                    { value: '3', label: 'III Yr' },
                    { value: '4', label: 'IV Yr' },
                  ].map((yr) => {
                    const active = selectedYear === yr.value;
                    return (
                      <button
                        key={yr.value}
                        type="button"
                        onClick={() => setSelectedYear(yr.value)}
                        className={`min-h-[36px] rounded-xl text-[11px] font-black transition-all active:scale-95 touch-manipulation cursor-pointer ${active
                          ? 'bg-gradient-to-br from-indigo-600 to-brand-600 text-white shadow-sm shadow-indigo-600/25'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                      >
                        {yr.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4. Grouped Settings Card: Department + Report Date */}
              <div className="rounded-2xl bg-slate-50/90 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] divide-y divide-slate-200/75 dark:divide-white/[0.06] overflow-hidden">
                {/* Row A: Department */}
                <div className="p-2.5 sm:p-3">
                  {(!isStaffUser || departments.length > 1) ? (
                    <div className="space-y-1">
                      <span className="block px-0.5 text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Department
                      </span>
                      <PremiumDepartmentSelect
                        selectedDept={effectiveDept}
                        onChange={setSelectedDept}
                        label=""
                        className="!w-full !rounded-xl"
                        showAllDepartments={!isHodUser && !isStaffUser}
                        useIdAsValue={false}
                      />
                    </div>
                  ) : (
                    <div className="flex items-center gap-2.5 py-0.5">
                      <div className="w-8 h-8 rounded-xl bg-purple-500/12 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0 border border-purple-500/20">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">Department</span>
                          <span className="text-[9px] font-black uppercase px-1.5 py-0.2 rounded bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300 border border-purple-200/80 dark:border-purple-700/60">
                            {effectiveDept === 'ALL' ? 'DEPT' : effectiveDept}
                          </span>
                        </div>
                        <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate mt-0.5" title={formatDepartmentName(effectiveDept)}>
                          {effectiveDept === 'ALL' ? 'Assigned Department' : formatDepartmentName(effectiveDept)}
                        </div>
                      </div>
                      <span className="text-[9px] font-black uppercase px-2 py-1 rounded-lg bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 shrink-0">
                        Assigned
                      </span>
                    </div>
                  )}
                </div>

                {/* Row B: Report Date / Snapshot */}
                <button
                  type="button"
                  onClick={() => { setRptSessionOpen(true); setRptCollegeOpen(false); setRptYearOpen(false); setRptTypeOpen(false); setRptScopeOpen(false); }}
                  className="w-full flex items-center gap-2.5 p-2.5 text-left hover:bg-slate-100/70 dark:hover:bg-white/[0.04] active:bg-slate-100 dark:active:bg-white/[0.06] transition-colors cursor-pointer touch-manipulation"
                >
                  <div className="w-8 h-8 rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0 border border-sky-500/20">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">
                        Report Date
                      </span>
                      <span className={`text-[9px] font-black uppercase px-1.5 py-0.2 rounded border ${isCurrentSessionBiweekly
                        ? 'bg-purple-100 text-purple-700 border-purple-300 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800'
                        : (currentSessionObj?.is_latest
                          ? 'bg-brand-100 text-brand-700 border-brand-300 dark:bg-brand-950/60 dark:text-brand-300 dark:border-brand-800'
                          : 'bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700')
                        }`}>
                        {isCurrentSessionBiweekly ? 'BIWEEKLY' : (currentSessionObj?.is_latest ? 'LATEST' : 'PAST')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                      <span className="text-xs font-black text-slate-900 dark:text-white shrink-0">
                        {currentSessionDateStr}
                      </span>
                      {currentSessionSubtitle && (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate">
                          - {currentSessionSubtitle}
                        </span>
                      )}
                    </div>
                  </div>
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              </div>
            </div>

            {/* DESKTOP / TABLET STUDIO GRID (>= 640px) */}
            <div className={`hidden sm:grid sm:grid-cols-2 ${isGlobalAccess ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-4 p-5 bg-slate-50 dark:bg-[#070b14] border border-slate-200 dark:border-white/[0.08] rounded-2xl shadow-inner items-start relative ${rptTypeOpen || rptCollegeOpen || rptYearOpen || rptSessionOpen ? 'z-[100]' : 'z-20'}`}>

              {/* 1. Report Type — Premium Dropdown with Custom Colored Badges */}
              <div className={`flex flex-col space-y-1.5 min-w-0 w-full relative transition-all ${rptTypeOpen ? 'z-[100]' : 'z-[10]'}`}>
                <span className="block text-xs font-black uppercase text-slate-600 dark:text-slate-400 tracking-wider truncate h-4 leading-4">
                  Report Type
                </span>
                <div className={`relative ${rptTypeOpen ? 'z-30' : 'z-10'}`}>
                  {(() => {
                    const rawCategories = [
                      {
                        title: 'A. CONTEST REPORTS',
                        titleColor: 'text-brand-600 dark:text-brand-400',
                        options: [
                          { value: 'FRIDAY_OFFICIAL_CONTEST', label: 'Friday Contest Result', dotColor: 'bg-indigo-500' },
                          { value: 'SATURDAY_BIWEEKLY_CONTEST', label: 'Saturday Biweekly Contest Result', dotColor: 'bg-purple-500' },
                          { value: 'SUNDAY_LIVE_CONTEST', label: 'Sunday Live Contest', dotColor: 'bg-sky-500' },
                          { value: 'WEEKLY_CONTEST_INTELLIGENCE', label: 'Weekly Contest Intelligence', dotColor: 'bg-blue-500' },
                          { value: 'CONTEST_ATTENDANCE_PARTICIPATION', label: 'Contest Attendance & Participation', dotColor: 'bg-emerald-500' },
                          { value: 'CONTEST_PERFORMANCE_RANKING', label: 'Contest Performance & Ranking', dotColor: 'bg-amber-500' },
                          { value: 'WEEK_ON_WEEK_INTELLIGENCE', label: 'Week-on-Week Intelligence', dotColor: 'bg-teal-500' },
                          { value: 'HISTORICAL_CONTEST_INTELLIGENCE', label: 'Historical Contest Intelligence', dotColor: 'bg-cyan-500' },
                        ]
                      },
                      {
                        title: 'B. PERFORMANCE REPORTS',
                        titleColor: 'text-purple-600 dark:text-purple-400',
                        options: [
                          { value: 'WEEKLY_STUDENT_PERFORMANCE', label: 'Weekly Student Performance', dotColor: 'bg-purple-500' },
                          { value: 'FIVE_WEEK_PERFORMANCE_TREND', label: 'Five-Week Performance Trend', dotColor: 'bg-indigo-500' },
                          { value: 'PROBLEM_DIFFICULTY_INTELLIGENCE', label: 'Problem Difficulty Intelligence', dotColor: 'bg-teal-500' },
                        ]
                      },
                      {
                        title: 'C. CONSOLIDATED REPORTS',
                        titleColor: 'text-amber-600 dark:text-amber-400',
                        options: [
                          { value: 'FACULTY_CONSOLIDATED', label: 'Faculty Consolidated Performance', dotColor: 'bg-amber-500' },
                          { value: 'FACULTY_COORDINATOR_CONSOLIDATED', label: 'Faculty Coordinator Consolidated', dotColor: 'bg-orange-500' },
                          { value: 'HOD_DEPARTMENT_INTELLIGENCE', label: 'HOD Department Intelligence', dotColor: 'bg-rose-500' },
                          { value: 'WEEKLY_PERFORMANCE', label: 'Coordinator Weekly Performance', dotColor: 'bg-cyan-500' },
                        ]
                      },
                      {
                        title: 'D. EXECUTIVE REPORTS',
                        titleColor: 'text-indigo-600 dark:text-indigo-400',
                        options: [
                          { value: 'PRINCIPAL_EXECUTIVE', label: 'Principal Executive Intelligence', dotColor: 'bg-blue-500' },
                          { value: 'MANAGEMENT_EXECUTIVE_SUMMARY', label: 'Management Executive Summary', dotColor: 'bg-slate-500' },
                          { value: '12TH_TNEA_CUTOFF_ANALYSIS', label: '12th TNEA Cutoff Intelligence', dotColor: 'bg-sky-500' },
                        ]
                      }
                    ];

                    const roleClean = (user?.role || '').trim().toLowerCase();
                    const isFaculty = ['staff', 'faculty', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes(roleClean);
                    const isHod = ['hod', 'head of department', 'head', 'department hod', 'department_hod'].includes(roleClean);
                    const isCoordinator = ['coordinator', 'academic coordinator', 'placement coordinator', 'placement_coordinator'].includes(roleClean);

                    const reportCategories = rawCategories.map(cat => {
                      if (cat.title === 'A. CONTEST REPORTS' || cat.title === 'B. PERFORMANCE REPORTS') return cat;
                      if (cat.title === 'C. CONSOLIDATED REPORTS') {
                        let allowedOptions = cat.options;
                        if (isFaculty) {
                          allowedOptions = allowedOptions.filter(o => o.value === 'FACULTY_CONSOLIDATED');
                        } else if (isCoordinator) {
                          allowedOptions = allowedOptions.filter(o => o.value === 'FACULTY_CONSOLIDATED' || o.value === 'FACULTY_COORDINATOR_CONSOLIDATED' || o.value === 'WEEKLY_PERFORMANCE' || o.value === 'HOD_DEPARTMENT_INTELLIGENCE');
                        } else if (isHod) {
                          allowedOptions = allowedOptions.filter(o => o.value === 'FACULTY_CONSOLIDATED' || o.value === 'HOD_DEPARTMENT_INTELLIGENCE' || o.value === 'WEEKLY_PERFORMANCE' || o.value === 'FACULTY_COORDINATOR_CONSOLIDATED');
                        }
                        return { ...cat, options: allowedOptions };
                      }
                      if (cat.title === 'D. EXECUTIVE REPORTS') {
                        if (isFaculty) return { ...cat, options: [] };
                        return cat;
                      }
                      return cat;
                    }).filter(cat => cat.options.length > 0);

                    const allOpts = reportCategories.flatMap(c => c.options);
                    const currentOpt = allOpts.find(o =>
                      o.value === selectedReportType ||
                      (selectedReportType === 'STUDENT_PERFORMANCE' && o.value === 'WEEKLY_STUDENT_PERFORMANCE') ||
                      (selectedReportType === 'COLLEGE_EXECUTIVE' && o.value === 'PRINCIPAL_EXECUTIVE') ||
                      (selectedReportType === 'DEPARTMENT_PERFORMANCE' && o.value === 'HOD_DEPARTMENT_INTELLIGENCE') ||
                      (selectedReportType === 'BATCH_PERFORMANCE' && o.value === 'FIVE_WEEK_PERFORMANCE_TREND')
                    ) || allOpts[0];

                    const categoryMeta: Record<string, { gradient: string; headerBg: string; iconBg: string; accentBar: string }> = {
                      'A. CONTEST REPORTS': {
                        gradient: 'from-brand-600 to-brand-700',
                        headerBg: 'bg-gradient-to-r from-brand-500/10 to-brand-500/5 border border-brand-500/20',
                        iconBg: 'bg-brand-500/15',
                        accentBar: 'bg-gradient-to-b from-brand-600 to-brand-700',
                      },
                      'B. PERFORMANCE REPORTS': {
                        gradient: 'from-brand-600 to-brand-700',
                        headerBg: 'bg-brand-50/70 dark:bg-brand-950/30 border border-brand-200 dark:border-brand-800',
                        iconBg: 'bg-brand-500/15',
                        accentBar: 'bg-brand-600',
                      },
                      'C. CONSOLIDATED REPORTS': {
                        gradient: 'from-amber-500 to-orange-500',
                        headerBg: 'bg-gradient-to-r from-amber-500/10 to-orange-500/5 border border-amber-500/20',
                        iconBg: 'bg-amber-500/15',
                        accentBar: 'bg-gradient-to-b from-amber-500 to-orange-500',
                      },
                      'D. EXECUTIVE REPORTS': {
                        gradient: 'from-indigo-500 to-sky-500',
                        headerBg: 'bg-gradient-to-r from-indigo-500/10 to-sky-500/5 border border-indigo-500/20',
                        iconBg: 'bg-indigo-500/15',
                        accentBar: 'bg-gradient-to-b from-indigo-500 to-sky-500',
                      },
                    };

                    const renderCategory = (cat: any) => {
                      const meta = categoryMeta[cat.title] || { gradient: 'from-brand-600 to-brand-700', headerBg: 'bg-slate-100/80 border border-slate-200', iconBg: 'bg-brand-500/10', accentBar: 'bg-brand-600' };
                      return (
                        <div key={cat.title} className="space-y-1.5">
                          {/* Category Header */}
                          <div className={`flex items-center gap-2.5 px-3 py-2 rounded-xl mb-2 ${meta.headerBg}`}>
                            <div className={`h-4 w-1 rounded-full ${meta.accentBar} shrink-0`} />
                            <span className={`text-[11px] font-black uppercase tracking-widest bg-gradient-to-r ${meta.gradient} bg-clip-text text-transparent`}>
                              {cat.title}
                            </span>
                          </div>
                          {/* Options */}
                          {cat.options.map((opt: any) => {
                            const isSelected = selectedReportType === opt.value ||
                              (selectedReportType === 'STUDENT_PERFORMANCE' && opt.value === 'WEEKLY_STUDENT_PERFORMANCE') ||
                              (selectedReportType === 'COLLEGE_EXECUTIVE' && opt.value === 'PRINCIPAL_EXECUTIVE') ||
                              (selectedReportType === 'DEPARTMENT_PERFORMANCE' && opt.value === 'HOD_DEPARTMENT_INTELLIGENCE');

                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => {
                                  setSelectedReportType(opt.value);
                                  setRptTypeOpen(false);
                                  setRptSearch('');
                                }}
                                className={`w-full flex items-center gap-2.5 pl-3 pr-3 py-2.5 rounded-xl text-left transition-all duration-150 group cursor-pointer relative ${isSelected
                                  ? 'bg-gradient-to-r from-brand-500/12 to-transparent border border-brand-400/40 dark:border-brand-500/40 shadow-sm'
                                  : 'border border-transparent hover:bg-slate-50/80 dark:hover:bg-white/[0.04] hover:border-slate-200/60 dark:hover:border-white/8'
                                  }`}
                              >
                                {/* Left accent strip */}
                                <div className={`absolute left-0 top-1/2 -translate-y-1/2 w-[3px] rounded-full transition-all duration-200 ${isSelected
                                  ? `h-[70%] bg-brand-500`
                                  : `h-0 ${opt.dotColor} opacity-0 group-hover:h-[50%] group-hover:opacity-60`
                                  }`} />
                                <span className={`text-[12.5px] truncate flex-1 leading-snug transition-all duration-150 pl-1 ${isSelected
                                  ? 'font-extrabold text-brand-700 dark:text-brand-300'
                                  : 'font-semibold text-slate-800 dark:text-slate-100 group-hover:text-slate-900 dark:group-hover:text-white'
                                  }`}>
                                  {opt.label}
                                </span>
                                {isSelected && (
                                  <div className="shrink-0 w-5 h-5 rounded-full bg-brand-500 flex items-center justify-center shadow-sm shadow-brand-500/30">
                                    <Check className="w-3 h-3 text-white" strokeWidth={3} />
                                  </div>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    };

                    return (
                      <>
                        {/* Trigger Button */}
                        <button
                          type="button"
                          onClick={() => { setRptTypeOpen(p => !p); setRptCollegeOpen(false); setRptYearOpen(false); setRptScopeOpen(false); setRptSessionOpen(false); }}
                          title={currentOpt ? currentOpt.label : selectedReportType}
                          className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 h-12 min-h-[48px] rounded-2xl bg-white dark:bg-navy-950 border-2 text-left transition-all duration-200 focus:outline-none cursor-pointer ${rptTypeOpen
                            ? 'border-brand-500 ring-4 ring-brand-500/15 shadow-lg shadow-brand-500/10'
                            : 'border-slate-200 dark:border-slate-700 hover:border-brand-400 dark:hover:border-brand-500 shadow-sm hover:shadow-md'
                            }`}
                        >
                          <div className={`p-1.5 rounded-xl transition-all duration-200 shrink-0 ${rptTypeOpen ? 'bg-brand-500 text-white' : 'bg-brand-500/10 text-brand-600 dark:text-brand-400'
                            }`}>
                            <LayoutTemplate className="w-4 h-4" />
                          </div>

                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate flex-1">
                            {currentOpt ? currentOpt.label : selectedReportType}
                          </span>
                          <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-300 shrink-0 ${rptTypeOpen ? 'rotate-180 text-brand-500' : ''}`} />
                        </button>

                        {/* Dropdown Panel */}
                        {rptTypeOpen && (
                          isMobile ? (
                            createPortal(
                              <div className="fixed inset-0 z-[99999] flex flex-col justify-end">
                                <div
                                  className="fixed inset-0 bg-slate-950/85 dark:bg-black/90 backdrop-blur-md transition-opacity"
                                  onClick={() => { setRptTypeOpen(false); setRptSearch(''); }}
                                />
                                <div className="relative z-10 w-full max-h-[85vh] flex flex-col bg-white dark:bg-[#0c1222] rounded-t-[28px] border-t border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-8">
                                  {/* Interactive Top Swipe Bar */}
                                  <SwipeHandle
                                    onClose={() => { setRptTypeOpen(false); setRptSearch(''); }}
                                    className="pt-2 pb-1 shrink-0"
                                    pillClassName="bg-slate-300 dark:bg-slate-700 hover:bg-slate-400"
                                  />

                                  {/* Header */}
                                  <div className="flex items-center justify-between px-5 py-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div className="w-7 h-7 rounded-xl bg-brand-500/15 border border-brand-400/30 flex items-center justify-center text-brand-500 shrink-0">
                                        <LayoutTemplate className="w-3.5 h-3.5" />
                                      </div>
                                      <span className="text-sm font-black text-slate-900 dark:text-white tracking-wide truncate">
                                        Select Report Type
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      <span className="text-[10px] font-bold text-brand-600 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/60 border border-brand-200 dark:border-brand-800 px-2 py-0.5 rounded-full">
                                        {allOpts.length} Reports
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => { setRptTypeOpen(false); setRptSearch(''); }}
                                        className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                      >
                                        <X className="w-4 h-4" />
                                      </button>
                                    </div>
                                  </div>

                                  {/* Search Bar */}
                                  <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-2 shrink-0">
                                    <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                    <input
                                      type="text"
                                      value={rptSearch}
                                      onChange={(e) => setRptSearch(e.target.value)}
                                      placeholder="Filter reports by name..."
                                      className="w-full bg-transparent text-xs text-slate-900 dark:text-white placeholder-slate-400 outline-none font-medium"
                                      autoFocus
                                    />
                                    {rptSearch && (
                                      <button
                                        type="button"
                                        onClick={() => setRptSearch('')}
                                        className="text-[10px] text-slate-500 hover:text-slate-900 dark:hover:text-white px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700"
                                      >
                                        Clear
                                      </button>
                                    )}
                                  </div>

                                  {/* Options Content */}
                                  {(() => {
                                    const displayedCategories = rptSearch.trim()
                                      ? reportCategories.map(cat => ({
                                        ...cat,
                                        options: cat.options.filter((opt: any) =>
                                          opt.label.toLowerCase().includes(rptSearch.toLowerCase()) ||
                                          opt.value.toLowerCase().includes(rptSearch.toLowerCase())
                                        )
                                      })).filter(cat => cat.options.length > 0)
                                      : reportCategories;

                                    return (
                                      <div className="flex-1 overflow-y-auto p-4 space-y-4">
                                        {displayedCategories.map(cat => (
                                          <div key={cat.title}>
                                            {renderCategory(cat)}
                                          </div>
                                        ))}
                                        {displayedCategories.length === 0 && (
                                          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                                            No reports found matching "{rptSearch}".
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })()}
                                </div>
                              </div>,
                              document.body
                            )
                          ) : (
                            createPortal(
                              <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-slate-950/85 dark:bg-black/90 backdrop-blur-md animate-in fade-in duration-150">
                                {/* Backdrop click to dismiss on desktop */}
                                <div
                                  className="fixed inset-0"
                                  onClick={() => { setRptTypeOpen(false); setRptSearch(''); }}
                                />
                                <div className="relative z-10 w-full max-w-3xl max-h-[85vh] flex flex-col bg-white dark:bg-[#0c1222] rounded-3xl border-2 border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
                                  {/* Dropdown header bar */}
                                  <div className="flex items-center justify-between px-5 py-3.5 bg-gradient-to-r from-[#111827] via-[#1e293b] to-[#111827] border-b border-brand-500/40 shrink-0">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div className="w-7 h-7 rounded-xl bg-brand-500/25 border border-brand-400/30 flex items-center justify-center shrink-0">
                                        <LayoutTemplate className="w-4 h-4 text-brand-300" />
                                      </div>
                                      <span className="text-sm font-black text-white tracking-wide truncate">Select Report Type</span>
                                    </div>
                                    <div className="flex items-center gap-2.5 shrink-0">
                                      <span className="text-[11px] font-bold text-white bg-brand-500/30 border border-brand-400/40 px-2.5 py-0.5 rounded-full shrink-0 whitespace-nowrap">
                                        {allOpts.length} Reports
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => { setRptTypeOpen(false); setRptSearch(''); }}
                                        className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                                        title="Close"
                                      >
                                        <X className="w-4 h-4" />
                                      </button>
                                    </div>
                                  </div>

                                  {/* Search Bar */}
                                  <div className="px-5 py-2.5 bg-slate-900/95 border-b border-slate-700/80 flex items-center gap-2.5 shrink-0">
                                    <Search className="w-4 h-4 text-slate-400 shrink-0" />
                                    <input
                                      type="text"
                                      value={rptSearch}
                                      onChange={(e) => setRptSearch(e.target.value)}
                                      placeholder="Search reports..."
                                      className="w-full bg-transparent text-xs text-white placeholder-slate-400 outline-none font-medium"
                                      autoFocus
                                    />
                                    {rptSearch && (
                                      <button
                                        type="button"
                                        onClick={() => setRptSearch('')}
                                        className="text-[10px] text-slate-300 hover:text-white px-2 py-0.5 rounded bg-white/10"
                                      >
                                        Clear
                                      </button>
                                    )}
                                  </div>

                                  {/* Two-column body on desktop with clean, guaranteed-height scroll */}
                                  {(() => {
                                    const displayedCategories = rptSearch.trim()
                                      ? reportCategories.map(cat => ({
                                        ...cat,
                                        options: cat.options.filter((opt: any) =>
                                          opt.label.toLowerCase().includes(rptSearch.toLowerCase()) ||
                                          opt.value.toLowerCase().includes(rptSearch.toLowerCase())
                                        )
                                      })).filter(cat => cat.options.length > 0)
                                      : reportCategories;

                                    return (
                                      <div
                                        className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-white dark:bg-[#0c1222] stylish-scrollbar"
                                        style={{
                                          maxHeight: 'calc(85vh - 120px)',
                                          scrollbarWidth: 'thin',
                                          scrollbarColor: '#6366f1 rgba(15, 23, 42, 0.2)'
                                        }}
                                      >
                                        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 divide-slate-100 dark:divide-slate-800">
                                          {/* LEFT: Contest Reports */}
                                          <div className="p-4 sm:p-5 bg-slate-50 dark:bg-[#0f172a] border-r-0 md:border-r border-slate-200/80 dark:border-slate-800">
                                            {displayedCategories.find(c => c.title === 'A. CONTEST REPORTS') &&
                                              renderCategory(displayedCategories.find(c => c.title === 'A. CONTEST REPORTS'))}
                                          </div>
                                          {/* RIGHT: Performance, Consolidated, Executive */}
                                          <div className="p-4 sm:p-5 bg-white dark:bg-[#0c1222] flex flex-col gap-y-4 pb-8">
                                            {displayedCategories.filter(c => c.title !== 'A. CONTEST REPORTS').map(cat => (
                                              <div key={cat.title}>
                                                {renderCategory(cat)}
                                              </div>
                                            ))}
                                            {displayedCategories.length === 0 && (
                                              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                                                No reports found matching "{rptSearch}".
                                              </div>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })()}
                                </div>
                              </div>,
                              document.body
                            )
                          )
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* College Campus — Admin & Management only (Matching Premium Pill Dropdown) */}
              {isGlobalAccess && (() => {
                const campusOptions = [
                  { value: 'ALL' as const, code: 'ALL', label: 'All Campuses', pillColor: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700' },
                  { value: 'NEC' as const, code: 'NEC', label: 'Nandha Engineering College (NEC)', pillColor: 'bg-indigo-100 text-indigo-700 border-indigo-300 dark:bg-indigo-900/60 dark:text-indigo-200 dark:border-indigo-700' },
                  { value: 'NCT' as const, code: 'NCT', label: 'Nandha College of Technology (NCT)', pillColor: 'bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-900/60 dark:text-emerald-200 dark:border-emerald-700' },
                ];
                const currentCampus = campusOptions.find(c => c.value === selectedCollege) || campusOptions[0];
                return (
                  <div className={`flex flex-col space-y-1.5 min-w-0 w-full relative transition-all ${rptCollegeOpen ? 'z-[100]' : 'z-[10]'}`}>
                    <span className="block text-xs font-black uppercase text-slate-600 dark:text-slate-400 tracking-wider truncate h-4 leading-4">College Campus</span>
                    <div className={`relative ${rptCollegeOpen ? 'z-30' : 'z-10'}`}>
                      <button
                        type="button"
                        onClick={() => { setRptCollegeOpen(p => !p); setRptTypeOpen(false); setRptYearOpen(false); setRptScopeOpen(false); setRptSessionOpen(false); }}
                        title={currentCampus.label}
                        className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 h-12 min-h-[48px] rounded-2xl bg-white dark:bg-navy-950 border-2 text-left transition-all duration-200 focus:outline-none cursor-pointer ${rptCollegeOpen
                          ? 'border-brand-500 ring-4 ring-brand-500/15 shadow-lg shadow-brand-500/10'
                          : 'border-slate-200 dark:border-slate-700 hover:border-brand-400 dark:hover:border-brand-500 shadow-sm hover:shadow-md'
                          }`}
                      >
                        <div className={`p-1.5 rounded-xl transition-all duration-200 shrink-0 ${rptCollegeOpen ? 'bg-brand-500 text-white' : 'bg-brand-500/10 text-brand-600 dark:text-brand-400'}`}>
                          <Building2 className="w-4 h-4" />
                        </div>
                        <span className={`text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 border ${currentCampus.pillColor}`}>
                          {currentCampus.code}
                        </span>
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate flex-1">
                          {currentCampus.label}
                        </span>
                        <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-300 shrink-0 ${rptCollegeOpen ? 'rotate-180 text-brand-500' : ''}`} />
                      </button>

                      {rptCollegeOpen && (
                        isMobile ? (
                          createPortal(
                            <div className="fixed inset-0 z-[99999] flex flex-col justify-end">
                              <div
                                className="fixed inset-0 bg-slate-950/85 dark:bg-black/90 backdrop-blur-md transition-opacity"
                                onClick={() => setRptCollegeOpen(false)}
                              />
                              <div className="relative z-10 w-full max-h-[75vh] flex flex-col bg-white dark:bg-slate-900 rounded-t-[28px] border-t border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-8">
                                <SwipeHandle
                                  onClose={() => setRptCollegeOpen(false)}
                                  className="pt-2 pb-1 shrink-0"
                                  pillClassName="bg-slate-300 dark:bg-slate-700 hover:bg-slate-400"
                                />
                                <div className="flex items-center justify-between px-5 py-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0">
                                  <div className="flex items-center gap-2.5">
                                    <div className="w-7 h-7 rounded-xl bg-brand-500/15 border border-brand-400/30 flex items-center justify-center text-brand-500">
                                      <Building2 className="w-3.5 h-3.5" />
                                    </div>
                                    <span className="text-sm font-black text-slate-900 dark:text-white tracking-wide">
                                      Select College Campus
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-[10px] font-bold text-brand-600 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/60 border border-brand-200 dark:border-brand-800 px-2 py-0.5 rounded-full">
                                      {campusOptions.length} Campuses
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setRptCollegeOpen(false)}
                                      className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                    >
                                      <X className="w-4 h-4" />
                                    </button>
                                  </div>
                                </div>
                                <div className="p-3.5 space-y-2 overflow-y-auto">
                                  {campusOptions.map(opt => {
                                    const isSelected = selectedCollege === opt.value;
                                    return (
                                      <button
                                        key={opt.value}
                                        type="button"
                                        onClick={() => { setSelectedCollege(opt.value); setRptCollegeOpen(false); }}
                                        className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl text-left transition-all active:scale-[0.98] ${isSelected
                                          ? 'bg-indigo-50 dark:bg-indigo-950/70 border-2 border-indigo-500/80 text-indigo-950 dark:text-indigo-200 shadow-xs'
                                          : 'bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 text-slate-800 dark:text-slate-200 active:bg-slate-100'
                                          }`}
                                      >
                                        <div className="flex items-center gap-3 min-w-0">
                                          <span className={`w-12 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md text-center shrink-0 border ${isSelected ? 'bg-indigo-600 text-white border-indigo-600' : opt.pillColor}`}>
                                            {opt.code}
                                          </span>
                                          <span className={`text-sm truncate ${isSelected ? 'font-black text-indigo-950 dark:text-white' : 'font-bold text-slate-800 dark:text-slate-200'}`}>
                                            {opt.label}
                                          </span>
                                        </div>
                                        {isSelected && (
                                          <div className="w-6 h-6 rounded-full bg-indigo-600 flex items-center justify-center text-white shrink-0 shadow-xs">
                                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                                          </div>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>,
                            document.body
                          )
                        ) : (
                          <>
                            <div
                              className="fixed inset-0 z-[190] bg-transparent"
                              onClick={() => setRptCollegeOpen(false)}
                            />
                            <div className="absolute z-[200] top-full left-0 right-0 mt-2 bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-700 rounded-3xl shadow-2xl max-h-64 overflow-y-auto p-2 space-y-1">
                              {campusOptions.map(opt => {
                                const isSelected = selectedCollege === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => { setSelectedCollege(opt.value); setRptCollegeOpen(false); }}
                                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-all cursor-pointer ${isSelected ? 'bg-indigo-600 text-white font-black shadow-md shadow-indigo-500/20' : 'hover:bg-slate-100 dark:hover:bg-navy-800'}`}
                                  >
                                    <span className={`w-12 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md text-center shrink-0 border ${isSelected ? 'bg-white/20 text-white border-white/30' : opt.pillColor}`}>{opt.code}</span>
                                    <span className={`text-xs truncate flex-1 ${isSelected ? 'font-black text-white' : 'font-semibold text-slate-700 dark:text-slate-200'}`}>{opt.label}</span>
                                    {isSelected && <Check className="w-4 h-4 text-white shrink-0" strokeWidth={3} />}
                                  </button>
                                );
                              })}
                            </div>
                          </>
                        )
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* 2. Department — Premium Dropdown for Admin/HOD, locked for single-dept Staff */}
              {(!isStaffUser || departments.length > 1) ? (
                <div className="flex flex-col min-w-0 w-full z-[10]">
                  <PremiumDepartmentSelect
                    selectedDept={effectiveDept}
                    onChange={setSelectedDept}
                    label="Department"
                    size="studio"
                    showAllDepartments={!isHodUser && !isStaffUser}
                    useIdAsValue={false}
                  />
                </div>
              ) : (
                <div className="flex flex-col space-y-1.5 min-w-0 w-full z-[10]">
                  <span className="block text-xs font-black uppercase text-slate-600 dark:text-slate-400 tracking-wider truncate h-4 leading-4">Department</span>
                  <div className="flex items-center gap-2.5 px-3.5 py-2.5 h-12 min-h-[48px] rounded-2xl bg-white dark:bg-navy-950 border-2 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold text-xs shadow-sm">
                    <div className="p-1.5 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-400 shrink-0">
                      <Building2 className="w-4 h-4" />
                    </div>
                    <span className="truncate flex-1" title={formatDepartmentName(effectiveDept)}>
                      {effectiveDept === 'ALL' ? 'Assigned Department' : effectiveDept}
                    </span>
                    <span className="ml-auto text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-brand-500/10 text-brand-600 dark:text-brand-400 shrink-0">Assigned</span>
                  </div>
                </div>
              )}

              {/* 3. Year / Batch — Premium Dropdown */}
              <div className={`flex flex-col space-y-1.5 min-w-0 w-full relative transition-all ${rptYearOpen ? 'z-[100]' : 'z-[10]'}`}>
                <span className="block text-xs font-black uppercase text-slate-600 dark:text-slate-400 tracking-wider truncate h-4 leading-4">Year / Batch</span>
                <div className={`relative ${rptYearOpen ? 'z-30' : 'z-10'}`}>
                  <button
                    type="button"
                    onClick={() => { setRptYearOpen(p => !p); setRptCollegeOpen(false); setRptTypeOpen(false); setRptScopeOpen(false); setRptSessionOpen(false); }}
                    title={selectedYear === 'ALL' ? 'All Academic Years' : selectedYear === '1' ? '1st Year' : selectedYear === '2' ? '2nd Year' : selectedYear === '3' ? '3rd Year' : '4th Year'}
                    className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 h-12 min-h-[48px] rounded-2xl bg-white dark:bg-navy-950 border-2 text-left transition-all duration-200 focus:outline-none cursor-pointer ${rptYearOpen
                      ? 'border-brand-500 ring-4 ring-brand-500/15 shadow-lg shadow-brand-500/10'
                      : 'border-slate-200 dark:border-slate-700 hover:border-brand-400 dark:hover:border-brand-500 shadow-sm hover:shadow-md'
                      }`}
                  >
                    <div className={`p-1.5 rounded-xl transition-all duration-200 shrink-0 ${rptYearOpen ? 'bg-brand-500 text-white' : 'bg-brand-500/10 text-brand-600 dark:text-brand-400'}`}>
                      <GraduationCap className="w-4 h-4" />
                    </div>
                    {selectedYear === 'ALL' ? (
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 border text-slate-700 bg-slate-100 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700">ALL</span>
                    ) : selectedYear === '2' ? (
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 border text-sky-700 bg-sky-100 border-sky-300 dark:bg-sky-900/60 dark:text-sky-200 dark:border-sky-700">II</span>
                    ) : selectedYear === '3' ? (
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 border text-violet-700 bg-violet-100 border-violet-300 dark:bg-violet-900/60 dark:text-violet-200 dark:border-violet-700">III</span>
                    ) : (
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 border text-amber-700 bg-amber-100 border-amber-300 dark:bg-amber-900/60 dark:text-amber-200 dark:border-amber-700">IV</span>
                    )}
                    <span className="text-xs font-bold text-slate-900 dark:text-white truncate flex-1">
                      {selectedYear === 'ALL' ? 'All Academic Years' : selectedYear === '1' ? '1st Year' : selectedYear === '2' ? '2nd Year' : selectedYear === '3' ? '3rd Year' : '4th Year'}
                    </span>
                    <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-300 shrink-0 ${rptYearOpen ? 'rotate-180 text-brand-500' : ''}`} />
                  </button>
                  {rptYearOpen && (
                    isMobile ? (
                      createPortal(
                        <div className="fixed inset-0 z-[99999] flex flex-col justify-end">
                          <div
                            className="fixed inset-0 bg-slate-950/85 dark:bg-black/90 backdrop-blur-md transition-opacity"
                            onClick={() => setRptYearOpen(false)}
                          />
                          <div className="relative z-10 w-full max-h-[75vh] flex flex-col bg-white dark:bg-slate-900 rounded-t-[28px] border-t border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-8">
                            {/* Interactive Top Swipe Bar */}
                            <SwipeHandle
                              onClose={() => setRptYearOpen(false)}
                              className="pt-2 pb-1 shrink-0"
                              pillClassName="bg-slate-300 dark:bg-slate-700 hover:bg-slate-400"
                            />
                            <div className="flex items-center justify-between px-5 py-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0">
                              <div className="flex items-center gap-2.5">
                                <div className="w-7 h-7 rounded-xl bg-brand-500/15 border border-brand-400/30 flex items-center justify-center text-brand-500">
                                  <GraduationCap className="w-3.5 h-3.5" />
                                </div>
                                <span className="text-sm font-black text-slate-900 dark:text-white tracking-wide">
                                  Select Year / Batch
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[10px] font-bold text-brand-600 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/60 border border-brand-200 dark:border-brand-800 px-2 py-0.5 rounded-full">
                                  4 Batches
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setRptYearOpen(false)}
                                  className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                            <div className="p-3.5 space-y-2 overflow-y-auto">
                              {[
                                { value: 'ALL', code: 'ALL', label: 'All Academic Years', pillColor: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700' },
                                { value: '1', code: '1st', label: '1st Year', pillColor: 'bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-900/60 dark:text-emerald-200 dark:border-emerald-700' },
                                { value: '2', code: '2nd', label: '2nd Year', pillColor: 'bg-sky-100 text-sky-700 border-sky-300 dark:bg-sky-900/60 dark:text-sky-200 dark:border-sky-700' },
                                { value: '3', code: '3rd', label: '3rd Year', pillColor: 'bg-violet-100 text-violet-700 border-violet-300 dark:bg-violet-900/60 dark:text-violet-200 dark:border-violet-700' },
                                { value: '4', code: '4th', label: '4th Year', pillColor: 'bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-900/60 dark:text-amber-200 dark:border-amber-700' },
                              ].map(opt => {
                                const isSelected = selectedYear === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => { setSelectedYear(opt.value); setRptYearOpen(false); }}
                                    className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl text-left transition-all active:scale-[0.98] ${isSelected
                                      ? 'bg-indigo-50 dark:bg-indigo-950/70 border-2 border-indigo-500/80 text-indigo-950 dark:text-indigo-200 shadow-xs'
                                      : 'bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 text-slate-800 dark:text-slate-200 active:bg-slate-100'
                                      }`}
                                  >
                                    <div className="flex items-center gap-3 min-w-0">
                                      <span className={`w-12 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md text-center shrink-0 border ${isSelected ? 'bg-indigo-600 text-white border-indigo-600' : opt.pillColor}`}>
                                        {opt.code}
                                      </span>
                                      <span className={`text-sm truncate ${isSelected ? 'font-black text-indigo-950 dark:text-white' : 'font-bold text-slate-800 dark:text-slate-200'}`}>
                                        {opt.label}
                                      </span>
                                    </div>
                                    {isSelected && (
                                      <div className="w-6 h-6 rounded-full bg-indigo-600 flex items-center justify-center text-white shrink-0 shadow-xs">
                                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                                      </div>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>,
                        document.body
                      )
                    ) : (
                      <>
                        <div
                          className="fixed inset-0 z-[190] bg-transparent"
                          onClick={() => setRptYearOpen(false)}
                        />
                        <div className="absolute z-[200] top-full left-0 right-0 mt-2 bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-700 rounded-3xl shadow-2xl max-h-64 overflow-y-auto p-2 space-y-1">
                          {[
                            { value: 'ALL', code: 'ALL', label: 'All Academic Years', pillColor: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700' },
                            { value: '1', code: '1st', label: '1st Year', pillColor: 'bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-900/60 dark:text-emerald-200 dark:border-emerald-700' },
                            { value: '2', code: '2nd', label: '2nd Year', pillColor: 'bg-sky-100 text-sky-700 border-sky-300 dark:bg-sky-900/60 dark:text-sky-200 dark:border-sky-700' },
                            { value: '3', code: '3rd', label: '3rd Year', pillColor: 'bg-violet-100 text-violet-700 border-violet-300 dark:bg-violet-900/60 dark:text-violet-200 dark:border-violet-700' },
                            { value: '4', code: '4th', label: '4th Year', pillColor: 'bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-900/60 dark:text-amber-200 dark:border-amber-700' },
                          ].map(opt => {
                            const isSelected = selectedYear === opt.value;
                            return (
                              <button key={opt.value} type="button"
                                onClick={() => { setSelectedYear(opt.value); setRptYearOpen(false); }}
                                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-all ${isSelected ? 'bg-indigo-600 text-white font-black shadow-md shadow-indigo-500/20' : 'hover:bg-slate-100 dark:hover:bg-navy-800'}`}
                              >
                                <span className={`w-12 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md text-center shrink-0 border ${isSelected ? 'bg-white/20 text-white border-white/30' : opt.pillColor}`}>{opt.code}</span>
                                <span className={`text-xs truncate flex-1 ${isSelected ? 'font-black text-white' : 'font-semibold text-slate-700 dark:text-slate-200'}`}>{opt.label}</span>
                                {isSelected && <Check className="w-4 h-4 text-white shrink-0" strokeWidth={3} />}
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )
                  )}
                </div>
              </div>

              {/* 4. Report Date / Snapshot — Premium Dropdown */}
              <div className={`flex flex-col space-y-1.5 min-w-0 w-full relative transition-all ${rptSessionOpen ? 'z-[100]' : 'z-[10]'}`}>
                <span className="block text-xs font-black uppercase text-slate-600 dark:text-slate-400 tracking-wider truncate h-4 leading-4">Report Date</span>
                <div className={`relative ${rptSessionOpen ? 'z-50' : 'z-10'}`}>
                  <button
                    type="button"
                    onClick={() => { setRptSessionOpen(p => !p); setRptCollegeOpen(false); setRptYearOpen(false); setRptTypeOpen(false); setRptScopeOpen(false); }}
                    className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 h-12 min-h-[48px] rounded-2xl bg-white dark:bg-navy-950 border-2 text-left transition-all duration-200 focus:outline-none cursor-pointer ${rptSessionOpen
                      ? 'border-brand-500 ring-4 ring-brand-500/15 shadow-lg shadow-brand-500/10'
                      : 'border-slate-200 dark:border-slate-700 hover:border-brand-400 dark:hover:border-brand-500 shadow-sm hover:shadow-md'
                      }`}
                  >
                    <div className={`p-1.5 rounded-xl transition-all duration-200 shrink-0 ${rptSessionOpen ? 'bg-brand-500 text-white' : 'bg-brand-500/10 text-brand-600 dark:text-brand-400'}`}>
                      <Clock className="w-4 h-4" />
                    </div>
                    {(() => {
                      const sel = availableSundays.find(s => s.session_id === selectedSessionId) || availableSundays[0];
                      if (!sel) return <span className="text-xs font-bold text-slate-900 dark:text-white truncate flex-1">Latest Date</span>;

                      const formatDate = (d: string) => {
                        if (d && d.includes('-')) {
                          const p = d.split('-');
                          if (p.length === 3) return `${p[2]}.${p[1]}.${p[0]}`;
                        }
                        if (d && d.includes('/')) {
                          return d.replace(/\//g, '.');
                        }
                        return d;
                      };

                      return (
                        <>
                          <span className={`text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 border ${sel.is_latest ? 'text-brand-700 bg-brand-100 border-brand-300' : 'text-slate-700 bg-slate-100 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'}`}>
                            {sel.is_latest ? 'LATEST' : 'PAST'}
                          </span>
                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate flex-1">
                            {formatDate(sel.date)}
                          </span>
                        </>
                      );
                    })()}
                    <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-300 shrink-0 ${rptSessionOpen ? 'rotate-180 text-brand-500' : ''}`} />
                  </button>
                  {rptSessionOpen && (
                    isMobile ? (
                      createPortal(
                        <div className="fixed inset-0 z-[99999] flex flex-col justify-end">
                          <div
                            className="fixed inset-0 bg-slate-950/85 dark:bg-black/90 backdrop-blur-md transition-opacity"
                            onClick={() => setRptSessionOpen(false)}
                          />
                          <div className="relative z-10 w-full max-h-[80vh] flex flex-col bg-white dark:bg-slate-900 rounded-t-[28px] border-t border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-8">
                            {/* Interactive Top Swipe Bar */}
                            <SwipeHandle
                              onClose={() => setRptSessionOpen(false)}
                              className="pt-2 pb-1 shrink-0"
                              pillClassName="bg-slate-300 dark:bg-slate-700 hover:bg-slate-400"
                            />
                            <div className="flex items-center justify-between px-5 py-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0">
                              <div className="flex items-center gap-2.5">
                                <div className="w-7 h-7 rounded-xl bg-brand-500/15 border border-brand-400/30 flex items-center justify-center text-brand-500">
                                  <Clock className="w-3.5 h-3.5" />
                                </div>
                                <span className="text-sm font-black text-slate-900 dark:text-white tracking-wide">
                                  Select Report Date / Session
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[10px] font-bold text-brand-600 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/60 border border-brand-200 dark:border-brand-800 px-2 py-0.5 rounded-full">
                                  {availableSundays.length} Sessions
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setRptSessionOpen(false)}
                                  className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                            <div className="p-3.5 space-y-2 overflow-y-auto">
                              {availableSundays.map(opt => {
                                const isSelected = selectedSessionId === opt.session_id;
                                const formatDate = (d: string) => {
                                  if (d && d.includes('-')) {
                                    const p = d.split('-');
                                    if (p.length === 3) return `${p[2]}.${p[1]}.${p[0]}`;
                                  }
                                  if (d && d.includes('/')) {
                                    return d.replace(/\//g, '.');
                                  }
                                  return d;
                                };
                                const isBiweekly = opt.contest_type === 'biweekly' || (opt.label && opt.label.toLowerCase().includes('biweekly'));
                                return (
                                  <button
                                    key={opt.session_id}
                                    type="button"
                                    onClick={() => { setSelectedSessionId(opt.session_id); setRptSessionOpen(false); }}
                                    className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl text-left transition-all active:scale-[0.98] ${isSelected
                                      ? 'bg-indigo-50 dark:bg-indigo-950/70 border-2 border-indigo-500/80 text-indigo-950 dark:text-indigo-200 shadow-xs'
                                      : 'bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 text-slate-800 dark:text-slate-200 active:bg-slate-100'
                                      }`}
                                  >
                                    <div className="flex items-center gap-3 min-w-0 flex-1">
                                      <span className={`w-16 text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md text-center shrink-0 border ${isSelected
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : (isBiweekly ? 'bg-purple-100 text-purple-700 border-purple-300 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800' : (opt.is_latest ? 'bg-brand-100 text-brand-700 border-brand-300 dark:bg-brand-950/60 dark:text-brand-300' : 'bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-700 dark:text-slate-200'))
                                        }`}>
                                        {isBiweekly ? 'BIWEEKLY' : (opt.is_latest ? 'LATEST' : 'PAST')}
                                      </span>
                                      <div className="flex flex-col min-w-0 flex-1">
                                        <span className={`text-sm truncate ${isSelected ? 'font-black text-indigo-950 dark:text-white' : 'font-bold text-slate-800 dark:text-slate-200'}`}>
                                          {formatDate(opt.date)}
                                        </span>
                                        <span className={`text-xs truncate ${isSelected ? 'text-indigo-600 dark:text-indigo-300 font-semibold' : 'text-slate-500 dark:text-slate-400 font-normal'}`}>
                                          {opt.label.split(' - ')[1] || opt.contest_name || opt.label}
                                        </span>
                                      </div>
                                    </div>
                                    {isSelected && (
                                      <div className="w-6 h-6 rounded-full bg-indigo-600 flex items-center justify-center text-white shrink-0 ml-2 shadow-xs">
                                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                                      </div>
                                    )}
                                  </button>
                                );
                              })}
                              {availableSundays.length === 0 && (
                                <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                                  <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand-500" />
                                  Loading available dates...
                                </div>
                              )}
                            </div>
                          </div>
                        </div>,
                        document.body
                      )
                    ) : (
                      <>
                        <div
                          className="fixed inset-0 z-[190] bg-transparent"
                          onClick={() => setRptSessionOpen(false)}
                        />
                        <div className="absolute z-[300] top-full left-0 right-0 mt-2 bg-white dark:bg-navy-950 border border-slate-200/90 dark:border-slate-700 rounded-3xl shadow-[0_25px_60px_-15px_rgba(0,0,0,0.3)] dark:shadow-[0_25px_60px_-15px_rgba(0,0,0,0.8)] max-h-[380px] overflow-y-auto p-2 space-y-1 custom-scrollbar">
                          {availableSundays.map(opt => {
                            const isSelected = selectedSessionId === opt.session_id;
                            const formatDate = (d: string) => {
                              if (d && d.includes('-')) {
                                const p = d.split('-');
                                if (p.length === 3) return `${p[2]}.${p[1]}.${p[0]}`;
                              }
                              if (d && d.includes('/')) {
                                return d.replace(/\//g, '.');
                              }
                              return d;
                            };
                            const isBiweekly = opt.contest_type === 'biweekly' || (opt.label && opt.label.toLowerCase().includes('biweekly'));
                            return (
                              <button key={opt.session_id} type="button"
                                onClick={() => { setSelectedSessionId(opt.session_id); setRptSessionOpen(false); }}
                                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left transition-all ${isSelected ? 'bg-indigo-600 text-white font-black shadow-md shadow-indigo-500/20' : 'hover:bg-slate-100 dark:hover:bg-navy-800'}`}
                              >
                                <span className={`w-16 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-md text-center shrink-0 border ${isSelected ? 'bg-white/20 text-white border-white/30' : (isBiweekly ? 'bg-purple-100 text-purple-700 border-purple-300 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800' : (opt.is_latest ? 'bg-brand-100 text-brand-700 border-brand-300 dark:bg-brand-950/60 dark:text-brand-300' : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'))}`}>
                                  {isBiweekly ? 'BIWEEKLY' : (opt.is_latest ? 'LATEST' : 'PAST')}
                                </span>
                                <div className={`flex flex-col flex-1 min-w-0 ${isSelected ? 'text-white' : 'text-slate-800 dark:text-slate-100'}`}>
                                  <span className={`text-xs truncate ${isSelected ? 'font-black' : 'font-bold'}`}>{formatDate(opt.date)}</span>
                                  <span className={`text-[11px] truncate ${isSelected ? 'text-white/90 font-bold' : 'text-slate-600 dark:text-slate-400 font-semibold'}`}>{opt.label.split(' - ')[1] || opt.contest_name || opt.label}</span>
                                </div>
                                {isSelected && <Check className="w-4 h-4 text-white shrink-0" strokeWidth={3} />}
                              </button>
                            );
                          })}
                          {availableSundays.length === 0 && (
                            <div className="px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                              <Loader2 className="w-4 h-4 animate-spin mx-auto mb-2 text-brand-500" />
                              Loading available dates...
                            </div>
                          )}
                        </div>
                      </>
                    )
                  )}
                </div>
              </div>

            </div>

            {/* Mobile Action Dock (< 640px): Active Scope + Hero Preview + 1-Tap Excel / PDF / Word */}
            <div className="sm:hidden space-y-2.5 pt-2 border-t border-slate-200/75 dark:border-white/[0.08]">
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-100/90 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.06] text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <span className="truncate">
                  {isGlobalAccess && selectedCollege !== 'ALL' && (
                    <><span className="font-black text-brand-600 dark:text-brand-400">{selectedCollege}</span> - </>
                  )}
                  <span className="font-black text-slate-900 dark:text-white">
                    {effectiveDept === 'ALL' ? 'All Depts' : effectiveDept}
                  </span>
                  {' | '}
                  <span className="font-black text-indigo-600 dark:text-indigo-400">
                    {selectedYear === 'ALL' ? 'All Batches' : `${selectedYear === '1' ? 'I' : selectedYear === '2' ? 'II' : selectedYear === '3' ? 'III' : 'IV'} Yr`}
                  </span>
                </span>
                <span className="shrink-0 text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400">
                  {currentSessionDateStr}
                </span>
              </div>

              <button
                type="button"
                onClick={() => handleGenerateUniversalReport()}
                onTouchStart={() => {
                  if (navigator.onLine) {
                    api.post('/reports/generate', {
                      report_type: selectedReportType,
                      college: selectedCollege,
                      department: effectiveDept,
                      year: selectedYear,
                      output_scope: selectedOutputScope,
                      filters: { session_id: selectedSessionId, college: selectedCollege }
                    }).catch(() => { });
                  }
                }}
                disabled={isGeneratingUniversal}
                className="w-full h-12 flex items-center justify-center gap-2 px-5 bg-gradient-to-r from-brand-600 via-indigo-600 to-brand-700 hover:from-brand-500 hover:to-brand-600 disabled:opacity-50 text-white font-black text-xs tracking-wide rounded-2xl shadow-lg shadow-brand-600/25 border border-white/15 transition-all active:scale-[0.98] cursor-pointer touch-manipulation"
              >
                <CheckCircle2 className={`w-4 h-4 text-brand-100 shrink-0 ${isGeneratingUniversal ? 'animate-spin' : ''}`} />
                <span>{isGeneratingUniversal ? 'Opening Preview...' : 'Generate & Preview Report'}</span>
              </button>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const q = getActiveFilterQueryParams();
                    downloadReportFile(`/reports/export-excel${q}`, buildReportFilename('xlsx'));
                  }}
                  className="flex flex-col items-center justify-center gap-0.5 py-2.5 px-2 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200/90 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 font-black active:scale-95 transition-all touch-manipulation cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 shrink-0" />
                  <span className="text-[11px] leading-tight">Excel</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const q = getActiveFilterQueryParams();
                    downloadReportFile(`/reports/export-pdf${q}`, buildReportFilename('pdf'));
                  }}
                  className="flex flex-col items-center justify-center gap-0.5 py-2.5 px-2 rounded-2xl bg-rose-50/90 dark:bg-rose-950/35 border border-rose-200/90 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 font-black active:scale-95 transition-all touch-manipulation cursor-pointer"
                >
                  <FileText className="w-4 h-4 shrink-0" />
                  <span className="text-[11px] leading-tight">PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const q = getActiveFilterQueryParams();
                    downloadReportFile(`/reports/export-word${q}`, buildReportFilename('docx'));
                  }}
                  className="flex flex-col items-center justify-center gap-0.5 py-2.5 px-2 rounded-2xl bg-blue-50/90 dark:bg-blue-950/35 border border-blue-200/90 dark:border-blue-800/60 text-blue-700 dark:text-blue-300 font-black active:scale-95 transition-all touch-manipulation cursor-pointer"
                >
                  <FileText className="w-4 h-4 shrink-0" />
                  <span className="text-[11px] leading-tight">Word</span>
                </button>
              </div>
            </div>

            {/* Desktop Action Bar Footer (>= 640px) */}
            <div className={`hidden sm:flex flex-col sm:flex-row items-center justify-between gap-3 pt-5 border-t border-slate-200/80 dark:border-white/10 relative ${moreFormatsOpen ? "z-[60]" : "z-10"}`}>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200/80 dark:border-white/10 text-xs text-slate-600 dark:text-slate-300 font-semibold truncate w-full sm:w-auto">
                <span className="text-[11px] sm:text-xs truncate">
                  Active Filter: {isGlobalAccess && selectedCollege !== 'ALL' && <><span className="font-bold text-brand-600 dark:text-brand-400">Campus: {selectedCollege}</span> - </>}<span className="font-bold text-slate-900 dark:text-white">{effectiveDept === 'ALL' ? 'All Departments' : effectiveDept}</span> - <span className="font-bold text-brand-600 dark:text-brand-400">{selectedYear === 'ALL' ? 'All Batches' : `${selectedYear === '1' ? 'I' : selectedYear === '2' ? 'II' : selectedYear === '3' ? 'III' : 'IV'} Year`}</span>
                </span>
              </div>

              <div className="flex items-center gap-2.5 w-full sm:w-auto flex-wrap">
                {/* 1. Direct Excel Download */}
                <button
                  type="button"
                  onClick={() => {
                    const q = getActiveFilterQueryParams();
                    downloadReportFile(`/reports/export-excel${q}`, buildReportFilename('xlsx'));
                  }}
                  className="flex-1 sm:flex-initial min-h-[44px] flex items-center justify-center space-x-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-black text-xs rounded-2xl shadow-md transition-all active:scale-95 cursor-pointer touch-manipulation"
                  title="Download Excel (.xlsx) with current active filters"
                >
                  <FileSpreadsheet className="w-4 h-4 shrink-0" />
                  <span>Download Excel</span>
                </button>

                {/* 2. More Export Options Dropdown (PDF & Word) */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setMoreFormatsOpen(!moreFormatsOpen)}
                    className={`min-h-[44px] flex items-center justify-center space-x-1.5 px-3.5 py-2.5 rounded-2xl border text-xs font-black transition-all active:scale-95 cursor-pointer touch-manipulation ${moreFormatsOpen
                      ? 'bg-slate-200 dark:bg-navy-700 text-slate-900 dark:text-white border-brand-500 ring-2 ring-brand-500/20'
                      : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-navy-700 hover:bg-slate-50 dark:hover:bg-navy-800'
                      } shadow-xs`}
                    title="More export options (PDF, Word)"
                    aria-label="More export options"
                  >
                    <span>More Options</span>
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${moreFormatsOpen ? 'rotate-180 text-brand-500' : ''}`} />
                  </button>

                  {/* Mobile Bottom Sheet Portal (< 640px) */}
                  {moreFormatsOpen && isMobile && typeof document !== 'undefined' && createPortal(
                    <div className="fixed inset-0 z-[99999] flex flex-col justify-end animate-fade-in">
                      <div
                        className="fixed inset-0 bg-slate-950/85 dark:bg-black/90 backdrop-blur-md transition-opacity"
                        onClick={() => setMoreFormatsOpen(false)}
                      />
                      <div className="relative z-10 w-full bg-white dark:bg-[#0c1222] rounded-t-[28px] border-t border-slate-200 dark:border-slate-800 shadow-2xl p-4 pb-8 space-y-3 animate-slide-up">
                        <SwipeHandle
                          onClose={() => setMoreFormatsOpen(false)}
                          className="pt-1 pb-1 shrink-0"
                          pillClassName="bg-slate-300 dark:bg-slate-700 hover:bg-slate-400"
                        />
                        <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                          <span className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                            Choose Export Format
                          </span>
                          <button
                            type="button"
                            onClick={() => setMoreFormatsOpen(false)}
                            className="p-1 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="space-y-2 pt-1">
                          {/* PDF Option */}
                          <button
                            type="button"
                            onClick={() => {
                              setMoreFormatsOpen(false);
                              const q = getActiveFilterQueryParams();
                              downloadReportFile(`/reports/export-pdf${q}`, buildReportFilename('pdf'));
                            }}
                            className="w-full flex items-center gap-3.5 p-3 rounded-2xl bg-white dark:bg-white/[0.04] border border-rose-200/80 dark:border-white/10 hover:border-rose-500/50 text-left transition-all active:scale-[0.98] cursor-pointer shadow-2xs"
                          >
                            <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 flex items-center justify-center shrink-0">
                              <FileText className="w-5 h-5" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-black text-slate-900 dark:text-white flex items-center justify-between">
                                <span>Download PDF</span>
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300 font-black border border-rose-200 dark:border-rose-800">PDF</span>
                              </div>
                              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-0.5">
                                Printable management summary document
                              </p>
                            </div>
                          </button>

                          {/* Word Option */}
                          <button
                            type="button"
                            onClick={() => {
                              setMoreFormatsOpen(false);
                              const q = getActiveFilterQueryParams();
                              downloadReportFile(`/reports/export-word${q}`, buildReportFilename('docx'));
                            }}
                            className="w-full flex items-center gap-3.5 p-3 rounded-2xl bg-white dark:bg-white/[0.04] border border-blue-200/80 dark:border-white/10 hover:border-blue-500/50 text-left transition-all active:scale-[0.98] cursor-pointer shadow-2xs"
                          >
                            <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 flex items-center justify-center shrink-0">
                              <FileText className="w-5 h-5" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-black text-slate-900 dark:text-white flex items-center justify-between">
                                <span>Download Word</span>
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 font-black border border-blue-200 dark:border-blue-800">DOCX</span>
                              </div>
                              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-0.5">
                                Fully editable Microsoft Word document
                              </p>
                            </div>
                          </button>
                        </div>
                      </div>
                    </div>,
                    document.body
                  )}

                  {/* Desktop Dropdown Floating Panel (>= 640px) */}
                  {moreFormatsOpen && !isMobile && (
                    <>
                      <div
                        className="fixed inset-0 z-[150] bg-transparent"
                        onClick={() => setMoreFormatsOpen(false)}
                      />
                      <div className="absolute right-0 top-full mt-2 z-[200] w-72 p-2 bg-white dark:bg-[#0c1222] rounded-2xl border-2 border-slate-200 dark:border-slate-700 shadow-2xl space-y-1 animate-in fade-in slide-in-from-top-2 duration-150">
                        <div className="px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 border-b border-slate-100 dark:border-slate-800">
                          Additional Export Formats
                        </div>

                        {/* Download PDF */}
                        <button
                          type="button"
                          onClick={() => {
                            setMoreFormatsOpen(false);
                            const q = getActiveFilterQueryParams();
                            downloadReportFile(`/reports/export-pdf${q}`, buildReportFilename('pdf'));
                          }}
                          className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/40 text-left transition-all cursor-pointer group active:scale-[0.98]"
                        >
                          <div className="w-8 h-8 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-black text-slate-900 dark:text-white group-hover:text-rose-600 dark:group-hover:text-rose-400 flex items-center justify-between">
                              <span>Download PDF</span>
                              <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300 font-black">PDF</span>
                            </div>
                            <div className="text-[10px] font-medium text-slate-700 dark:text-slate-300 truncate mt-0.5">
                              Printable Management Summary
                            </div>
                          </div>
                        </button>

                        {/* Download Word */}
                        <button
                          type="button"
                          onClick={() => {
                            setMoreFormatsOpen(false);
                            const q = getActiveFilterQueryParams();
                            downloadReportFile(`/reports/export-word${q}`, buildReportFilename('docx'));
                          }}
                          className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-blue-50 dark:hover:bg-blue-950/40 text-left transition-all cursor-pointer group active:scale-[0.98]"
                        >
                          <div className="w-8 h-8 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-black text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 flex items-center justify-between">
                              <span>Download Word</span>
                              <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 font-black">DOCX</span>
                            </div>
                            <div className="text-[10px] font-medium text-slate-700 dark:text-slate-300 truncate mt-0.5">
                              Editable Word Document
                            </div>
                          </div>
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* 3. Generate Interactive Preview */}
                <button
                  type="button"
                  onClick={() => handleGenerateUniversalReport()}
                  onTouchStart={() => {
                    if (navigator.onLine) {
                      api.post('/reports/generate', {
                        report_type: selectedReportType,
                        college: selectedCollege,
                        department: effectiveDept,
                        year: selectedYear,
                        output_scope: selectedOutputScope,
                        filters: { session_id: selectedSessionId, college: selectedCollege }
                      }).catch(() => { });
                    }
                  }}
                  disabled={isGeneratingUniversal}
                  className="w-full sm:w-auto min-h-[44px] flex items-center justify-center space-x-2.5 px-6 py-2.5 bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-500 hover:to-brand-600 disabled:opacity-50 text-white font-black text-xs sm:text-sm tracking-wide rounded-2xl shadow-xl shadow-brand-600/25 hover:shadow-brand-600/40 border border-brand-400/30 transition-all active:scale-95 cursor-pointer touch-manipulation group"
                >
                  <CheckCircle2 className={`w-4 h-4 text-brand-200 group-hover:rotate-12 transition-transform shrink-0 ${isGeneratingUniversal ? 'animate-spin' : ''}`} />
                  <span className="font-sans font-black">{isGeneratingUniversal ? 'Opening Preview...' : 'Generate Preview'}</span>
                </button>
              </div>
            </div>
          </div>



          {/* Universal Report Previewer */}
          {activeUniversalPreviewId && (
            <React.Suspense fallback={<div className="p-12 text-center text-slate-400 animate-pulse">Loading report preview...</div>}>
              <ReportPreview
                reportId={activeUniversalPreviewId}
                initialData={activeUniversalPreviewData}
                onClose={() => {
                  setActiveUniversalPreviewId(null);
                  setActiveUniversalPreviewData(null);
                }}
              />
            </React.Suspense>
          )}

          {/* Certificate Management Modal */}
          {showCertModal && (
            <React.Suspense fallback={null}>
              <CertificateManagementModal
                isOpen={showCertModal}
                onClose={() => setShowCertModal(false)}
              />
            </React.Suspense>
          )}

          {/* Sync Status Modal */}
          {showSyncModal && (
            <React.Suspense fallback={null}>
              <SyncStatusModal
                isOpen={showSyncModal}
                onClose={() => setShowSyncModal(false)}
              />
            </React.Suspense>
          )}

          {/* Premium Floating Center Confirmation Modal */}
          {deleteModalItem && (
            <ConfirmDeleteModal
              isOpen={!!deleteModalItem}
              item={deleteModalItem}
              isDeleting={isDeletingSnapshot}
              errorMessage={deleteError}
              onConfirm={executeDeleteHodSnapshot}
              onCancel={() => {
                if (!isDeletingSnapshot) {
                  setDeleteModalItem(null);
                  setDeleteError(null);
                }
              }}
              onRetry={executeDeleteHodSnapshot}
            />
          )}

          {/* Floating Success / Status Toast */}
          {toastMessage && (
            <div className="fixed top-[calc(env(safe-area-inset-top,0px)+3.85rem)] sm:top-[4.25rem] left-4 right-4 sm:left-auto sm:right-6 z-[10000] animate-slide-down-fade">
              <div className="px-4 py-2.5 sm:px-5 sm:py-3 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200/90 dark:border-slate-700/80 text-slate-800 dark:text-white text-xs font-bold shadow-xl shadow-slate-900/10 dark:shadow-2xl flex items-center justify-between space-x-3 w-full sm:w-auto max-w-md mx-auto ring-1 ring-slate-900/5 dark:ring-white/10">
                <div className="flex items-center space-x-2.5 min-w-0">
                  <span className="truncate">{toastMessage}</span>
                </div>
                <button
                  onClick={() => setToastMessage(null)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-white p-1 rounded-full transition-colors shrink-0 cursor-pointer"
                  aria-label="Dismiss toast"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          <ExportStatus
            state={downloadState}
            onClose={() => setDownloadState(null)}
          />
        </>
      )}

    </div>
  );
};

