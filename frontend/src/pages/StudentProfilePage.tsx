// million-ignore
import React, { useState, useEffect, useCallback, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ExternalLink, Award, Lightbulb, RefreshCw, FileText, Edit3, Trash2, X, BarChart2, Activity, BookOpen, Target, CheckCircle2, AlertCircle, MoreVertical, PieChart as LucidePieChart, Share2, ChevronRight } from 'lucide-react';
import { triggerHaptic } from '../utils/haptics';
import { formatContestRating } from '../utils/ratingUtils';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip, Legend } from 'recharts';
import api, { clearApiCache } from '../services/api';
import { SkillRadarChart } from '../components/SkillRadarChart';
import { DownloadState } from '../services/download/downloadTypes';
import { ExportStatus } from '../components/ExportStatus';
import { deriveYearLevelFromRegNo, formatDepartmentCode, deriveDepartmentFromRegNo } from '../utils/filterUtils';

import { StudentPlacementAndContestOverview } from '../components/StudentPlacementAndContestOverview';
import { StudentEditOverlay } from '../components/StudentEditOverlay';
const StudentAuditModal = React.lazy(() => import('../components/StudentAuditModal').then(m => ({ default: m.StudentAuditModal })));
const IndividualAnalyticsDashboard = React.lazy(() => import('../components/analytics/IndividualAnalyticsDashboard').then(m => ({ default: m.IndividualAnalyticsDashboard })));
const ContestAnalyticsView = React.lazy(() => import('../components/analytics/ContestAnalyticsView').then(m => ({ default: m.ContestAnalyticsView })));
const ActivityAnalyticsView = React.lazy(() => import('../components/analytics/ActivityAnalyticsView').then(m => ({ default: m.ActivityAnalyticsView })));
const ReportsAnalyticsView = React.lazy(() => import('../components/analytics/ReportsAnalyticsView').then(m => ({ default: m.ReportsAnalyticsView })));

interface StudentProfilePageProps {
  student: any;
  onBack: () => void;
}

import { useNotification } from '../context/NotificationContext';
import { useAuth } from '../context/AuthContext';
import { useEscapeKey } from '../hooks/useEscapeKey';
// triggerDownload used by downloadManager internally
import { downloadManager } from '../services/download/downloadManager';

type TabId = 'overview' | 'analytics' | 'contests' | 'activity' | 'reports';

export const StudentProfilePage: React.FC<StudentProfilePageProps> = ({ student, onBack }) => {
  const { notify, confirmAction } = useNotification();
  const { user, isAuthenticated } = useAuth();
  const isSuperAdmin = user?.role?.toLowerCase() === 'super admin' || user?.role?.toLowerCase() === 'admin' || user?.role?.toLowerCase() === 'administrator';
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [detail, setDetail] = useState<any>(student);
  const [insights, setInsights] = useState<any>(null);
  const [insightsLoaded, setInsightsLoaded] = useState(false);
  const [isLiveFetching, setIsLiveFetching] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [liveFetchError, setLiveFetchError] = useState<string | null>(null);
  const [showEditOverlay, setShowEditOverlay] = useState(false);
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  useEscapeKey(() => {
    if (showMobileMenu) {
      setShowMobileMenu(false);
    } else if (onBack) {
      onBack();
    }
  }, Boolean(showMobileMenu || onBack));
  const [isChartsReady, setIsChartsReady] = useState(false);

  const [isPending, startTransition] = useTransition();

  const resolveTargetId = () => {
    return (
      detail?.id ||
      detail?.student_id ||
      detail?.reg_no ||
      detail?.register_no ||
      detail?.register_number ||
      student?.id ||
      student?.student_id ||
      student?.reg_no ||
      student?.register_no ||
      student?.register_number ||
      null
    );
  };

  const resolveLeetCodeUsername = () => {
    return (
      detail?.username ||
      detail?.leetcode_username ||
      detail?.leetcode_handle ||
      detail?.handle ||
      detail?.canonical_username ||
      student?.username ||
      student?.leetcode_username ||
      student?.leetcode_handle ||
      student?.handle ||
      student?.canonical_username ||
      ''
    ).trim();
  };

  const resolveLeetCodeUrl = (): string | null => {
    const rawUrl = (
      detail?.leetcode_url ||
      detail?.profile_url ||
      detail?.url ||
      student?.leetcode_url ||
      student?.profile_url ||
      student?.url ||
      ''
    ).trim();

    if (rawUrl) {
      if (/^https?:\/\/(www\.)?leetcode\.com\//i.test(rawUrl)) {
        return rawUrl;
      }
      if (/^(www\.)?leetcode\.com\//i.test(rawUrl)) {
        return `https://${rawUrl.replace(/^(www\.)?/, '')}`;
      }
      if (rawUrl.startsWith('@')) {
        const cleanName = rawUrl.substring(1).trim();
        if (cleanName) return `https://leetcode.com/u/${encodeURIComponent(cleanName)}/`;
      }
    }

    const u = resolveLeetCodeUsername().replace(/^@/, '').trim();
    if (u) {
      if (/^https?:\/\/(www\.)?leetcode\.com\//i.test(u)) {
        return u;
      }
      if (/^(www\.)?leetcode\.com\//i.test(u)) {
        return `https://${u.replace(/^(www\.)?/, '')}`;
      }
      const extractedMatch = u.match(/(?:leetcode\.com\/(?:u\/)?)?([a-zA-Z0-9_-]+)/i);
      const cleanHandle = extractedMatch ? extractedMatch[1] : u;
      if (cleanHandle) {
        return `https://leetcode.com/u/${encodeURIComponent(cleanHandle)}/`;
      }
    }

    return null;
  };

  useEffect(() => {
    if (student) {
      setDetail(student);
    }
    const targetId = resolveTargetId();
    if (targetId) {
      fetchStudentDetail();
    }

    const handleStudentUpdated = (e: any) => {
      const updated = e.detail;
      const tId = resolveTargetId();
      if (updated && (String(updated.id) === String(tId) || (updated.reg_no && String(updated.reg_no).toUpperCase() === String(tId).toUpperCase()))) {
        setDetail((prev: any) => (prev ? { ...prev, ...updated } : updated));
        fetchStudentDetail();
      }
    };
    window.addEventListener('student_updated', handleStudentUpdated);

    // Defer heavy chart rendering to prevent modal opening scroll lag
    const timer = setTimeout(() => setIsChartsReady(true), 350);

    const handlePull = () => {
      clearApiCache();
      fetchStudentDetail();
    };
    window.addEventListener('pull_to_refresh', handlePull);

    return () => {
      window.removeEventListener('student_updated', handleStudentUpdated);
      window.removeEventListener('pull_to_refresh', handlePull);
      clearTimeout(timer);
    };
  }, [student]);

  const fetchStudentDetail = async () => {
    const targetId = resolveTargetId();
    if (!targetId) return;
    try {
      // 1. Fetch fast student details immediately to unblock UI (always bypass SWR cache for latest values)
      const stRes = await api.get(`/students/${encodeURIComponent(targetId)}`, {
        params: { _t: Date.now() },
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (stRes.data) {
        setDetail(stRes.data);
      }

      // 2. Fetch heavy AI insights in the background without blocking the modal
      api.get(`/analytics/compare-students?ids=${encodeURIComponent(targetId)}`)
        .then(insRes => {
          if (insRes.data && insRes.data.length > 0) {
            setInsights(insRes.data[0].insights);
          }
          setInsightsLoaded(true);
        })
        .catch(err => {
          console.warn("Failed to load background insights:", err);
          setInsightsLoaded(true);
        });
    } catch (err) {
      console.error("Failed to load student detail:", err);
    }
  };

  const [downloadingCert, setDownloadingCert] = useState(false);
  const [downloadingForensic, setDownloadingForensic] = useState(false);
  const [downloadState, setDownloadState] = useState<DownloadState | null>(null);

  // 1. LEETCODE — resolved URL for <a> tag (native navigation, no popup blocker)
  const leetCodeUrl = resolveLeetCodeUrl();

  // 2. EDIT BUTTON HANDLER
  const handleDeleteStudent = async () => {
    const targetId = resolveTargetId();
    if (!targetId) return;

    const confirmed = await confirmAction({
      title: 'Delete Student',
      message: `Are you sure you want to permanently delete this student record? This action cannot be undone.`,
      variant: 'danger',
      confirmLabel: 'Delete Student'
    });

    if (confirmed) {
      setIsDeleting(true);
      try {
        await api.post('/students/bulk-delete', { student_ids: [targetId], soft_delete: false });
        notify.success('Student Deleted', 'Student record has been permanently deleted from the database.', { category: 'STUDENT PROFILE' });
        onBack(); // Close modal
      } catch (err: any) {
        notify.error('Delete Failed', err.response?.data?.detail || 'Failed to delete student.', { category: 'STUDENT PROFILE' });
      } finally {
        setIsDeleting(false);
      }
    }
  };

  // 2. EDIT BUTTON HANDLER
  const handleOpenEditModal = () => {
    setShowEditOverlay(true);
  };


  // 4. CERTIFICATE BUTTON HANDLER
  const handleGenerateCert = async () => {
    const targetId = resolveTargetId();
    if (!targetId || downloadingCert) {
      if (!targetId) notify.error('Certificate Error', 'No valid student identifier found.', { category: 'CERTIFICATE ENGINE' });
      return;
    }
    setDownloadingCert(true);
    const certStudentLabel = detail?.name || student?.name || 'Student';
    notify.info('Generating Certificate', `Creating official performance certificate PDF for ${certStudentLabel}...`, { category: 'CERTIFICATE ENGINE' });
    try {
      const cleanReg = (detail?.reg_no || student?.reg_no || '').replace(/[^A-Za-z0-9]+/g, '').toUpperCase();
      const res = await api.post('/certificates/generate', {
        student_id: targetId,
        register_no: cleanReg || targetId,
        cert_type: "Top Performer"
      });
      const certId = res.data?.verification_id || `CERT-${cleanReg}-EXCELLENCE`;
      const filename = `Certificate_${cleanReg || certId}.pdf`;

      const dlResult = await downloadManager.download({
        endpoint: `/certificates/${encodeURIComponent(certId)}/download-pdf`,
        filename,
        mimeType: 'application/pdf',
      });
      if (dlResult.success) {
        notify.success('Certificate Downloaded', `Certificate ${filename} generated successfully.`, { category: 'CERTIFICATE ENGINE' });
      } else {
        notify.error('Certificate Error', dlResult.error || 'Failed to generate certificate.', { category: 'CERTIFICATE ENGINE' });
      }
    } catch (err: any) {
      console.error("Certificate error:", err);
      notify.error('Certificate Error', err.response?.data?.detail || err.message || "Failed to generate certificate.", { category: 'CERTIFICATE ENGINE' });
    } finally {
      setDownloadingCert(false);
    }
  };

  // FORENSIC PDF EXPORT
  const handleDownloadForensicCert = async (sessionIdParam?: number | string | null) => {
    const targetId = resolveTargetId();
    if (!targetId || downloadingForensic) {
      if (!targetId) notify.error('Forensic Error', 'No valid student identifier found.', { category: 'FORENSIC AUDIT' });
      return;
    }
    setDownloadingForensic(true);
    notify.dismissCategory('FORENSIC AUDIT');
    try {
      const cleanReg = (detail?.reg_no || student?.reg_no || '').replace(/[^A-Za-z0-9]+/g, '').toUpperCase();
      const reportTargetId = cleanReg ? `CERT-${cleanReg}-FORENSIC` : `CERT-${targetId}-FORENSIC`;
      const filename = `Forensic_Audit_Report_${reportTargetId}.pdf`;

      const queryParams = new URLSearchParams();
      if (cleanReg) queryParams.set('reg', cleanReg);
      if (targetId) queryParams.set('student_id', String(targetId));
      if (sessionIdParam) queryParams.set('session_id', String(sessionIdParam));
      const queryStr = queryParams.toString() ? `?${queryParams.toString()}` : '';

      const downloadEndpoint = `/certificates/${encodeURIComponent(reportTargetId)}/download-forensic-pdf${queryStr}`;

      const dlResult = await downloadManager.download({
        endpoint: downloadEndpoint,
        filename,
        mimeType: 'application/pdf',
        onStateChange: (state) => setDownloadState(state)
      });
      if (!dlResult.success) {
        notify.error('Forensic Error', dlResult.error || 'Failed to download report.', { category: 'FORENSIC AUDIT' });
      }
    } catch (err: any) {
      console.error("Forensic report error:", err);
      notify.error('Forensic Error', 'Failed to download Official LeetCode Contest Forensic Verification Audit Report.', { category: 'FORENSIC AUDIT' });
    } finally {
      setDownloadingForensic(false);
    }
  };

  // 3. SYNC BUTTON HANDLER
  const handleLiveFetch = useCallback(async () => {
    const targetId = resolveTargetId();
    if (!targetId || isLiveFetching) {
      if (!targetId) notify.error('Sync Error', 'No valid student record ID found.', { category: 'LIVE SYNC' });
      return;
    }
    triggerHaptic('medium');
    setIsLiveFetching(true);
    setSyncSuccess(false);
    setLiveFetchError(null);
    const syncStudentLabel = detail?.name || student?.name || 'Student';
    notify.info('Live Sync Started', `Fetching latest LeetCode data for ${syncStudentLabel}...`, { category: 'LIVE SYNC' });
    try {
      await api.post(`/sync/student/${targetId}`);
      const refreshed = await api.get(`/students/${encodeURIComponent(targetId)}`);
      setDetail(refreshed.data);
      setSyncSuccess(true);
      window.dispatchEvent(new CustomEvent("student_synced", { detail: { studentId: targetId } }));
      window.dispatchEvent(new Event("refresh_dashboard_summary"));
      triggerHaptic('success');
      notify.success('Sync Complete', `${syncStudentLabel}'s LeetCode data synced successfully.`, { category: 'LIVE SYNC' });
      setTimeout(() => setSyncSuccess(false), 3000);
    } catch (err: any) {
      console.error("Live fetch error:", err);
      const status = err.response?.status;
      let errMsg = "Failed to fetch live statistics from LeetCode.";
      if (status === 401) errMsg = "Session expired. Please log in again to sync.";
      else if (status === 403) errMsg = "Access denied. Insufficient permissions to trigger student sync.";
      else if (status === 404) errMsg = "Student record or LeetCode profile not found.";
      else if (status === 429) errMsg = "LeetCode rate-limit reached. Please try again in a few moments.";
      else if (err.response?.data?.detail) errMsg = err.response.data.detail;
      else if (err.message) errMsg = err.message;
      triggerHaptic('error');
      setLiveFetchError(errMsg);
      notify.error('Sync Failed', errMsg, { category: 'LIVE SYNC' });
    } finally {
      setIsLiveFetching(false);
    }
  }, [isLiveFetching]);

  // 6. DELETE BUTTON HANDLER
  const handleDelete = async () => {
    const targetId = resolveTargetId();
    if (!targetId || isDeleting) return;
    const targetName = detail?.name || student?.name || 'Student';
    const targetReg = detail?.reg_no || student?.reg_no || '';

    const confirmed = await confirmAction({
      title: 'Deactivate Student Record?',
      message: `Are you sure you want to deactivate the student record for "${targetName}" (${targetReg})?`,
      confirmLabel: 'Deactivate Record',
      category: 'STUDENT PROFILE',
      variant: 'danger',
    });
    if (!confirmed) return;

    setIsDeleting(true);
    try {
      await api.delete(`/students/${encodeURIComponent(targetId)}?soft_delete=true`);
      notify.success('Student Deactivated', `Student "${targetName}" (${targetReg}) deactivated successfully.`, { category: 'STUDENT PROFILE' });
      window.dispatchEvent(new Event('refresh_dashboard_summary'));
      onBack();
    } catch (err: any) {
      const status = err.response?.status;
      let errMsg = 'Failed to deactivate student record.';
      if (status === 401) errMsg = 'Authentication required. Session may have expired.';
      else if (status === 403) errMsg = 'Permission denied. Only authorized staff or administrators can delete records.';
      else if (status === 404) errMsg = 'Student record not found or already deactivated.';
      else if (err.response?.data?.detail) errMsg = err.response.data.detail;

      notify.error('Delete Failed', errMsg, { category: 'STUDENT PROFILE' });
    } finally {
      setIsDeleting(false);
    }
  };

  const easy = detail?.stats?.easy_solved || 0;
  const medium = detail?.stats?.medium_solved || 0;
  const hard = detail?.stats?.hard_solved || 0;

  const pieData = [
    { name: 'Easy', value: easy, color: '#10B981' },
    { name: 'Medium', value: medium, color: '#F59E0B' },
    { name: 'Hard', value: hard, color: '#EF4444' },
  ];

  const headerRegNo = detail?.reg_no || student?.reg_no;
  const headerDeptCode =
    formatDepartmentCode(detail?.department?.code || detail?.department?.name || student?.department?.code || student?.department || student?.dept) ||
    deriveDepartmentFromRegNo(headerRegNo) ||
    (detail?.department?.code || student?.department?.code || student?.dept || 'DEPT');
  const headerYearText = `${deriveYearLevelFromRegNo(headerRegNo, detail?.year_level || student?.year_level || student?.year)} Year`;

  const identityBadges = (
    <>
      {headerRegNo && (
        <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 font-mono text-[10px] font-bold shrink-0">
          {headerRegNo}
        </span>
      )}
      <span className="px-2 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/35 text-indigo-200 text-[10px] font-bold whitespace-nowrap shrink-0">
        {headerDeptCode}
      </span>
      <span className="px-2 py-0.5 rounded-md bg-white/[0.12] border border-white/15 text-slate-100 text-[10px] font-bold whitespace-nowrap shrink-0">
        {headerYearText}
      </span>
    </>
  );

  return (
    <div className="h-full min-h-0 flex-1 flex flex-col overflow-hidden bg-white dark:bg-navy-950 rounded-none sm:rounded-3xl isolate">

      {/* Header Bar — Clean Studio Mobile App Header */}
      <div className="relative px-3.5 py-3 sm:p-4 md:p-5 bg-[#111622] text-white border-b border-white/[0.08] shrink-0 shadow-sm overflow-hidden">

        <div className="relative z-10 flex items-center justify-between gap-2 sm:gap-4">
          {/* Left: Back (Desktop) + Student Avatar & Identity */}
          <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onBack()}
              className="hidden sm:flex min-h-[40px] px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.16] active:bg-white/[0.05] text-white border border-white/10 transition-all cursor-pointer items-center justify-center space-x-1.5 text-xs font-bold shadow-md active:scale-95 shrink-0 backdrop-blur-md touch-manipulation"
              title="Back"
            >
              <ArrowLeft className="w-4 h-4 text-white shrink-0" />
              <span className="font-bold text-white">Back</span>
            </button>

            {/* Student Avatar */}
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-brand-600 text-white font-bold text-sm sm:text-base flex items-center justify-center shrink-0 border border-brand-500 font-display">
              {(detail?.name || student?.name || 'S').charAt(0).toUpperCase()}
            </div>

            <div className="flex-1 min-w-0">
              <h2 className="text-[15px] sm:text-lg md:text-xl font-black text-white font-display tracking-tight leading-tight truncate">
                {detail?.name || student?.name || student?.student_name || "Unknown Student"}
              </h2>
              {/* Desktop inline pills */}
              <div className="hidden sm:flex items-center flex-wrap gap-1.5 mt-1">
                {identityBadges}
              </div>
            </div>
          </div>

          {/* Right: Action Buttons Group */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 relative z-20">
            {/* SYNC LIVE (High-frequency primary action) */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                handleLiveFetch();
              }}
              disabled={isLiveFetching}
              className={`h-9 sm:h-10 px-3 sm:px-3.5 rounded-xl font-semibold text-xs flex items-center justify-center space-x-1.5 transition-colors min-w-0 disabled:opacity-50 cursor-pointer border ${syncSuccess
                  ? 'bg-emerald-600 text-white border-emerald-500'
                  : 'bg-brand-600 hover:bg-brand-700 text-white border-brand-500'
                }`}
              title={syncSuccess ? 'Synced' : isLiveFetching ? 'Syncing...' : 'Sync Live'}
            >
              {syncSuccess ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-white shrink-0" />
                  <span className="truncate tracking-wide font-sans">Synced</span>
                </>
              ) : (
                <>
                  <RefreshCw className={`w-3.5 h-3.5 text-white shrink-0 ${isLiveFetching ? 'animate-spin' : ''}`} />
                  <span className="truncate tracking-wide font-sans">
                    <span className="hidden sm:inline">{isLiveFetching ? 'Syncing...' : 'Sync Live'}</span>
                    <span className="sm:hidden">{isLiveFetching ? '...' : 'Sync'}</span>
                  </span>
                </>
              )}
            </button>

            {/* EDIT (Desktop direct button) */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                setShowEditOverlay(true);
              }}
              className="hidden lg:flex min-h-[40px] px-3.5 py-2 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-black text-xs items-center justify-center space-x-1.5 shadow-md shadow-amber-500/20 transition-all duration-200 active:scale-95 hover:scale-105 cursor-pointer touch-manipulation select-none"
              title="Edit Student Record"
            >
              <Edit3 className="w-4 h-4 text-slate-950 shrink-0" />
              <span className="truncate tracking-wide font-sans font-black">Edit</span>
            </button>

            {/* CERTIFICATE (Desktop direct button) */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                handleGenerateCert();
              }}
              disabled={downloadingCert}
              className="hidden lg:flex h-10 px-3.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 font-semibold text-xs items-center justify-center space-x-1.5 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Award className="w-4 h-4 text-white shrink-0" />
              <span className="truncate tracking-wide font-sans">{downloadingCert ? 'Generating...' : 'Certificate'}</span>
            </button>

            {/* AUDIT (Desktop direct button) */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                setShowAuditModal(true);
              }}
              className="hidden xl:flex min-h-[40px] px-3.5 py-2 rounded-2xl bg-gradient-to-r from-teal-500 via-emerald-600 to-emerald-700 hover:from-teal-400 hover:to-emerald-600 text-white border border-emerald-300/40 font-black text-xs items-center justify-center space-x-1.5 shadow-md shadow-emerald-600/20 transition-all duration-200 active:scale-95 hover:scale-105 cursor-pointer touch-manipulation select-none"
            >
              <FileText className="w-4 h-4 text-white shrink-0" />
              <span className="truncate tracking-wide font-sans">Audit</span>
            </button>

            {/* MORE ACTIONS (3-Dots → Portaled Bottom Sheet, for screens where full direct buttons are hidden) */}
            <div className="lg:hidden">
              <button
                type="button"
                onClick={() => { triggerHaptic('light'); setShowMobileMenu(prev => !prev); }}
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-white/[0.08] active:bg-white/[0.20] hover:bg-white/[0.14] text-white border border-white/10 flex items-center justify-center cursor-pointer active:scale-90 transition-transform duration-100 touch-manipulation"
                title="More Actions"
              >
                <MoreVertical className="w-4 h-4 text-white" />
              </button>
            </div>

            {/* Close Modal Button */}
            <button
              type="button"
              onClick={() => onBack()}
              className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-xl bg-white/[0.08] hover:bg-white/[0.16] text-slate-200 hover:text-white border border-white/10 shrink-0 cursor-pointer transition active:scale-95 touch-manipulation"
              title="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile Full-Width Identity Pills — ensures RegNo, Dept, and Year never clip */}
        <div className="relative z-10 flex sm:hidden flex-wrap items-center gap-1.5 mt-2.5 pt-2 border-t border-white/[0.08]">
          {identityBadges}
        </div>

        {/* Portaled Bottom Sheet — renders outside clipping overflow-hidden header */}
        {showMobileMenu && typeof document !== 'undefined' && createPortal(
          <div
            className="fixed inset-0 z-[1000000] flex flex-col justify-end animate-fade-in"
            onClick={() => { triggerHaptic('light'); setShowMobileMenu(false); }}
          >
            <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" />
            <div
              onClick={e => e.stopPropagation()}
              className="relative w-full bg-white dark:bg-navy-950 rounded-t-3xl border-t border-slate-200 dark:border-white/10 shadow-2xl px-4 pt-3 pb-[max(2rem,env(safe-area-inset-bottom,2rem))] space-y-1.5 animate-slide-up-drawer"
            >
                {/* Drag Handle */}
                <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-white/20 mx-auto mb-3" />

                {/* Header: High-Contrast Brand Styled for Eye-Catching Visibility */}
                <div className="flex items-center justify-between px-3 pb-2 pt-0.5 border-b border-slate-100 dark:border-white/[0.08] mb-1">
                  <div className="flex items-center gap-2">
                    <span className="w-1.5 h-3.5 rounded-full bg-brand-600 dark:bg-brand-400 shadow-xs" />
                    <p className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                      More Actions
                    </p>
                  </div>
                  <span className="text-[9.5px] font-extrabold uppercase tracking-widest px-2 py-0.5 rounded-md bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300 border border-brand-200/60 dark:border-brand-500/20">
                    Options
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => { triggerHaptic('light'); setShowMobileMenu(false); setShowEditOverlay(true); }}
                  className="w-full flex items-center justify-between p-3 rounded-2xl bg-slate-50/80 hover:bg-slate-100/90 dark:bg-white/[0.04] dark:hover:bg-white/[0.08] border border-slate-200/70 dark:border-white/[0.08] active:scale-[0.98] transition-all cursor-pointer touch-manipulation min-h-[56px] group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-amber-600 text-white shadow-xs shadow-amber-500/25 flex items-center justify-center shrink-0">
                      <Edit3 className="w-5 h-5 text-white" />
                    </div>
                    <div className="min-w-0 text-left">
                      <p className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">Edit Profile</p>
                      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 leading-normal mt-0.5">Modify student details</p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-slate-700 dark:text-slate-400 dark:group-hover:text-slate-200 transition-colors shrink-0 ml-2" />
                </button>

                <button
                  type="button"
                  onClick={() => { triggerHaptic('light'); setShowMobileMenu(false); handleGenerateCert(); }}
                  className="w-full flex items-center justify-between p-3 rounded-2xl bg-slate-50/80 hover:bg-slate-100/90 dark:bg-white/[0.04] dark:hover:bg-white/[0.08] border border-slate-200/70 dark:border-white/[0.08] active:scale-[0.98] transition-all cursor-pointer touch-manipulation min-h-[56px] group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-brand-600 text-white flex items-center justify-center shrink-0">
                      <Award className="w-5 h-5 text-white" />
                    </div>
                    <div className="min-w-0 text-left">
                      <p className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">Get Certificate</p>
                      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 leading-normal mt-0.5">Download performance PDF</p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-slate-700 dark:text-slate-400 dark:group-hover:text-slate-200 transition-colors shrink-0 ml-2" />
                </button>

                <button
                  type="button"
                  onClick={() => { triggerHaptic('light'); setShowMobileMenu(false); setShowAuditModal(true); }}
                  className="w-full flex items-center justify-between p-3 rounded-2xl bg-slate-50/80 hover:bg-slate-100/90 dark:bg-white/[0.04] dark:hover:bg-white/[0.08] border border-slate-200/70 dark:border-white/[0.08] active:scale-[0.98] transition-all cursor-pointer touch-manipulation min-h-[56px] group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-xs shadow-emerald-500/25 flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5 text-white" />
                    </div>
                    <div className="min-w-0 text-left">
                      <p className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">Audit Log</p>
                      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 leading-normal mt-0.5">View sync & activity history</p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-slate-700 dark:text-slate-400 dark:group-hover:text-slate-200 transition-colors shrink-0 ml-2" />
                </button>

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => { triggerHaptic('light'); setShowMobileMenu(false); }}
                    className="w-full py-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] text-slate-800 dark:text-white font-extrabold text-sm active:scale-[0.98] transition-all cursor-pointer touch-manipulation border border-slate-200/60 dark:border-white/[0.06]"
                  >
                    Cancel
                  </button>
                </div>
            </div>
          </div>,
          document.body
        )}
      </div>

      {liveFetchError && (
        <div className="mx-5 sm:mx-6 mt-4 text-xs font-bold text-rose-500 bg-rose-50 dark:bg-rose-950/50 p-3 rounded-xl border border-rose-200 dark:border-rose-800 animate-fade-in shadow-sm">
          {liveFetchError}
        </div>
      )}

      {/* Floating Pill Segmented Tab Navigation — Crisp Native Mobile App Bar */}
      <div className="w-full bg-white dark:bg-navy-950 px-2.5 sm:px-4 py-2 border-b border-slate-200/80 dark:border-white/[0.08] shrink-0 relative z-10">
        <div className="grid grid-cols-5 items-stretch gap-1 sm:gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] w-full max-w-4xl mx-auto">
          {[
            { id: 'overview', label: 'Overview', icon: <FileText className="w-3.5 h-3.5 shrink-0" /> },
            { id: 'analytics', label: 'Analytics', icon: <BarChart2 className="w-3.5 h-3.5 shrink-0" /> },
            { id: 'contests', label: 'Contests', icon: <Award className="w-3.5 h-3.5 shrink-0" /> },
            { id: 'activity', label: 'Activity', icon: <Activity className="w-3.5 h-3.5 shrink-0" /> },
            { id: 'reports', label: 'Reports', icon: <BookOpen className="w-3.5 h-3.5 shrink-0" /> }
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => startTransition(() => setActiveTab(tab.id as TabId))}
                className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-1 sm:px-3 py-1.5 sm:py-2 rounded-xl text-[10px] sm:text-xs font-extrabold transition-all outline-none text-center cursor-pointer min-w-0 min-h-[42px] sm:min-h-[38px] touch-manipulation active:scale-95 select-none ${isActive
                    ? 'bg-white dark:bg-indigo-600 text-indigo-700 dark:text-white shadow-[0_2px_8px_-2px_rgba(79,70,229,0.22)] dark:shadow-[0_2px_12px_-2px_rgba(99,102,241,0.45)] ring-1 ring-slate-900/[0.05] dark:ring-indigo-400/50'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/[0.06]'
                  }`}
              >
                {tab.icon}
                <span className="truncate max-w-full tracking-tight leading-none sm:leading-normal">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <ExportStatus
          state={downloadState}
          onClose={() => setDownloadState(null)}
        />
      </div>

      {/* Scrollable Body Content */}
      <div className="px-3 sm:px-6 pt-3 pb-24 sm:pb-6 overflow-y-auto overflow-x-hidden overscroll-contain flex-1 min-h-0 space-y-3.5 sm:space-y-5 custom-scrollbar bg-slate-50/70 dark:bg-navy-950">
          <div
            key={activeTab}
            className="space-y-3.5 sm:space-y-5 w-full animate-fade-in"
          >
            {activeTab === 'overview' && (
              <>
                {(() => {
                  const syncStatus = (detail?.stats?.sync_status || detail?.stats?.status || detail?.sync_state || '').toLowerCase();
                  const is404 = syncStatus.includes('invalid') || syncStatus.includes('404') || syncStatus.includes('not_found');
                  if (!is404) return null;
                  return (
                    <div className="bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/80 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-rose-800 dark:text-rose-200 font-bold text-xs shadow-sm">
                      <div className="flex items-start sm:items-center space-x-3 min-w-0">
                        <div className="p-2 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5 sm:mt-0">
                          <AlertCircle className="w-4 h-4 sm:w-5 sm:h-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="font-black text-xs sm:text-sm text-rose-900 dark:text-rose-100">LeetCode Profile Not Found (404)</p>
                          <p className="font-medium text-rose-700 dark:text-rose-300 text-[11px] sm:text-xs mt-0.5 leading-relaxed">
                            The handle <span className="font-mono font-bold">@{detail?.username || 'unknown'}</span> was not found on LeetCode. Only genuine verified solved counts are shown.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowEditOverlay(true)}
                        className="w-full sm:w-auto h-9 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer active:scale-95 shadow-xs"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Fix Handle</span>
                      </button>
                    </div>
                  );
                })()}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5">

                  {/* Left Section: Rankings & Activity (7 columns) */}
                  <div className="lg:col-span-7 bg-white dark:bg-[#111622] rounded-2xl sm:rounded-3xl border border-slate-200/90 dark:border-white/[0.08] p-3.5 sm:p-6 shadow-sm relative overflow-hidden transition-all duration-300">

                    <div className="flex items-center justify-between mb-3.5 sm:mb-5 relative z-10">
                      <div className="flex items-center space-x-2.5">
                        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-white shadow-md shadow-amber-500/20">
                          <Award className="w-4 h-4" />
                        </div>
                        <div>
                          <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">Rankings &amp; Activity</h4>
                          <p className="text-[10px] font-bold text-slate-600 dark:text-slate-300">Institutional standing &amp; cadence</p>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-white/10">
                        LIVE
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 relative z-10">
                      {(() => {
                        const streakVal = Number(detail?.lc_activity?.current_streak ?? detail?.streak_count ?? 0);
                        const collegeRank = detail?.college_rank;
                        const deptRank = detail?.dept_rank;
                        return [
                          {
                            key: 'college_rank',
                            label: 'College Rank',
                            value: collegeRank ? `#${collegeRank}` : 'Unranked',
                            cardClass: 'border-amber-200/70 dark:border-amber-900/50 hover:border-amber-300 dark:hover:border-amber-700/70',
                            labelClass: 'text-amber-600 dark:text-amber-400',
                            valueClass: collegeRank ? 'text-slate-900 dark:text-white text-xl sm:text-[26px]' : 'text-slate-400 dark:text-slate-500 text-sm sm:text-base font-bold',
                          },
                          {
                            key: 'dept_rank',
                            label: 'Dept Rank',
                            value: deptRank ? `#${deptRank}` : 'Unranked',
                            cardClass: 'border-indigo-200/70 dark:border-indigo-900/50 hover:border-indigo-300 dark:hover:border-indigo-700/70',
                            labelClass: 'text-indigo-600 dark:text-indigo-400',
                            valueClass: deptRank ? 'text-slate-900 dark:text-white text-xl sm:text-[26px]' : 'text-slate-400 dark:text-slate-500 text-sm sm:text-base font-bold',
                          },
                          {
                            key: 'weekly_progress',
                            label: 'Weekly Progress',
                            value: `+${detail?.weekly_progress || 0}`,
                            unit: 'solved',
                            cardClass: 'border-emerald-200/70 dark:border-emerald-900/50 hover:border-emerald-300 dark:hover:border-emerald-700/70',
                            labelClass: 'text-emerald-600 dark:text-emerald-400',
                            valueClass: 'text-emerald-600 dark:text-emerald-400 text-2xl sm:text-[26px]',
                          },
                          {
                            key: 'active_streak',
                            label: 'Active Streak',
                            value: streakVal,
                            unit: streakVal === 1 ? 'Day' : 'Days',
                            cardClass: 'border-orange-200/70 dark:border-orange-900/50 hover:border-orange-300 dark:hover:border-orange-700/70',
                            labelClass: 'text-orange-600 dark:text-orange-400',
                            valueClass: 'text-orange-600 dark:text-orange-400 text-2xl sm:text-[26px]',
                          },
                        ];
                      })().map((card) => (
                        <div
                          key={card.key}
                          className={`bg-gradient-to-b from-white to-slate-50/70 dark:from-navy-900 dark:to-navy-950/60 px-3 py-3 sm:px-4 sm:py-4.5 rounded-2xl border shadow-[0_2px_10px_-3px_rgba(15,23,42,0.06)] dark:shadow-none hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 flex flex-col items-center justify-center text-center gap-1.5 min-h-[76px] sm:min-h-[88px] ${card.cardClass}`}
                        >
                          <p className={`text-[10px] sm:text-[11px] font-extrabold uppercase tracking-widest truncate max-w-full ${card.labelClass}`}>
                            {card.label}
                          </p>
                          <div className="flex items-baseline justify-center gap-1.5 whitespace-nowrap">
                            <span className={`font-display font-extrabold tracking-tight tabular-nums leading-none ${card.valueClass}`}>
                              {card.value}
                            </span>
                            {card.unit && (
                              <span className="text-xs sm:text-sm font-semibold text-slate-400 dark:text-slate-500">
                                {card.unit}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Right Section: Contest Metrics (5 columns) */}
                  <div className="lg:col-span-5 bg-white dark:bg-[#111622] rounded-2xl sm:rounded-3xl border border-slate-200/90 dark:border-white/[0.08] p-4 sm:p-6 shadow-sm relative overflow-hidden flex flex-col justify-between transition-all duration-300">

                    <div className="flex items-center justify-between mb-4 relative z-10">
                      <div className="flex items-center space-x-2.5">
                        <div className="w-8 h-8 rounded-lg bg-brand-600 flex items-center justify-center text-white">
                          <Target className="w-4 h-4" />
                        </div>
                        <div>
                          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white">Contest Arena</h4>
                          <p className="text-xs text-slate-600 dark:text-slate-300">Global competitive index</p>
                        </div>
                      </div>
                    </div>

                    <div className="flex-1 flex flex-col justify-center space-y-3.5">
                      {/* Rating Highlight */}
                      <div className="bg-brand-600 rounded-xl p-5 text-white border border-brand-500">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-xs font-bold uppercase tracking-wider text-white/90">Global Contest Rating</span>
                          <div className="p-1.5 rounded-lg bg-white/15">
                            <Award className="w-4 h-4 text-white" />
                          </div>
                        </div>
                        <h3
                          className="text-3xl sm:text-4xl font-black text-white tracking-tight cursor-pointer font-sans"
                          title={(() => {
                            const r = detail?.stats?.contest_rating ?? detail?.lc_contest_standing?.contest_rating ?? (detail as any)?.contest_rating;
                            return r != null && !isNaN(Number(r)) ? `Exact Rating: ${Number(r).toFixed(3)}` : undefined;
                          })()}
                        >
                          {(() => {
                            const r = detail?.stats?.contest_rating ?? detail?.lc_contest_standing?.contest_rating ?? (detail as any)?.contest_rating;
                            const attended = detail?.lc_contest_standing?.attended_count ?? detail?.stats?.official_contests ?? 0;
                            return formatContestRating(r, 'Unrated', attended);
                          })()}
                        </h3>
                      </div>

                      {/* Official / Virtual Split */}
                      <div className="grid grid-cols-2 gap-3.5">
                        <div className="relative bg-slate-50/80 dark:bg-white/[0.03] rounded-2xl p-3.5 border border-slate-200/80 dark:border-white/5 transition-all duration-200 hover:-translate-y-0.5">
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 block mb-1">Official Contests</span>
                          <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
                            {detail?.lc_contest_standing?.attended_count || detail?.stats?.official_contests || 0}
                          </h3>
                        </div>
                        <div className="relative bg-slate-50/80 dark:bg-white/[0.03] rounded-2xl p-3.5 border border-slate-200/80 dark:border-white/5 transition-all duration-200 hover:-translate-y-0.5">
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 block mb-1">Virtual Contests</span>
                          <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
                            {detail?.stats?.virtual_contests || 0}
                          </h3>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* DSA Skill Radar */}
                <div>
                  {isChartsReady ? (
                    <SkillRadarChart skills={detail?.dsa_skills} totalSolved={detail?.stats?.total_solved || 0} />
                  ) : (
                    <div className="h-[350px] bg-slate-100/50 dark:bg-navy-900/50 rounded-3xl animate-pulse flex items-center justify-center">
                      <span className="text-slate-600 dark:text-slate-300 font-bold text-xs">Loading Radar...</span>
                    </div>
                  )}
                </div>

                {/* Problem Distribution & AI Insights */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

                  {/* Pie Chart / Difficulty Architecture */}
                  <div className="bg-white dark:bg-[#111622] p-3.5 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200/90 dark:border-white/[0.08] shadow-sm flex flex-col justify-between relative overflow-hidden">

                    <div className="flex items-center justify-between mb-4 relative z-10">
                      <div className="flex items-center space-x-2.5">
                        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-white shadow-md shadow-emerald-500/20">
                          <LucidePieChart className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">Difficulty Breakdown</h3>
                          <p className="text-[10px] font-bold text-slate-600 dark:text-slate-300">Problem composition spectrum</p>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono font-black text-slate-900 dark:text-white px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200/80 dark:border-white/10">
                        {(easy + medium + hard)} Solved
                      </span>
                    </div>

                    <div className="h-60 w-full min-w-0 relative z-10">
                      {isChartsReady ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={pieData}
                              cx="50%"
                              cy="50%"
                              innerRadius={55}
                              outerRadius={75}
                              paddingAngle={4}
                              dataKey="value"
                              isAnimationActive={false}
                            >
                              {pieData.map((entry, index) => (
                                <Cell key={`cell-${index}`} fill={entry.color} />
                              ))}
                            </Pie>
                            <Tooltip />
                            <Legend />
                          </PieChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="w-full h-full bg-slate-100/50 dark:bg-navy-900/50 rounded-full animate-pulse flex items-center justify-center scale-75">
                          <span className="text-slate-600 dark:text-slate-300 font-bold text-xs">Loading Breakdown...</span>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2.5 text-center text-xs relative z-10 pt-2">
                      <div className="p-3 rounded-2xl bg-gradient-to-b from-emerald-500/10 to-transparent border border-emerald-500/20">
                        <p className="text-[10px] font-black uppercase tracking-widest text-emerald-600 dark:text-emerald-400">Easy</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-0.5">{easy}</p>
                      </div>
                      <div className="p-3 rounded-2xl bg-gradient-to-b from-amber-500/10 to-transparent border border-amber-500/20">
                        <p className="text-[10px] font-black uppercase tracking-widest text-amber-600 dark:text-amber-400">Medium</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-0.5">{medium}</p>
                      </div>
                      <div className="p-3 rounded-2xl bg-gradient-to-b from-rose-500/10 to-transparent border border-rose-500/20">
                        <p className="text-[10px] font-black uppercase tracking-widest text-rose-600 dark:text-rose-400">Hard</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-0.5">{hard}</p>
                      </div>
                    </div>
                  </div>

                  {/* Weak Topic AI Insights */}
                  <div className="bg-white dark:bg-[#111622] p-3.5 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200/90 dark:border-white/[0.08] shadow-sm flex flex-col justify-between relative overflow-hidden">

                    <div className="flex items-center justify-between mb-4 relative z-10">
                      <div className="flex items-center space-x-2.5">
                        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-white shadow-md shadow-amber-500/20">
                          <Lightbulb className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">AI Focus Recommendation</h3>
                          <p className="text-[10px] font-bold text-slate-600 dark:text-slate-300">Personalized algorithmic guidance</p>
                        </div>
                      </div>
                      {insights && (
                        <span className="text-[10px] font-mono font-bold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                          {insights.trajectory}
                        </span>
                      )}
                    </div>

                    {insights ? (
                      <div className="space-y-4 text-xs relative z-10">
                        {((Array.isArray(insights.focus_area_details) && insights.focus_area_details.length > 0) || (Array.isArray(insights.focus_areas) && insights.focus_areas.length > 0)) && (
                          <div>
                            <span className="text-[10px] font-black text-slate-600 dark:text-slate-300 uppercase tracking-widest">Recommended Focus Topics</span>
                            <div className="flex flex-wrap gap-2 mt-2">
                              {Array.isArray(insights.focus_area_details) && insights.focus_area_details.length > 0
                                ? insights.focus_area_details.map((item: { topic: string; solved: number }, i: number) => (
                                    <span key={i} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-200 font-bold border border-indigo-200 dark:border-indigo-700/60">
                                      <span>{item.topic}</span>
                                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-indigo-100/90 dark:bg-indigo-900/80 text-indigo-800 dark:text-indigo-200">
                                        {item.solved}
                                      </span>
                                    </span>
                                  ))
                                : insights.focus_areas.map((area: string, i: number) => (
                                    <span key={i} className="px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-200 font-bold border border-indigo-200 dark:border-indigo-700/60">
                                      {area}
                                    </span>
                                  ))}
                            </div>
                          </div>
                        )}

                        {Array.isArray(insights.strongest_topics) && insights.strongest_topics.length > 0 && (
                          <div>
                            <span className="text-[10px] font-black text-slate-600 dark:text-slate-300 uppercase tracking-widest">Strongest Verified Topics</span>
                            <div className="flex flex-wrap gap-2 mt-2">
                              {insights.strongest_topics.map((item: { topic: string; solved: number }, i: number) => (
                                <span key={i} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-200 dark:border-emerald-700/50">
                                  <span>{item.topic}</span>
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-900/70 text-emerald-800 dark:text-emerald-200">
                                    {item.solved}
                                  </span>
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] text-slate-700 dark:text-slate-200 leading-relaxed font-medium">
                          {insights.recommendation}
                        </div>
                      </div>
                    ) : (
                      <div className="p-8 text-center text-xs font-medium text-slate-600 dark:text-slate-300">
                        {insightsLoaded ? 'Topic insights unavailable until LeetCode topic telemetry is synced.' : 'Loading topic insights...'}
                      </div>
                    )}
                  </div>
                </div>

                {/* Recent Submissions */}
                <StudentPlacementAndContestOverview
                  totalSolved={(easy + medium + hard) || detail?.stats?.total_solved || 0}
                  easySolved={easy}
                  mediumSolved={medium}
                  hardSolved={hard}
                  contestRating={detail?.stats?.contest_rating || detail?.lc_contest_standing?.contest_rating}
                  recentSubmissions={detail?.recent_submissions || []}
                  studentName={detail?.name || student?.name}
                />
              </>
            )}

            <React.Suspense fallback={<div className="p-8 text-center text-xs font-bold text-slate-600 dark:text-slate-300 animate-pulse">Loading view module...</div>}>
              {activeTab === 'analytics' && (
                <IndividualAnalyticsDashboard studentId={resolveTargetId()} />
              )}

              {activeTab === 'contests' && (
                <ContestAnalyticsView studentId={resolveTargetId()} />
              )}

              {activeTab === 'activity' && (
                <ActivityAnalyticsView studentId={resolveTargetId()} />
              )}

              {activeTab === 'reports' && (
                <ReportsAnalyticsView
                  studentId={resolveTargetId()}
                  studentName={detail?.name || student?.name}
                  regNo={detail?.reg_no || student?.reg_no || student?.register_number}
                  deptName={
                    formatDepartmentCode(detail?.department?.code || detail?.department?.name || student?.department?.code || student?.department?.name || student?.department || student?.dept) ||
                    deriveDepartmentFromRegNo(detail?.reg_no || student?.reg_no) ||
                    '—'
                  }
                />
              )}
            </React.Suspense>
          </div>
      </div>

      <React.Suspense fallback={null}>
        {showEditOverlay && (
          <StudentEditOverlay
            isOpen={showEditOverlay}
            student={detail || student}
            onClose={() => setShowEditOverlay(false)}
            onSaveSuccess={(updated) => {
              setDetail(updated);
              fetchStudentDetail();
              window.dispatchEvent(new Event('refresh_dashboard_summary'));
            }}
          />
        )}

        {showAuditModal && (
          <StudentAuditModal
            isOpen={showAuditModal}
            studentId={resolveTargetId()}
            studentName={detail?.name || student?.name}
            regNo={detail?.reg_no || student?.reg_no}
            onClose={() => setShowAuditModal(false)}
            onDownloadForensic={handleDownloadForensicCert}
          />
        )}
      </React.Suspense>
    </div>
  );
};

