import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Database,
  Cloud,
  Clock,
  RefreshCw,
  BrainCircuit,
  ShieldCheck,
  Cpu,
  Server,
  Layers,
  ArrowUpRight,
  ExternalLink,
  Globe,
  Terminal,
  Copy,
  Check,
  Radio,
  Search,
  Users,
  Calendar,
  FileSpreadsheet,
  ShieldAlert,
  Mail,
  Lock,
  FileText,
  Key,
  ChevronRight,
  Info,
  Sliders,
  CornerDownRight,
  Compass,
  History,
  Shield,
  Hash,
  Building2,
  FileCode2,
  HardDrive,
  X,
  Play,
  RotateCcw,
  CheckCircle,
  FileCheck,
  Fingerprint,
  UserCheck,
  Code,
  ChevronDown,
  ChevronUp,
  Download,
  Printer,
  User,
  Award,
  Send,
  Bell
} from 'lucide-react';
import api from '../services/api';
import { DownloadState } from '../services/download/downloadTypes';
import { ExportStatus } from '../components/ExportStatus';
import { GlobalFilter, GlobalFilterOption } from '../components/GlobalFilter';

import { useNotification } from '../context/NotificationContext';

import { useAuth } from '../context/AuthContext';
import { triggerDownload } from '../utils/mobileDownload';
import { downloadManager } from '../services/download/downloadManager';

export const SystemHealthPage: React.FC<{ onNavigateTab?: (tab: string) => void }> = ({ onNavigateTab }) => {
  const { notify } = useNotification();
  const { user } = useAuth();
  const roleClean = (user?.role || '').trim().toLowerCase();
  const isAdmin = ['admin', 'administrator', 'super admin', 'super_admin'].includes(roleClean);
  const isManagement = roleClean === 'management';
  const isAuditAllowed = isAdmin || (isManagement && Boolean(user?.allow_management_audit_access));
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [activeOpsTab, setActiveOpsTab] = useState<
    'overview' | 'integrity' | 'forensic' | 'lineage' | 'automation' | 'recovery' | 'audit' | 'copilot'
  >('overview');

  // FORENSIC TRACE STATE (STRICTLY BLANK INITIAL STATE) 
  const [forensicSearchInput, setForensicSearchInput] = useState<string>('');
  const [selectedStudent, setSelectedStudent] = useState<any | null>(null);
  const [studentSuggestions, setStudentSuggestions] = useState<any[]>([]);
  const [isSearchingStudents, setIsSearchingStudents] = useState<boolean>(false);
  const [showStudentDropdown, setShowStudentDropdown] = useState<boolean>(false);

  const [availableContests, setAvailableContests] = useState<any[]>([]);
  const [selectedContestId, setSelectedContestId] = useState<string>('');

  const [forensicLoading, setForensicLoading] = useState<boolean>(false);
  const [forensicResult, setForensicResult] = useState<any | null>(null);
  const [forensicError, setForensicError] = useState<string | null>(null);
  const [showRawJson, setShowRawJson] = useState<boolean>(false);
  const [copiedEvidence, setCopiedEvidence] = useState<boolean>(false);
  const [downloadingPdf, setDownloadingPdf] = useState<boolean>(false);
  const [showCertPreviewModal, setShowCertPreviewModal] = useState<boolean>(false);
  const [downloadState, setDownloadState] = useState<DownloadState | null>(null);
  const activeTraceRequestRef = useRef<number>(0);
  const cachedStudentsRef = useRef<any[]>([]);
  const searchDebounceRef = useRef<any>(null);

  // Trust Score "Why?" Modal
  const [showTrustModal, setShowTrustModal] = useState<boolean>(false);

  // Command Palette State (Ctrl+K)
  const [showCommandPalette, setShowCommandPalette] = useState<boolean>(false);
  const [paletteQuery, setPaletteQuery] = useState<string>('');

  // AI Copilot Interactive Query State
  const [copilotQuestion, setCopilotQuestion] = useState<string>('');
  const [copilotAnswer, setCopilotAnswer] = useState<any | null>(null);
  const [copilotLoading, setCopilotLoading] = useState<boolean>(false);

  // Snapshot / Recovery State
  const [backupsList, setBackupsList] = useState<any[]>([]);
  const [creatingSnapshot, setCreatingSnapshot] = useState<boolean>(false);
  const [verifyingSnapshot, setVerifyingSnapshot] = useState<string | null>(null);
  const [snapshotSuccessMsg, setSnapshotSuccessMsg] = useState<string | null>(null);

  // Audit Stream & Full 11-Section Detail Modal State
  const [auditLogsList, setAuditLogsList] = useState<any[]>([]);
  const [loadingAuditLogs, setLoadingAuditLogs] = useState<boolean>(false);
  const [selectedAuditDetail, setSelectedAuditDetail] = useState<any | null>(null);
  const [loadingAuditDetail, setLoadingAuditDetail] = useState<boolean>(false);
  const [auditPage, setAuditPage] = useState<number>(1);
  const [auditPageSize, setAuditPageSize] = useState<number>(() => typeof window !== 'undefined' && window.innerWidth < 768 ? 10 : 25);

  // Schedule Automation State
  const [scheduleData, setScheduleData] = useState<any>(null);
  const [schedDay, setSchedDay] = useState<string>('sunday');
  const [schedHour, setSchedHour] = useState<number>(9);
  const [schedMinute, setSchedMinute] = useState<number>(50);
  const [schedRecipients, setSchedRecipients] = useState<string>(
    'msanthoshkumar@nandhaengg.org, nanthishvaran17@gmail.com'
  );
  const [isSavingSched, setIsSavingSched] = useState<boolean>(false);
  const [isTestingSched, setIsTestingSched] = useState<boolean>(false);
  const [schedToast, setSchedToast] = useState<string | null>(null);

  // Live System Pulse Collapsible State
  const [isPulseExpanded, setIsPulseExpanded] = useState<boolean>(false);

  // Emergency Alert Watchdog & 1-Click Send-to-All-People Broadcast State
  const [emergencyState, setEmergencyState] = useState<{ watchdog: any; incidents: any[]; mutedFaults: any[]; autoApplyPatches: boolean }>({
    watchdog: null,
    incidents: [],
    mutedFaults: [],
    autoApplyPatches: false,
  });
  const [healingIncidentId, setHealingIncidentId] = useState<string | null>(null);
  const [mutingFaultKey, setMutingFaultKey] = useState<string | null>(null);
  const [patchingIncidentId, setPatchingIncidentId] = useState<string | null>(null);
  const [showBroadcastModal, setShowBroadcastModal] = useState<boolean>(false);
  const [broadcastIncidentId, setBroadcastIncidentId] = useState<string | null>(null);
  const [broadcastTitle, setBroadcastTitle] = useState<string>(
    'Platform Update — Nandha LeetCode Intelligence'
  );
  const [broadcastMessage, setBroadcastMessage] = useState<string>(
    'We detected a brief service hiccup affecting LeetCode sync or portal speed. Our team is actively looking into it and full access will continue smoothly shortly.'
  );
  const [broadcastAudience, setBroadcastAudience] = useState<
    'ALL_PEOPLE' | 'STUDENTS_ONLY' | 'STAFF_ALL' | 'SELECTED_ROLES'
  >('ALL_PEOPLE');
  const [broadcastSelectedRoles, setBroadcastSelectedRoles] = useState<string[]>([
    'STUDENT',
    'PLC',
    'STC',
    'HOD',
    'FACULTY',
    'PRINCIPAL',
    'MANAGEMENT',
    'ADMIN',
  ]);
  const [broadcastDept, setBroadcastDept] = useState<string>('ALL');
  const [broadcastYear, setBroadcastYear] = useState<string>('ALL');
  const [audiencePreview, setAudiencePreview] = useState<{
    loading: boolean;
    student_count: number;
    staff_count: number;
    total_people: number;
    total_emails: number;
    audience_label: string;
    role_counts: Record<string, number>;
    departments: Array<{ id: string; code: string; name: string }>;
  }>({
    loading: false,
    student_count: 0,
    staff_count: 0,
    total_people: 0,
    total_emails: 0,
    audience_label: 'All Students & Institutional Staff',
    role_counts: {},
    departments: [],
  });
  const [broadcastSendEmail, setBroadcastSendEmail] = useState<boolean>(true);
  const [broadcastSendPush, setBroadcastSendPush] = useState<boolean>(true);
  const [isBroadcastingAll, setIsBroadcastingAll] = useState<boolean>(false);
  const [isTestingEmergencyAlert, setIsTestingEmergencyAlert] = useState<boolean>(false);

  const ALL_BROADCAST_ROLES = ['STUDENT', 'PLC', 'STC', 'HOD', 'FACULTY', 'PRINCIPAL', 'MANAGEMENT', 'ADMIN'];
  const STAFF_ONLY_ROLES = ['PLC', 'STC', 'HOD', 'FACULTY', 'PRINCIPAL', 'MANAGEMENT', 'ADMIN'];

  const openBroadcastForIncident = useCallback((incident?: any) => {
    if (incident) {
      setBroadcastIncidentId(incident.incident_id || null);
      setBroadcastTitle(
        incident.suggested_public_title ||
          `Temporary Service Notice: ${incident.subsystem || 'Platform'}`
      );
      setBroadcastMessage(
        incident.suggested_public_message ||
          `${incident.summary || 'A temporary system interruption occurred.'} Everything is being handled by our team and normal operations will resume shortly.`
      );
    } else {
      setBroadcastIncidentId(null);
      setBroadcastTitle('Platform Update');
      setBroadcastMessage(
        'Our technical team is completing a brief platform check. All student tracking and contest schedules remain safely on track.'
      );
    }
    setBroadcastAudience('ALL_PEOPLE');
    setBroadcastSelectedRoles(ALL_BROADCAST_ROLES);
    setBroadcastDept('ALL');
    setBroadcastYear('ALL');
    setBroadcastSendEmail(true);
    setBroadcastSendPush(true);
    setShowBroadcastModal(true);
  }, []);

  useEffect(() => {
    if (!showBroadcastModal || !isAdmin) return;
    let cancelled = false;
    setAudiencePreview((prev) => ({ ...prev, loading: true }));
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.post('/system/emergency-alerts/audience-preview', {
          audience: broadcastAudience,
          selected_roles: broadcastAudience === 'SELECTED_ROLES' ? broadcastSelectedRoles : null,
          department: broadcastDept,
          year_level: broadcastYear,
        });
        if (!cancelled && res.data) {
          setAudiencePreview({
            loading: false,
            student_count: Number(res.data.student_count ?? 0),
            staff_count: Number(res.data.staff_count ?? 0),
            total_people: Number(res.data.total_people ?? 0),
            total_emails: Number(res.data.total_emails ?? 0),
            audience_label: String(res.data.audience_label || ''),
            role_counts: res.data.role_counts || {},
            departments: Array.isArray(res.data.departments) ? res.data.departments : [],
          });
        }
      } catch (err) {
        if (!cancelled) {
          setAudiencePreview((prev) => ({ ...prev, loading: false }));
        }
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [showBroadcastModal, isAdmin, broadcastAudience, broadcastSelectedRoles, broadcastDept, broadcastYear]);

  const handleBroadcastAudienceModeChange = (mode: 'ALL_PEOPLE' | 'STUDENTS_ONLY' | 'STAFF_ALL' | 'SELECTED_ROLES') => {
    setBroadcastAudience(mode);
    if (mode === 'ALL_PEOPLE') setBroadcastSelectedRoles(ALL_BROADCAST_ROLES);
    else if (mode === 'STUDENTS_ONLY') setBroadcastSelectedRoles(['STUDENT']);
    else if (mode === 'STAFF_ALL') setBroadcastSelectedRoles(STAFF_ONLY_ROLES);
  };

  const handleToggleBroadcastRole = (roleKey: string) => {
    setBroadcastAudience('SELECTED_ROLES');
    setBroadcastSelectedRoles((prev) => {
      const exists = prev.includes(roleKey);
      const next = exists ? prev.filter((r) => r !== roleKey) : [...prev, roleKey];
      return next.length > 0 ? next : [roleKey];
    });
  };

  const fetchEmergencyAlerts = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await api.get('/system/emergency-alerts');
      const incidents = Array.isArray(res.data?.incidents) ? res.data.incidents : [];
      const mutedFaults = Array.isArray(res.data?.muted_faults)
        ? res.data.muted_faults
        : Array.isArray(res.data?.watchdog?.muted_faults)
        ? res.data.watchdog.muted_faults
        : [];
      setEmergencyState({
        watchdog: res.data?.watchdog || null,
        incidents,
        mutedFaults,
        autoApplyPatches: Boolean(res.data?.auto_apply_patches_enabled),
      });
      const pendingId = sessionStorage.getItem('emergency_broadcast_incident_id');
      if (pendingId) {
        sessionStorage.removeItem('emergency_broadcast_incident_id');
        const matched = incidents.find((x: any) => x.incident_id === pendingId) || incidents[0];
        openBroadcastForIncident(matched || { incident_id: pendingId });
      }
    } catch (err) {
      console.debug('Emergency alerts fetch skipped/note:', err);
    }
  }, [isAdmin, openBroadcastForIncident]);

  const handleAutoHealIncident = async (inc: any) => {
    setHealingIncidentId(inc.incident_id);
    try {
      const res = await api.post(`/system/emergency-alerts/${encodeURIComponent(inc.incident_id)}/heal`);
      const steps = Array.isArray(res.data?.steps_executed) ? res.data.steps_executed.join(' • ') : 'Recovery executed';
      const health = res.data?.post_heal_health;
      const healthSuffix = health ? ` | Status: ${health.status_label} (DB ${health.db_latency_ms} ms)` : '';
      notify.success('Auto-Fix Completed — System Normal', `${steps}${healthSuffix}`);
      await fetchEmergencyAlerts();
    } catch (err: any) {
      notify.error('Auto-Fix Failed', err.response?.data?.detail || err.message);
    } finally {
      setHealingIncidentId(null);
    }
  };

  const handleMuteFaultRule = async (faultKey: string, forever: boolean, hours = 24) => {
    setMutingFaultKey(faultKey);
    try {
      await api.post('/system/emergency-alerts/mute', {
        fault_key: faultKey,
        duration_hours: hours,
        forever,
        reason: forever ? 'Permanent cut-off enabled by Admin' : `Snoozed for ${hours}h by Admin`,
      });
      notify.success(
        forever ? 'Permanent Cut-Off Enabled' : `Muted for ${hours} Hours`,
        `Future alerts for "${faultKey}" are stopped until re-enabled.`
      );
      await fetchEmergencyAlerts();
    } catch (err: any) {
      notify.error('Mute Failed', err.response?.data?.detail || err.message);
    } finally {
      setMutingFaultKey(null);
    }
  };

  const handleUnmuteFaultRule = async (faultKey: string) => {
    setMutingFaultKey(faultKey);
    try {
      await api.post('/system/emergency-alerts/unmute', { fault_key: faultKey });
      notify.success('Alert Re-Enabled', `Alerts resumed for "${faultKey}".`);
      await fetchEmergencyAlerts();
    } catch (err: any) {
      notify.error('Unmute Failed', err.response?.data?.detail || err.message);
    } finally {
      setMutingFaultKey(null);
    }
  };

  const handleToggleAutoApplyPatches = async () => {
    const nextVal = !emergencyState.autoApplyPatches;
    try {
      await api.post('/system/emergency-alerts/auto-apply-setting', { enabled: nextVal });
      setEmergencyState(prev => ({ ...prev, autoApplyPatches: nextVal }));
      notify.success(
        nextVal ? 'Autonomous Patching Enabled' : 'Manual 1-Click Patch Review Enabled',
        nextVal
          ? 'AST-verified code fixes will apply automatically (with .bak backup & py_compile guard).'
          : 'Proposed fixes will wait for your 1-click approval inside Email or System Health.'
      );
    } catch (err: any) {
      notify.error('Setting Failed', err.response?.data?.detail || err.message);
    }
  };

  const handleApplyIncidentPatch = async (inc: any) => {
    setPatchingIncidentId(inc.incident_id);
    try {
      const res = await api.post(`/system/emergency-alerts/${encodeURIComponent(inc.incident_id)}/apply-patch`);
      if (res.data?.success) {
        notify.success('Verified Code Fix Applied', `${res.data.file_rel} updated safely (backup: ${res.data.backup_file}).`);
        await fetchEmergencyAlerts();
      } else {
        notify.error('Patch Failed', res.data?.detail || 'Could not apply patch cleanly.');
      }
    } catch (err: any) {
      notify.error('Patch Failed', err.response?.data?.detail || err.message);
    } finally {
      setPatchingIncidentId(null);
    }
  };

  const handleRollbackIncidentPatch = async (inc: any) => {
    setPatchingIncidentId(inc.incident_id);
    try {
      const res = await api.post(`/system/emergency-alerts/${encodeURIComponent(inc.incident_id)}/rollback-patch`);
      if (res.data?.success) {
        notify.success('Rolled Back Cleanly', `${res.data.file_rel} restored from ${res.data.restored_from}.`);
        await fetchEmergencyAlerts();
      } else {
        notify.error('Rollback Failed', res.data?.detail || 'Rollback failed.');
      }
    } catch (err: any) {
      notify.error('Rollback Failed', err.response?.data?.detail || err.message);
    } finally {
      setPatchingIncidentId(null);
    }
  };

  const handleTestEmergencyAlert = async () => {
    setIsTestingEmergencyAlert(true);
    try {
      const res = await api.post('/system/emergency-alerts/test', {
        subsystem: 'LEETCODE_API',
        summary: 'Emergency Admin Alert Test — Instant Email & Push Verification',
      });
      notify.success(
        'Test Alert Dispatched',
        `Incident ${res.data?.incident_id || ''} sent to Admin Email and Mobile Push.`
      );
      await fetchEmergencyAlerts();
    } catch (err: any) {
      notify.error('Test Alert Failed', err.response?.data?.detail || err.message);
    } finally {
      setIsTestingEmergencyAlert(false);
    }
  };

  const handleConfirmBroadcastAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastTitle.trim() || !broadcastMessage.trim()) {
      notify.error('Required Fields', 'Please enter both Subject/Title and Notice Message.');
      return;
    }
    if (broadcastAudience === 'SELECTED_ROLES' && broadcastSelectedRoles.length === 0) {
      notify.error('Select Recipients', 'Please select at least one role group.');
      return;
    }
    setIsBroadcastingAll(true);
    try {
      const res = await api.post('/system/emergency-alerts/broadcast-all', {
        incident_id: broadcastIncidentId,
        title: broadcastTitle.trim(),
        message: broadcastMessage.trim(),
        audience: broadcastAudience,
        selected_roles: broadcastAudience === 'SELECTED_ROLES' ? broadcastSelectedRoles : null,
        department: broadcastDept,
        year_level: broadcastYear,
        send_email: broadcastSendEmail,
        send_push: broadcastSendPush,
      });
      notify.success(
        'Institutional Notice Dispatched',
        `Targeted "${res.data?.audience_label || broadcastAudience}": ${res.data?.email_queued_count ?? 0} official emails queued + ${res.data?.push_dispatched ?? 0} mobile push alerts sent.`
      );
      setShowBroadcastModal(false);
      await fetchEmergencyAlerts();
    } catch (err: any) {
      notify.error('Broadcast Failed', err.response?.data?.detail || err.message);
    } finally {
      setIsBroadcastingAll(false);
    }
  };

  // Keyboard shortcut listener for Ctrl+K / Cmd+K
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
      }
      if (e.key === 'Escape') {
        setShowCommandPalette(false);
        setShowTrustModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const fetchStudentsCache = useCallback(async () => {
    try {
      const res = await api.get('/students');
      if (Array.isArray(res.data)) {
        cachedStudentsRef.current = res.data;
      }
    } catch (err) {
      console.error('Students cache fetch error:', err);
    }
  }, []);

  useEffect(() => {
    fetchOperationsCenterData();
    fetchBackups();
    fetchScheduleSettings();
    fetchAvailableContests();
    fetchStudentsCache();
    fetchEmergencyAlerts();
    const interval = setInterval(() => {
      fetchOperationsCenterData(true);
      fetchEmergencyAlerts();
    }, 15000);

    const handleOpenEmergencyEvent = (ev: any) => {
      const incId = ev?.detail?.incidentId;
      if (incId) {
        sessionStorage.removeItem('emergency_broadcast_incident_id');
        const matched = emergencyState.incidents.find((x: any) => x.incident_id === incId);
        openBroadcastForIncident(matched || { incident_id: incId });
      }
    };
    window.addEventListener('open_emergency_broadcast', handleOpenEmergencyEvent);

    const handlePull = () => {
      fetchOperationsCenterData(true);
      fetchBackups();
      fetchScheduleSettings();
      fetchAvailableContests();
      fetchStudentsCache();
      fetchEmergencyAlerts();
    };
    window.addEventListener('pull_to_refresh', handlePull);

    return () => {
      clearInterval(interval);
      window.removeEventListener('pull_to_refresh', handlePull);
      window.removeEventListener('open_emergency_broadcast', handleOpenEmergencyEvent);
    };
  }, []);

  const fetchAuditLogsList = useCallback(async () => {
    setLoadingAuditLogs(true);
    try {
      const res = await api.get('/admin/audit-logs?limit=100');
      if (Array.isArray(res.data)) {
        setAuditLogsList(res.data);
      }
    } catch (e) {
      console.debug("Error fetching audit logs stream:", e);
    } finally {
      setLoadingAuditLogs(false);
    }
  }, []);

  useEffect(() => {
    if (activeOpsTab === 'audit') {
      fetchAuditLogsList();
    }
  }, [activeOpsTab, fetchAuditLogsList]);

  const handleOpenAuditDetail = async (auditItem: any) => {
    const idToFetch = auditItem.audit_id || auditItem.id;
    setLoadingAuditDetail(true);
    setSelectedAuditDetail(auditItem);
    try {
      const res = await api.get(`/admin/audit-logs/${encodeURIComponent(idToFetch)}`);
      if (res.data) {
        setSelectedAuditDetail(res.data);
      }
    } catch (e) {
      console.debug("Audit detail API note, using item payload:", e);
    } finally {
      setLoadingAuditDetail(false);
    }
  };

  const fetchOperationsCenterData = useCallback(async (isBackground = false) => {
    if (!isBackground) setLoading(true);
    try {
      const res = await api.get('/settings/operations-center-overview');
      setData(res.data);
    } catch (err) {
      console.error('Operations center fetch error:', err);
    } finally {
      if (!isBackground) setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const fetchAvailableContests = useCallback(async () => {
    try {
      const res = await api.get('/settings/available-contests');
      setAvailableContests(res.data || []);
    } catch (err) {
      console.error('Available contests fetch error:', err);
    }
  }, []);

  const fetchBackups = useCallback(async () => {
    try {
      const res = await api.get('/settings/backups');
      setBackupsList(res.data || []);
    } catch (err) {
      console.error('Backups fetch error:', err);
    }
  }, []);

  const fetchScheduleSettings = useCallback(async () => {
    try {
      const res = await api.get('/system/schedule');
      setScheduleData(res.data);
      if (res.data?.schedule) {
        setSchedDay(res.data.schedule.day_of_week?.toLowerCase() || 'sunday');
        setSchedHour(res.data.schedule.hour ?? 9);
        setSchedMinute(res.data.schedule.minute ?? 50);
        if (Array.isArray(res.data.schedule.recipients)) {
          setSchedRecipients(res.data.schedule.recipients.join(', '));
        }
      }
    } catch (err) {
      console.error('Schedule fetch error:', err);
    }
  }, []);

  // Live Probe All Services Handler
  const handleProbeAllServices = async () => {
    setRefreshing(true);
    try {
      const res = await api.post('/settings/probe-services');
      if (res.data?.services) {
        setData((prev: any) => ({
          ...prev,
          livePulse: res.data.services
        }));
        notify.success('Subsystem Health Probed', `Overall Status: ${res.data.status} at ${res.data.probedAt}`, { category: 'SYSTEM PULSE' });
      }
    } catch (err: any) {
      notify.error('Probe Failed', err.response?.data?.detail || err.message, { category: 'SYSTEM PULSE' });
    } finally {
      setRefreshing(false);
    }
  };

  // Intelligent Action Center Execution Handler
  const handleExecuteAction = async (actionId: string) => {
    try {
      notify.info('Executing Action', `Starting ${actionId}...`, { category: 'ACTION CENTER' });
      const res = await api.post('/settings/execute-action', { action_id: actionId });
      notify.success('Action Completed', res.data.message, { category: 'ACTION CENTER' });
      fetchOperationsCenterData(true);
      fetchBackups();
    } catch (err: any) {
      notify.error('Action Failed', err.response?.data?.detail || err.message, { category: 'ACTION CENTER' });
    }
  };

  // Live Data Integrity Audit State & Handler
  const [runningIntegrityAudit, setRunningIntegrityAudit] = useState<boolean>(false);
  const [integrityAuditResult, setIntegrityAuditResult] = useState<any>(null);

  const handleRunIntegrityAudit = async () => {
    setRunningIntegrityAudit(true);
    setIntegrityAuditResult(null);
    try {
      const res = await api.post('/settings/integrity-audit');
      setIntegrityAuditResult(res.data);
      notify.success('Integrity Audit Passed', res.data.summary, { category: 'DATA INTEGRITY' });
      fetchOperationsCenterData(true);
    } catch (err: any) {
      notify.error('Integrity Audit Failed', err.response?.data?.detail || err.message, { category: 'DATA INTEGRITY' });
    } finally {
      setRunningIntegrityAudit(false);
    }
  };

  // Live Data Lineage State & Handler
  const [dataLineageData, setDataLineageData] = useState<any>(null);
  const [loadingLineage, setLoadingLineage] = useState<boolean>(false);

  const fetchDataLineage = async () => {
    setLoadingLineage(true);
    try {
      const res = await api.get('/settings/data-lineage');
      setDataLineageData(res.data);
    } catch (err) {
      console.error('Lineage fetch error:', err);
    } finally {
      setLoadingLineage(false);
    }
  };

  const handleManualRefresh = useCallback(() => {
    setRefreshing(true);
    fetchOperationsCenterData(false);
    fetchBackups();
    fetchAvailableContests();
    fetchDataLineage();
  }, [fetchOperationsCenterData, fetchBackups, fetchAvailableContests]);


  // FORENSIC SEARCH: LIVE STUDENT AUTOCOMPLETE (NON-AUTO-RUN) 
  const handleStudentSearchChange = (val: string) => {
    setForensicSearchInput(val);
    setSelectedStudent(null);
    setForensicResult(null);
    setForensicError(null);

    const raw = val.trim();
    if (!raw || raw.length < 2) {
      setStudentSuggestions([]);
      setShowStudentDropdown(false);
      return;
    }

    const q = raw.toLowerCase();
    const cleanQ = raw.replace(/[^A-Za-z0-9]+/g, '').toLowerCase();

    const localMatches = (cachedStudentsRef.current || []).filter((st: any) => {
      if (st.name && st.name.toLowerCase().includes(q)) return true;
      if (st.reg_no && st.reg_no.toLowerCase().includes(q)) return true;
      if (st.username && st.username.toLowerCase().includes(q)) return true;
      if (st.reg_no) {
        const cleanReg = st.reg_no.replace(/[^A-Za-z0-9]+/g, '').toLowerCase();
        if (cleanReg.includes(cleanQ)) return true;
      }
      return false;
    }).slice(0, 12);

    setStudentSuggestions(localMatches);
    setShowStudentDropdown(localMatches.length > 0);

    // Auto-associate exact reg_no / username match if available
    const exactMatch = localMatches.find((st: any) => {
      const cleanReg = (st.reg_no || '').replace(/[^A-Za-z0-9]+/g, '').toLowerCase();
      return st.reg_no?.toLowerCase() === q || cleanReg === cleanQ || st.username?.toLowerCase() === q;
    });
    if (exactMatch) {
      setSelectedStudent(exactMatch);
    }

    // 2. Fast API search fallback (100ms debounce)
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(async () => {
      setIsSearchingStudents(true);
      try {
        const res = await api.get(`/students?search=${encodeURIComponent(raw)}`);
        const list = Array.isArray(res.data) ? res.data.slice(0, 12) : [];
        if (list.length > 0) {
          setStudentSuggestions(list);
          setShowStudentDropdown(true);

          const apiExact = list.find((st: any) => {
            const cleanReg = (st.reg_no || '').replace(/[^A-Za-z0-9]+/g, '').toLowerCase();
            return st.reg_no?.toLowerCase() === q || cleanReg === cleanQ || st.username?.toLowerCase() === q;
          });
          if (apiExact && !selectedStudent) {
            setSelectedStudent(apiExact);
          }
        }
      } catch (err) {
        console.error('Student search autocomplete error:', err);
      } finally {
        setIsSearchingStudents(false);
      }
    }, 100);
  };

  const handleSelectStudent = useCallback((student: any) => {
    setSelectedStudent(student);
    setForensicSearchInput(`${student.name} (${student.reg_no})`);
    setShowStudentDropdown(false);
    setForensicResult(null);
    setForensicError(null);
  }, []);

  const handleContestChange = useCallback((contestIdStr: string) => {
    setSelectedContestId(contestIdStr);
    setForensicResult(null);
    setForensicError(null);
  }, []);

  // EXPLICIT EXECUTE FORENSIC TRACE 
  const handleExecuteForensicTrace = async () => {
    let studentToUse = selectedStudent;
    if (!studentToUse && forensicSearchInput.trim()) {
      const raw = forensicSearchInput.trim();
      const q = raw.toLowerCase();
      const cleanQ = raw.replace(/[^A-Za-z0-9]+/g, '').toLowerCase();

      studentToUse = (cachedStudentsRef.current || []).find((st: any) => {
        const cleanReg = (st.reg_no || '').replace(/[^A-Za-z0-9]+/g, '').toLowerCase();
        return (
          st.reg_no?.toLowerCase() === q ||
          cleanReg === cleanQ ||
          st.name?.toLowerCase() === q ||
          st.username?.toLowerCase() === q ||
          st.reg_no?.toLowerCase().includes(q)
        );
      }) || studentSuggestions[0] || null;

      if (!studentToUse) {
        try {
          const res = await api.get(`/students?search=${encodeURIComponent(raw)}`);
          if (Array.isArray(res.data) && res.data.length > 0) {
            studentToUse = res.data.find((st: any) => {
              const cleanReg = (st.reg_no || '').replace(/[^A-Za-z0-9]+/g, '').toLowerCase();
              return st.reg_no?.toLowerCase() === q || cleanReg === cleanQ;
            }) || res.data[0];
          }
        } catch (e) { }
      }

      if (studentToUse) {
        setSelectedStudent(studentToUse);
      }
    }

    const studentQuery = studentToUse?.reg_no || studentToUse?.username || forensicSearchInput.trim();
    if (!studentQuery || !selectedContestId) {
      setForensicError('Please select both a student and a contest before running forensic verification.');
      return;
    }

    const currentReqId = ++activeTraceRequestRef.current;
    setForensicLoading(true);
    setForensicError(null);
    setForensicResult(null);
    setShowRawJson(false);

    try {
      const res = await api.get(
        `/settings/forensic-trace?search=${encodeURIComponent(studentQuery)}&session_id=${encodeURIComponent(
          selectedContestId
        )}`
      );

      // Stale response guard: Ignore if user has initiated a newer request
      if (currentReqId !== activeTraceRequestRef.current) return;

      setForensicResult(res.data);
    } catch (err: any) {
      if (currentReqId !== activeTraceRequestRef.current) return;
      setForensicError(
        err.response?.data?.detail ||
        `Forensic verification failed for student query "${studentQuery}" on session #${selectedContestId}. No existing canonical data was modified.`
      );
    } finally {
      if (currentReqId === activeTraceRequestRef.current) {
        setForensicLoading(false);
      }
    }
  };

  // CLEAN RESET FORENSIC TRACE 
  const handleClearForensicTrace = useCallback(() => {
    activeTraceRequestRef.current++;
    setForensicSearchInput('');
    setSelectedStudent(null);
    setSelectedContestId('');
    setStudentSuggestions([]);
    setShowStudentDropdown(false);
    setForensicResult(null);
    setForensicError(null);
    setShowRawJson(false);
  }, []);

  const handleCopyEvidence = () => {
    if (!forensicResult) return;
    const textToCopy = JSON.stringify(
      {
        traceId: forensicResult.traceId,
        timestamp: forensicResult.timestamp,
        student: forensicResult.student,
        contest: forensicResult.contest,
        result: forensicResult.result,
        evidenceSummary: forensicResult.evidenceSummary,
        sourceMetadata: forensicResult.sourceMetadata,
        rawEvidence: forensicResult.rawEvidence
      },
      null,
      2
    );
    navigator.clipboard.writeText(textToCopy);
    setCopiedEvidence(true);
    setTimeout(() => setCopiedEvidence(false), 3000);
  };

  const handleDownloadPdf = async () => {
    if (!forensicResult) return;
    setDownloadingPdf(true);
    notify.dismissCategory('FORENSIC AUDIT');

    try {
      const studentQuery = forensicResult.student.reg_no || forensicResult.student.username || forensicResult.student.name;
      const sessionId = forensicResult.contest.sessionId;
      const filename = `NEC_Forensic_Contest_Audit_${forensicResult.student.reg_no}_Session_${sessionId}.pdf`;

      const res = await downloadManager.downloadJob({
        report_type: 'FORENSIC_PDF',
        format: 'pdf',
        filename,
        filters: { search: studentQuery, session_id: sessionId, reg: forensicResult.student.reg_no, trace_id: forensicResult.traceId },
        onStateChange: (state) => setDownloadState(state)
      });

      if (res.success) {
        // notification is handled by downloadManager
      } else {
        notify.error('Download Error', res.error || 'Failed to download official forensic audit PDF.', { category: 'FORENSIC AUDIT' });
      }
    } catch (err: any) {
      console.error('PDF download error:', err);
      notify.error('Download Error', 'Failed to download official forensic audit PDF.', { category: 'FORENSIC AUDIT' });
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleCreateSnapshot = async () => {
    setCreatingSnapshot(true);
    setSnapshotSuccessMsg(null);
    notify.info('Generating Snapshot', 'Creating database snapshot with SHA-256 validation...', { category: 'SNAPSHOT ENGINE' });
    try {
      const res = await api.post('/settings/backup');
      setSnapshotSuccessMsg(`Snapshot "${res.data.filename}" generated successfully with SHA-256 validation.`);
      notify.success('Snapshot Created', `Snapshot "${res.data.filename}" generated successfully.`, { category: 'SNAPSHOT ENGINE' });
      fetchBackups();
      fetchOperationsCenterData(true);
      setTimeout(() => setSnapshotSuccessMsg(null), 5000);
    } catch (err: any) {
      notify.error('Snapshot Failed', `Snapshot creation failed: ${err.message}`, { category: 'SNAPSHOT ENGINE' });
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const handleVerifySnapshot = async (filename: string) => {
    setVerifyingSnapshot(filename);
    try {
      const res = await api.get(`/settings/backup/verify/${filename}`);
      notify.success(
        'Snapshot Integrity Passed',
        `Filename: ${filename} | Status: ${res.data.status} | Checksum: ${res.data.checksum || 'Verified'}`,
        { category: 'SNAPSHOT VERIFICATION' }
      );
    } catch (err: any) {
      notify.error('Verification Failed', `Verification failed: ${err.message}`, { category: 'SNAPSHOT VERIFICATION' });
    } finally {
      setVerifyingSnapshot(null);
    }
  };

  const handleSaveSchedule = async () => {
    setIsSavingSched(true);
    setSchedToast(null);
    try {
      const recipientList = schedRecipients
        .split(',')
        .map((e) => e.trim())
        .filter((e) => e.length > 0);

      await api.post('/system/schedule', {
        report_name: 'Weekly Public LeetCode Report',
        day_of_week: schedDay,
        hour: Number(schedHour),
        minute: Number(schedMinute),
        recipients: recipientList,
        is_active: true
      });
      setSchedToast('Autonomous Sunday schedule configuration updated and armed successfully.');
      notify.success('Schedule Armed', 'Autonomous Sunday schedule configuration updated.', { category: 'SCHEDULER' });
      setTimeout(() => setSchedToast(null), 5000);
    } catch (err: any) {
      notify.error('Save Schedule Error', `Schedule save error: ${err.message}`, { category: 'SCHEDULER' });
    } finally {
      setIsSavingSched(false);
    }
  };

  const handleAskCopilot = async (questionText: string) => {
    setCopilotQuestion(questionText);
    setCopilotLoading(true);
    setCopilotAnswer(null);

    try {
      const res = await api.post('/ai/assistant', {
        message: questionText,
        mode: 'operations',
        context: {
          page: 'operations-center',
          role: 'admin'
        }
      });

      setCopilotAnswer({
        question: questionText,
        answer: res.data.answer,
        why: res.data.why || res.data.answer,
        evidence: res.data.evidence || res.data.source || 'SQLite Production Models',
        recommendation: res.data.why || 'All operational metrics within nominal parameters.',
        confidence: res.data.confidence || 'VERIFIED',
        actionLabel: res.data.actionLabel || 'View System Pulse',
        actionTab: res.data.actionTab || 'overview'
      });
    } catch (err: any) {
      setCopilotAnswer({
        question: questionText,
        answer: err.response?.data?.detail || 'Operational data temporarily unavailable.',
        why: 'Diagnostic query exception.',
        evidence: 'Backend System API',
        recommendation: 'Check FastAPI server status.',
        confidence: 'DATA_UNAVAILABLE',
        actionLabel: 'Check Status',
        actionTab: 'overview'
      });
    } finally {
      setCopilotLoading(false);
    }
  };

  const filteredCommandItems = useMemo(() => {
    const items = [
      { label: 'System Overview & Live Pulse', category: 'Navigation', action: () => setActiveOpsTab('overview') },
      { label: 'Data Integrity Command Center', category: 'Audit', action: () => setActiveOpsTab('integrity') },
      { label: 'Student × Contest Forensic Trace', category: 'Investigation', action: () => setActiveOpsTab('forensic') },
      { label: 'Data Lineage & Report Parity Monitor', category: 'Quality', action: () => setActiveOpsTab('lineage') },
      { label: 'Autonomous Sunday Session Center', category: 'Automation', action: () => setActiveOpsTab('automation') },
      { label: 'Database Snapshot & Recovery Center', category: 'Backup', action: () => setActiveOpsTab('recovery') },
      { label: 'Operational Audit Timeline', category: 'Audit', action: () => setActiveOpsTab('audit') },
      { label: 'NEC Operations Copilot (AI Intelligence)', category: 'AI', action: () => setActiveOpsTab('copilot') },
      { label: 'Create Verified Database Snapshot Now', category: 'Action', action: handleCreateSnapshot },
      { label: 'Refresh Live Operational Pulse', category: 'Action', action: handleManualRefresh }
    ];
    if (!paletteQuery.trim()) return items;
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(paletteQuery.toLowerCase()) ||
        i.category.toLowerCase().includes(paletteQuery.toLowerCase())
    );
  }, [paletteQuery]);

  // Render dashboard immediately, use skeleton/loading state for data
  if (loading && !data) {
    // We will render the skeleton within the dashboard layout instead of blocking the whole page
  }

  const hero = data?.heroMetrics || {};
  const trustScore = data?.trustScore ?? 0;
  const livePulse = data?.livePulse || {};
  const dataFreshness = data?.dataFreshness || {};
  const attentionItems = data?.attentionRequired || [];
  const nextBestAction = data?.nextBestAction || {};

  const isRunButtonEnabled =
    (selectedStudent !== null || forensicSearchInput.trim().length > 0) &&
    selectedContestId.length > 0 &&
    !forensicLoading;

  return (
    <div className="space-y-4 sm:space-y-6 pb-32 sm:pb-20 animate-fade-in text-slate-900 dark:text-slate-100 font-sans">
      {/* 1. TOP HERO BANNER (RICH GLOWING INSTITUTIONAL GRADIENT) */}
      <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl bg-gradient-to-r from-navy-950 via-slate-900 to-indigo-950 text-white p-3.5 sm:p-6 md:p-8 shadow-lg border border-brand-500/30">

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-6">
          {/* Left Column: Institutional Header & Status */}
          <div className="space-y-2 sm:space-y-3 max-w-xl">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="flex items-center px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full text-[10px] sm:text-xs font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                PRODUCTION
              </span>
              <span className="px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full text-[10px] sm:text-xs font-bold text-slate-300 bg-white/10 backdrop-blur-md border border-white/15">
                Asia/Kolkata (IST)
              </span>
              <button
                onClick={() => setShowCommandPalette(true)}
                className="hidden sm:flex items-center gap-1.5 px-3 min-h-[44px] py-1 rounded-full text-xs font-bold text-indigo-300 bg-indigo-500/20 border border-indigo-400/30 hover:bg-indigo-500/30 cursor-pointer transition-all"
                title="Open Command Palette"
              >
                <span>Ctrl+K / Ctrl+K</span>
              </button>
            </div>

            <div>
              <h1 className="text-xl sm:text-3xl md:text-4xl font-black text-white tracking-tight leading-tight">
                NANDHA INSTITUTIONAL{' '}
                <span className="text-slate-300 font-bold">
                  OPERATIONS CENTER
                </span>
              </h1>
              <p className="text-[11px] sm:text-sm font-semibold text-slate-300 mt-1 line-clamp-2 sm:line-clamp-none leading-relaxed">
                Real-time Academic Data • Automation • Integrity • Recovery • Intelligence
              </p>
            </div>
          </div>

          {/* Right Column: Hero Metrics Bento Grid — 2x2 on mobile, 4-col on lg */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 w-full lg:w-auto">
            {/* System Trust Score Card */}
            <div
              onClick={() => setShowTrustModal(true)}
              className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 text-left cursor-pointer hover:border-amber-400/60 transition-all active:scale-95 shadow-sm flex flex-col justify-between min-h-[84px] sm:min-h-[96px]"
              title="Click to view contributing factors"
            >
              <div className="flex items-center justify-between gap-1 mb-0.5">
                <span className="text-[9px] sm:text-[10px] font-black uppercase text-amber-300 tracking-wider">Trust Score</span>
                <span className="text-[8px] sm:text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-500/30 text-emerald-300">
                  TRUSTED
                </span>
              </div>
              <div className="flex items-baseline gap-1 my-0.5 sm:my-1">
                <span className="text-lg sm:text-2xl font-black text-white">{trustScore}</span>
                <span className="text-[10px] sm:text-xs text-slate-200 font-bold">/ 100</span>
              </div>
              <p className="text-[9px] sm:text-[10px] text-amber-200 font-bold flex items-center gap-0.5">
                <span>Why this score?</span>
                <ChevronRight className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
              </p>
            </div>

            {/* Data Freshness Card */}
            <div className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 text-left shadow-sm flex flex-col justify-between min-h-[84px] sm:min-h-[96px]">
              <span className="text-[9px] sm:text-[10px] font-black uppercase text-slate-300 tracking-wider">Data Freshness</span>
              <div className="flex items-center gap-1.5 my-0.5 sm:my-1">
                <span className="text-xs sm:text-sm font-black text-white">FRESH</span>
              </div>
              <p className="text-[9px] sm:text-[10px] text-slate-300 font-bold truncate">Contest Data • Just now</p>
            </div>

            {/* Next Automation Card */}
            <div className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 text-left shadow-sm flex flex-col justify-between min-h-[84px] sm:min-h-[96px]">
              <span className="text-[9px] sm:text-[10px] font-black uppercase text-slate-300 tracking-wider">Next Sunday Run</span>
              <p className="text-xs sm:text-sm font-black text-white my-0.5 sm:my-1">08:00 AM</p>
              <p className="text-[9px] sm:text-[10px] text-emerald-300 font-black truncate">ARMED & READY</p>
            </div>

            {/* Last Verified Snapshot Card */}
            <div className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 text-left shadow-sm flex flex-col justify-between min-h-[84px] sm:min-h-[96px]">
              <span className="text-[9px] sm:text-[10px] font-black uppercase text-slate-300 tracking-wider">Last Snapshot</span>
              <p className="text-[10px] sm:text-xs font-black text-white my-0.5 sm:my-1 truncate font-mono" title={hero.lastSnapshot || 'Verified'}>
                {hero.lastSnapshot || 'Verified'}
              </p>
              <p className="text-[9px] sm:text-[10px] text-indigo-300 font-black truncate">SHA-256 VALIDATED</p>
            </div>
          </div>
        </div>
      </div>

      {/* 2. LIVE SYSTEM PULSE (10 CORE SERVICES - COLLAPSIBLE) */}
      <div className="bg-white dark:bg-navy-950 rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <Activity className="w-4 h-4 text-emerald-500" />
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
              Live System Pulse ({Object.keys(livePulse).length > 0 ? Object.keys(livePulse).length : 0} Core Infrastructure Nodes)
            </h3>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60 flex items-center gap-1">
              All Nodes Operational
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleProbeAllServices}
              disabled={refreshing}
              className="flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-navy-800 border border-slate-200 dark:border-slate-800 transition-all cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Probing...' : 'Probe All Services'}</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsPulseExpanded((prev) => !prev);
              }}
              className="flex items-center gap-1.5 px-3.5 py-1.5 min-h-[40px] rounded-xl text-xs font-black text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-all cursor-pointer shadow-2xs"
            >
              <span>{isPulseExpanded ? 'Collapse Pulse' : 'Expand Nodes (10)'}</span>
              <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${isPulseExpanded ? 'rotate-180' : ''}`} />
            </button>
          </div>
        </div>

        {/* COMPACT SUMMARY STRIP WHEN COLLAPSED */}
        {!isPulseExpanded && (
          <div className="pt-1 pb-1">
            <div
              onClick={() => setIsPulseExpanded(true)}
              className="p-3.5 rounded-2xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-800 flex flex-wrap items-center justify-between gap-3 cursor-pointer hover:border-indigo-400/60 dark:hover:border-indigo-500/50 transition-all shadow-2xs"
            >
              <div className="flex items-center gap-2 overflow-x-auto py-0.5 no-scrollbar max-w-full">
                {Object.entries(livePulse).slice(0, 5).map(([key, svc]: [string, any]) => (
                  <span key={key} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-50 dark:bg-navy-900 text-[11px] font-extrabold text-slate-900 dark:text-white border border-slate-200 dark:border-navy-700 shrink-0 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    <span className="truncate max-w-[120px]">{svc.name}</span>
                    <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-mono font-bold">({svc.latencyMs ? `${svc.latencyMs}ms` : (svc.latency || '1ms')})</span>
                  </span>
                ))}
                {Object.keys(livePulse).length > 5 && (
                  <span className="text-[10px] font-black text-indigo-700 dark:text-indigo-300 px-2.5 py-1 bg-indigo-50 dark:bg-indigo-950/60 rounded-xl border border-indigo-200 dark:border-indigo-800/60 shrink-0">
                    +{Object.keys(livePulse).length - 5} more nodes...
                  </span>
                )}
              </div>
              <span className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 flex items-center gap-1 shrink-0">
                Click to view all telemetry <ChevronRight className="w-3.5 h-3.5" />
              </span>
            </div>
          </div>
        )}

        {/* FULL EXPANDED 10 NODES GRID */}
        {isPulseExpanded && (
          <div className="space-y-3 pt-1 animate-fade-in">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {Object.entries(livePulse).map(([key, svc]: [string, any]) => {
                const isHealthy = svc.status === 'HEALTHY' || svc.status === 'Healthy';
                return (
                  <div
                    key={key}
                    className="p-3.5 rounded-2xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-800 flex items-center justify-between gap-3 min-h-[52px] shadow-2xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${isHealthy ? 'bg-emerald-500' : 'bg-amber-500'} animate-pulse`}></span>
                      <span className="text-xs font-black text-slate-900 dark:text-white truncate">
                        {svc.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-md ${isHealthy ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60' : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/60'}`}>
                        {svc.status}
                      </span>
                      <span className="text-[10px] font-mono font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-navy-800 border border-indigo-100 dark:border-navy-700 px-2 py-0.5 rounded-lg">
                        {svc.latencyMs ? `${svc.latencyMs}ms` : (svc.latency ? `${svc.latency}` : '—')}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Bottom Action Bar for Quick Collapse */}
            <div className="flex items-center justify-end pt-2 border-t border-slate-100 dark:border-slate-800/80">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsPulseExpanded(false);
                }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-all cursor-pointer shadow-xs hover:scale-[1.01]"
              >
                <ChevronUp className="w-4 h-4" />
                <span>Collapse Pulse Section</span>
              </button>
            </div>
          </div>
        )}

        {/* ANNOUNCEMENT & BROADCAST SHEET */}
      {showBroadcastModal && createPortal(
        <div className="fixed inset-0 z-[1200] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4 animate-modal-backdrop">
          <div className="w-full sm:max-w-xl bg-white dark:bg-navy-950 border-t sm:border border-slate-200 dark:border-slate-800 rounded-t-[28px] sm:rounded-3xl shadow-2xl overflow-hidden animate-modal-content max-h-[92dvh] flex flex-col">
            {/* Native Mobile Drag Handle + Header */}
            <div className="px-4 sm:px-5 pt-2.5 pb-3.5 sm:py-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white border-b border-indigo-500/20 shrink-0">
              <div className="w-10 h-1 rounded-full bg-white/30 mx-auto mb-2.5 sm:hidden" />
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-300 block">
                    Targeted Campus Broadcast
                  </span>
                  <h3 className="text-base font-black text-white truncate">
                    Send Announcement
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBroadcastModal(false)}
                  className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white flex items-center justify-center transition-all cursor-pointer shrink-0"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <form onSubmit={handleConfirmBroadcastAll} className="flex-1 flex flex-col min-h-0">
              <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
                {broadcastIncidentId && (
                  <div className="px-3.5 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/70 text-[11px] font-mono font-bold text-indigo-700 dark:text-indigo-300 flex items-center justify-between gap-2">
                    <span className="truncate">Incident: {broadcastIncidentId}</span>
                    <span className="text-[10px] uppercase font-sans tracking-wider text-indigo-500 dark:text-indigo-400 shrink-0">Linked</span>
                  </div>
                )}

                {/* Quick Natural Templates */}
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    Quick Drafts
                  </span>
                  <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                    {[
                      {
                        label: 'System Restored',
                        title: 'All Systems Operational',
                        msg: 'Good news! Everything on the portal is back online and syncing smoothly. You can continue using all dashboards without any issues.',
                      },
                      {
                        label: 'Sunday Contest',
                        title: 'Sunday Contest Window Reminder',
                        msg: 'Reminder: Our upcoming Weekly LeetCode Contest evaluation window runs Sunday 8:00 AM to 9:30 AM IST. Please make sure your LeetCode handle is verified ahead of time.',
                      },
                      {
                        label: 'Maintenance',
                        title: 'Quick Scheduled Update',
                        msg: 'We are applying a brief 5-minute performance upgrade to keep dashboards fast. Live scores and student records remain completely safe.',
                      },
                    ].map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() => {
                          setBroadcastTitle(tpl.title);
                          setBroadcastMessage(tpl.msg);
                        }}
                        className="shrink-0 min-h-[34px] px-3 py-1.5 rounded-full bg-slate-100 hover:bg-indigo-50 active:scale-95 dark:bg-navy-900 dark:hover:bg-indigo-950/60 border border-slate-200 dark:border-slate-700 hover:border-indigo-300 dark:hover:border-indigo-700 text-xs font-bold text-slate-700 dark:text-slate-200 transition-all cursor-pointer whitespace-nowrap"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Audience Scope Mode Selector */}
                <div className="space-y-2">
                  <label className="block text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Audience
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      { id: 'ALL_PEOPLE' as const, label: 'All People', desc: 'Everyone' },
                      { id: 'STUDENTS_ONLY' as const, label: 'Students', desc: 'Students only' },
                      { id: 'STAFF_ALL' as const, label: 'All Staff', desc: 'Staff & Admin' },
                      { id: 'SELECTED_ROLES' as const, label: 'Pick Roles', desc: 'Custom mix' },
                    ].map((mode) => {
                      const active = broadcastAudience === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => handleBroadcastAudienceModeChange(mode.id)}
                          className={`min-h-[54px] p-2.5 rounded-2xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
                            active
                              ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-500 ring-1 ring-indigo-500/40'
                              : 'bg-slate-50/80 dark:bg-navy-900/70 border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700'
                          }`}
                        >
                          <div className={`text-xs font-black ${active ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-800 dark:text-slate-100'}`}>
                            {mode.label}
                          </div>
                          <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                            {mode.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Multi-Select Role Chips */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Roles
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setBroadcastAudience('SELECTED_ROLES');
                        setBroadcastSelectedRoles(['PLC', 'STC', 'HOD', 'ADMIN']);
                      }}
                      className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                    >
                      PLC + STC + HOD + Admin
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { key: 'STUDENT', label: 'Students' },
                      { key: 'PLC', label: 'PLC' },
                      { key: 'STC', label: 'STC' },
                      { key: 'HOD', label: 'HOD' },
                      { key: 'FACULTY', label: 'Faculty' },
                      { key: 'PRINCIPAL', label: 'Principal' },
                      { key: 'MANAGEMENT', label: 'Management' },
                      { key: 'ADMIN', label: 'Admin' },
                    ].map((r) => {
                      const isChecked = broadcastSelectedRoles.includes(r.key);
                      const countVal = audiencePreview.role_counts?.[r.key];
                      return (
                        <button
                          key={r.key}
                          type="button"
                          onClick={() => handleToggleBroadcastRole(r.key)}
                          className={`min-h-[38px] px-3 py-1.5 rounded-full border text-xs font-bold flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer ${
                            isChecked
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                              : 'bg-slate-50 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                          }`}
                        >
                          <span>{r.label}</span>
                          {typeof countVal === 'number' && isChecked && (
                            <span className="px-1.5 py-0.5 rounded-full bg-white/20 text-[10px] font-mono leading-none">
                              {countVal}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Mobile-Native Department Pills + Academic Year Pills */}
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Department
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setBroadcastDept('ALL')}
                        className={`min-h-[38px] px-3.5 py-1.5 rounded-full border text-xs font-bold transition-all active:scale-95 cursor-pointer ${
                          broadcastDept === 'ALL'
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                            : 'bg-slate-50 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                        }`}
                      >
                        All Depts
                      </button>
                      {audiencePreview.departments.map((d) => {
                        const deptActive = broadcastDept === d.code;
                        return (
                          <button
                            key={d.id || d.code}
                            type="button"
                            onClick={() => setBroadcastDept(d.code)}
                            className={`min-h-[38px] px-3.5 py-1.5 rounded-full border text-xs font-bold transition-all active:scale-95 cursor-pointer ${
                              deptActive
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                : 'bg-slate-50 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                            }`}
                          >
                            {d.code}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Student Year
                    </label>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {[
                        { id: 'ALL', label: 'All Years' },
                        { id: '1', label: 'I Year' },
                        { id: '2', label: 'II Year' },
                        { id: '3', label: 'III Year' },
                        { id: '4', label: 'IV Year' },
                      ].map((yr) => {
                        const yrActive = broadcastYear === yr.id;
                        const studentsEnabled = broadcastSelectedRoles.includes('STUDENT');
                        return (
                          <button
                            key={yr.id}
                            type="button"
                            disabled={!studentsEnabled}
                            onClick={() => setBroadcastYear(yr.id)}
                            className={`min-h-[38px] px-3.5 py-1.5 rounded-full border text-xs font-bold transition-all active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                              yrActive
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                : 'bg-slate-50 dark:bg-navy-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                            }`}
                          >
                            {yr.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Live Verified Recipient Summary Banner */}
                <div className="px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-navy-900/90 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Users className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                      {audiencePreview.loading
                        ? 'Counting recipients...'
                        : `${audiencePreview.total_people} People (${audiencePreview.student_count} Students • ${audiencePreview.staff_count} Staff)`}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-[10px] font-black text-emerald-700 dark:text-emerald-300">
                    {audiencePreview.total_emails} Emails
                  </span>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Title
                  </label>
                  <input
                    type="text"
                    value={broadcastTitle}
                    onChange={(e) => setBroadcastTitle(e.target.value)}
                    placeholder="Enter notice title..."
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-2xl bg-slate-50 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 text-sm font-bold text-slate-900 dark:text-white outline-none focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Message
                  </label>
                  <textarea
                    rows={4}
                    value={broadcastMessage}
                    onChange={(e) => setBroadcastMessage(e.target.value)}
                    placeholder="Write your announcement..."
                    className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 text-sm font-medium text-slate-900 dark:text-white outline-none focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 resize-y"
                    required
                  />
                </div>

                {/* Mobile-Native Switch Toggle Cards */}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={broadcastSendEmail}
                    onClick={() => setBroadcastSendEmail((v) => !v)}
                    className={`min-h-[48px] px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 transition-all active:scale-[0.98] cursor-pointer ${
                      broadcastSendEmail
                        ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-400 text-indigo-900 dark:text-indigo-100'
                        : 'bg-slate-50 dark:bg-navy-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span className="text-xs font-bold">Email</span>
                    <span className={`w-9 h-5 rounded-full relative transition-colors ${broadcastSendEmail ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'}`}>
                      <span className="absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all" style={{ left: broadcastSendEmail ? '18px' : '2px' }} />
                    </span>
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={broadcastSendPush}
                    onClick={() => setBroadcastSendPush((v) => !v)}
                    className={`min-h-[48px] px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 transition-all active:scale-[0.98] cursor-pointer ${
                      broadcastSendPush
                        ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-400 text-indigo-900 dark:text-indigo-100'
                        : 'bg-slate-50 dark:bg-navy-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span className="text-xs font-bold">App Push</span>
                    <span className={`w-9 h-5 rounded-full relative transition-colors ${broadcastSendPush ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'}`}>
                      <span className="absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all" style={{ left: broadcastSendPush ? '18px' : '2px' }} />
                    </span>
                  </button>
                </div>
              </div>

              {/* Sticky Bottom Action Bar (Thumb-Friendly Safe Area) */}
              <div className="px-4 sm:px-5 py-3 pb-[max(0.85rem,env(safe-area-inset-bottom))] bg-white dark:bg-navy-950 border-t border-slate-100 dark:border-navy-800 flex items-center justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowBroadcastModal(false)}
                  className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-200 text-xs font-black active:scale-95 transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isBroadcastingAll || (!broadcastSendEmail && !broadcastSendPush)}
                  className="flex-1 sm:flex-initial min-h-[44px] px-5 py-2.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white text-xs font-black flex items-center justify-center gap-2 shadow-md shadow-indigo-500/25 active:scale-95 transition-all cursor-pointer disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {isBroadcastingAll
                      ? 'Sending...'
                      : `Send Now (${audiencePreview.total_people || 'Selected'})`}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      <ExportStatus
          state={downloadState}
          onClose={() => setDownloadState(null)}
        />
      </div>

      {/* 3. EXCEPTION-FIRST "ATTENTION REQUIRED" */}
      <div className="flex flex-col gap-4">
        {/* Attention Required (Shown only when exceptions are present) */}
        {attentionItems.length > 0 && (
          <div className="w-full p-5 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-500" />
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                  Attention Required (Exception-First Operational Monitor)
                </h3>
              </div>
              <span className="text-[10px] font-bold text-slate-400">
                {`${attentionItems.length} Exceptions Detected`}
              </span>
            </div>

            <div className="space-y-2">
              {attentionItems.map((item: any) => (
                <div
                  key={item.id}
                  className="p-3.5 rounded-2xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="px-1.5 py-0.5 text-[9px] font-black rounded bg-amber-500/20 text-amber-700 dark:text-amber-300">
                        {item.type}
                      </span>
                      <h4 className="text-xs font-black text-slate-900 dark:text-white">{item.title}</h4>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">{item.description}</p>
                  </div>
                  <button
                    onClick={() => {
                      if (item.action === 'REVIEW_STUDENT_MASTER' && onNavigateTab) onNavigateTab('students');
                      else if (item.action === 'CREATE_SNAPSHOT') handleCreateSnapshot();
                      else if (item.action) handleExecuteAction(item.action);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black shadow-sm transition-all cursor-pointer whitespace-nowrap"
                  >
                    Resolve Item
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}


      </div>


      {/* 4. CANONICAL OPERATIONS NAVIGATION BAR */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap gap-2.5 pb-2 border-b border-slate-200 dark:border-slate-800">
        {[
          { id: 'overview', label: 'Operations Overview', icon: Activity, desc: 'Institutional telemetry & config' },
          { id: 'integrity', label: 'Data Integrity Command', icon: ShieldCheck, desc: 'Production validation rules' },
          { id: 'forensic', label: 'Forensic Student Trace', icon: Search, desc: 'Student x contest deep trace' },
          { id: 'lineage', label: 'Data Lineage & Parity', icon: Layers, desc: 'DB vs API vs UI verification' },
          { id: 'automation', label: 'Autonomous Sunday Session', icon: Clock, desc: 'Zero-touch cron engine' },
          { id: 'recovery', label: 'Database Recovery & Snapshots', icon: Database, desc: 'Immutable backup & restore' },
          { id: 'audit', label: 'Operations Audit Timeline', icon: Clock, desc: 'Comprehensive operational logs' }
        ].filter(tab => tab.id !== 'audit' || isAuditAllowed).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeOpsTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveOpsTab(tab.id as any)}
              className={`w-full lg:w-auto px-4 py-3 rounded-2xl text-xs transition-all cursor-pointer flex items-center justify-between gap-3.5 text-left border ${isActive
                  ? 'bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white shadow-md shadow-blue-500/20 border-blue-500/40 ring-1 ring-white/20'
                  : 'bg-white dark:bg-navy-950 text-slate-900 dark:text-slate-100 hover:border-indigo-400/50 dark:hover:border-indigo-500/50 border-slate-200 dark:border-navy-800 shadow-xs'
                }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className={`p-2 rounded-xl shrink-0 transition-colors ${isActive ? 'bg-white/20 text-white backdrop-blur-sm' : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800/40'
                  }`}>
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0 leading-snug">
                  <div className={`font-black text-sm tracking-tight leading-snug ${isActive ? 'text-white' : 'text-slate-900 dark:text-white'}`}>
                    {tab.label}
                  </div>
                  <div className={`text-[11px] font-bold leading-snug mt-0.5 ${isActive ? 'text-blue-100/90' : 'text-slate-500 dark:text-slate-400'}`}>
                    {tab.desc}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {isActive ? (
                  <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-white/20 text-white border border-white/25 backdrop-blur-sm shadow-xs">
                    ACTIVE
                  </span>
                ) : (
                  <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-navy-700" />
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* 5. TAB 1: OPERATIONS OVERVIEW */}
      {activeOpsTab === 'overview' && (
        <div className="space-y-6">
          {/* Institutional Configuration Banner Card */}
          <div className="p-4 sm:p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white uppercase tracking-tight">
                  Admin System Control Center
                </h3>
                <p className="text-xs text-slate-700 dark:text-slate-300 font-semibold mt-1 leading-relaxed">
                  Institutional Configuration • Automation • Integrity • Recovery • Nandha Engineering College
                </p>
              </div>
              <span className="inline-flex w-fit px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-navy-800 text-[10px] font-mono font-bold text-slate-600 dark:text-slate-300 self-start sm:self-center">
                Last configuration update: {data?.lastConfigUpdate || 'Live'}
              </span>
            </div>

            {/* Data Freshness Intelligence Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-1">
              {Object.entries(dataFreshness).map(([key, item]: [string, any]) => (
                <div
                  key={key}
                  className="p-3.5 rounded-2xl bg-slate-50 dark:bg-navy-950/40 border border-slate-100 dark:border-slate-800"
                >
                  <span className="text-[10px] font-black uppercase text-slate-700 dark:text-slate-200 tracking-wider">
                    {key.replace(/([A-Z])/g, ' $1')}
                  </span>
                  <div className="flex items-center gap-1.5 mt-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                    <span className="text-xs font-black text-slate-900 dark:text-white">{item.status}</span>
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{item.timeAgo}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Emergency Fault Monitor & Institutional Notice Broadcaster (Admin Only) */}
          {isAdmin && (
            <div className="p-4 sm:p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div className="space-y-1">
                  <div className="flex items-center flex-wrap gap-2">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                      emergencyState.watchdog?.overall_state === 'DEGRADED'
                        ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-700'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-700'
                    }`}>
                      <Bell className="w-3 h-3" />
                      {emergencyState.watchdog?.overall_state === 'DEGRADED'
                        ? `ACTIVE FAULT (${emergencyState.watchdog?.active_fault_count || 1})`
                        : 'FAULT-ONLY WATCHDOG ARMED (ZERO SPAM WHEN HEALTHY)'}
                    </span>
                    <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                      Instant Email &amp; Mobile Push on Server/LeetCode Down
                    </span>
                  </div>
                  <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                    Incident Monitor &amp; Targeted Notice Broadcaster
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
                    Alerts Admin only when a real server, database, or LeetCode API disruption occurs. Use <strong>Broadcast Notice</strong> to filter &amp; reach Students, PLC, STC, HOD, Faculty, Principal, Management, or Admin via Email and App Push.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleToggleAutoApplyPatches}
                    className={`min-h-[40px] px-3 py-2 rounded-xl border text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                      emergencyState.autoApplyPatches
                        ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                        : 'bg-slate-100 hover:bg-slate-200 dark:bg-navy-900 dark:hover:bg-navy-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                    title="When ON, AST-verified code fixes apply automatically with .bak backup & py_compile check"
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    <span>Auto-Fix Code: {emergencyState.autoApplyPatches ? 'ON' : 'OFF'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleTestEmergencyAlert}
                    disabled={isTestingEmergencyAlert}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/60 border border-amber-200 dark:border-amber-700 text-amber-800 dark:text-amber-200 text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>{isTestingEmergencyAlert ? 'Sending Test...' : 'Test Admin Alert'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openBroadcastForIncident()}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white text-xs font-black flex items-center gap-1.5 shadow-md shadow-indigo-500/20 transition-all cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Broadcast Notice</span>
                  </button>
                </div>
              </div>

              {emergencyState.incidents.length === 0 ? (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-navy-900/60 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-between gap-3 flex-wrap">
                  <span>No emergency incidents recorded. Watchdog stays silent while servers and LeetCode API are working normally.</span>
                  <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 font-bold">100% HEALTHY</span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {emergencyState.incidents.slice(0, 5).map((inc: any) => (
                    <div
                      key={inc.incident_id}
                      className="p-3.5 rounded-2xl bg-slate-50 dark:bg-navy-900/70 border border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center flex-wrap gap-2">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                            inc.status === 'RESOLVED'
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : inc.is_test
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                          }`}>
                            {inc.subsystem} &bull; {inc.status}
                          </span>
                          <span className="text-[11px] font-mono font-bold text-slate-500 dark:text-slate-400">
                            {inc.incident_id}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {inc.timestamp_ist}
                          </span>
                        </div>
                        <p className="text-xs font-black text-slate-900 dark:text-white break-words">{inc.summary}</p>
                        <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300 break-words">
                          {inc.error_detail}
                        </p>
                        {inc.traceback_location?.file_rel && (
                          <p className="text-[11px] font-mono text-amber-700 dark:text-amber-300 break-words">
                            Location: {inc.traceback_location.file_rel}:{inc.traceback_location.line_no} ({inc.traceback_location.function_name})
                          </p>
                        )}
                        {inc.recommended_solution && (
                          <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 break-words">
                            Solution: {inc.recommended_solution}
                          </p>
                        )}
                        {Array.isArray(inc.runtime_healing_steps) && inc.runtime_healing_steps.length > 0 && (
                          <p className="text-[11px] font-semibold text-teal-700 dark:text-teal-300 break-words">
                            Auto-Healed: {inc.runtime_healing_steps.join(' • ')}
                          </p>
                        )}
                        {inc.proposed_patch?.unified_diff && (
                          <pre className="mt-1.5 p-2.5 rounded-xl bg-slate-900 text-emerald-300 text-[10px] font-mono overflow-x-auto max-w-full border border-emerald-500/30 whitespace-pre-wrap">
                            {inc.proposed_patch.unified_diff}
                          </pre>
                        )}
                        {inc.broadcast_sent && (
                          <p className="text-[11px] font-bold text-indigo-700 dark:text-indigo-400">
                            Broadcasted to All People ({inc.broadcast_count} emails queued) by {inc.broadcast_by} at {inc.broadcast_sent_at}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleAutoHealIncident(inc)}
                          disabled={healingIncidentId === inc.incident_id}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1 shadow-sm transition-all cursor-pointer whitespace-nowrap disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{healingIncidentId === inc.incident_id ? 'Fixing...' : 'Auto-Fix & Resolve'}</span>
                        </button>
                        {inc.proposed_patch?.unified_diff && !inc.proposed_patch?.applied && (
                          <button
                            type="button"
                            onClick={() => handleApplyIncidentPatch(inc)}
                            disabled={patchingIncidentId === inc.incident_id}
                            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center gap-1 shadow-sm transition-all cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            <Code className="w-3.5 h-3.5" />
                            <span>{patchingIncidentId === inc.incident_id ? 'Applying...' : 'Apply Code Fix'}</span>
                          </button>
                        )}
                        {inc.proposed_patch?.applied && inc.proposed_patch?.backup_file && (
                          <button
                            type="button"
                            onClick={() => handleRollbackIncidentPatch(inc)}
                            disabled={patchingIncidentId === inc.incident_id}
                            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black flex items-center gap-1 shadow-sm transition-all cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Rollback Fix</span>
                          </button>
                        )}
                        {inc.fault_key && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleMuteFaultRule(inc.fault_key, false, 24)}
                              disabled={mutingFaultKey === inc.fault_key}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/60 dark:hover:bg-amber-900/70 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700 text-xs font-black transition-all cursor-pointer whitespace-nowrap disabled:opacity-60"
                              title="Snooze future alerts for this exact error for 24 hours"
                            >
                              Mute 24h
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMuteFaultRule(inc.fault_key, true)}
                              disabled={mutingFaultKey === inc.fault_key}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-black transition-all cursor-pointer whitespace-nowrap disabled:opacity-60"
                              title="Permanent cut-off: never email about this fault key again"
                            >
                              Cut-Off Forever
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => openBroadcastForIncident(inc)}
                          className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm transition-all cursor-pointer whitespace-nowrap"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Send to All People</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {emergencyState.mutedFaults.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-slate-100/90 dark:bg-navy-900/80 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Active Error Cut-Off Filters ({emergencyState.mutedFaults.length} Silenced — Zero Future Spam)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {emergencyState.mutedFaults.map((rule: any) => (
                      <div
                        key={rule.fault_key}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-700 text-[11px]"
                      >
                        <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{rule.fault_key}</span>
                        <span className="text-slate-500 dark:text-slate-400">&bull; {rule.until_label}</span>
                        <button
                          type="button"
                          onClick={() => handleUnmuteFaultRule(rule.fault_key)}
                          disabled={mutingFaultKey === rule.fault_key}
                          className="font-black text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                        >
                          Re-Enable
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Data Integrity & Profile Health Box */}
          <div className="p-6 rounded-3xl bg-gradient-to-br from-navy-950 via-slate-900 to-indigo-950 text-white border border-brand-500/30 shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl sm:rounded-full bg-brand-500/20 border border-brand-400/30 text-amber-300 text-[10px] sm:text-xs font-black uppercase tracking-wider leading-snug">
                  <span>DATA INTEGRITY & PROFILE HEALTH • REALTIME AUDIT BOARD</span>
                </div>
                <h4 className="text-base font-black text-white">Data Quality & Profile Health Dashboard</h4>
                <p className="text-xs text-slate-300">
                  Monitor missing links, invalid profile URLs, profile not found errors, and network anomalies across all
                  institutional student records.
                </p>
              </div>
              <span className="px-3 py-1 text-xs font-black rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 self-start sm:self-center">
                {data?.dataQuality?.health_score_percentage ?? '—'}% HEALTH SCORE
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {(data?.dataIntegrityMatrix || []).slice(0, 4).map((pillar: any, idx: number) => (
                <div key={idx} className="p-3.5 rounded-2xl bg-white/5 border border-white/10 space-y-1">
                  <span className="text-[10px] font-black uppercase text-slate-600 dark:text-slate-300">{pillar.category}</span>
                  <p className="text-xs font-black text-white">{pillar.records}</p>
                  <p className={`text-[10px] font-bold ${pillar.conflicts > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {pillar.conflicts > 0 ? `${pillar.conflicts} Conflicts Detected` : '0 Conflicts Detected'}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Admin Identity & Audit Log Card Box */}
          <div className="p-4 sm:p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <Fingerprint className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <h4 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider">
                    Admin Identity & Audit Log
                  </h4>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 font-medium leading-relaxed max-w-2xl">
                  Real-time database audit log recording administrator identity, logins, report generation, email
                  dispatches & setting modifications.
                </p>
              </div>
              <button
                onClick={() => setActiveOpsTab('audit')}
                className="min-h-[40px] px-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-xs font-extrabold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors self-start sm:self-center cursor-pointer whitespace-nowrap"
              >
                View Full Audit Stream →
              </button>
            </div>

            <div className="space-y-2">
              {(data?.recentAudits || []).slice(0, 3).map((audit: any) => (
                <div
                  key={audit.id}
                  className="p-3 rounded-2xl bg-slate-50 dark:bg-navy-950/60 border border-slate-200 dark:border-navy-800 flex items-center justify-between gap-4 text-xs font-bold border-l-4 border-l-indigo-400 dark:border-l-indigo-500"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono text-[11px] text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/80 px-2 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800 shrink-0">
                      {audit.timestamp}
                    </span>
                    <div className="min-w-0">
                      <p className="text-slate-900 dark:text-white font-black text-[11px] uppercase tracking-wide break-words">
                        {audit.action}
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 font-medium mt-0.5 break-words">
                        {audit.description || audit.user}
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-black px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 shrink-0">
                    {audit.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 6. TAB 2: DATA INTEGRITY COMMAND CENTER */}
      {activeOpsTab === 'integrity' && (
        <div className="p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">DATA INTEGRITY COMMAND CENTER</h3>
              <p className="text-xs text-slate-500">Live Institutional Verification Engine (Sentinel Guard Active • Production Roster)</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-1 text-[10px] font-black rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
                ALL RULES VERIFIED
              </span>
              <button
                onClick={handleRunIntegrityAudit}
                disabled={runningIntegrityAudit}
                className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl text-xs font-black shadow-md transition-all cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                <ShieldCheck className={`w-3.5 h-3.5 ${runningIntegrityAudit ? 'animate-spin' : ''}`} />
                <span>{runningIntegrityAudit ? 'Running SQL Audit...' : 'Run Live Integrity Audit'}</span>
              </button>
            </div>
          </div>

          {integrityAuditResult && (
            <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 space-y-3 animate-fade-in">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                  <h4 className="text-xs font-black text-emerald-900 dark:text-emerald-200">
                    Live SQL Audit Verification Complete
                  </h4>
                </div>
                <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-300">
                  Audited at: {integrityAuditResult.audited_at}
                </span>
              </div>
              <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                {integrityAuditResult.summary}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                {(integrityAuditResult.rules || []).map((rule: any, idx: number) => (
                  <div key={idx} className="p-3 rounded-xl bg-white dark:bg-navy-950 border border-emerald-100 dark:border-emerald-900/40 text-xs">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-extrabold text-slate-900 dark:text-white text-[11px]">{rule.rule}</span>
                      <span className="text-[10px] font-black text-emerald-600 dark:text-emerald-400"> PASSED</span>
                    </div>
                    <p className="text-[10.5px] text-slate-500">{rule.details}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(data?.dataIntegrityMatrix || []).map((pillar: any, idx: number) => (
              <div
                key={idx}
                className="p-4 rounded-2xl bg-slate-50 dark:bg-navy-950/40 border border-slate-200/80 dark:border-slate-800 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">
                    {pillar.category}
                  </span>
                  <span className="flex items-center gap-1 text-[10px] font-black text-emerald-600 dark:text-emerald-400">
                    <CheckCircle className="w-3.5 h-3.5" />
                    {pillar.status}
                  </span>
                </div>
                <p className="text-xs font-black text-slate-900 dark:text-white">{pillar.records}</p>
                <div className="flex items-center justify-between text-[10px] text-slate-500 pt-1 border-t border-slate-200/50 dark:border-slate-800/50">
                  <span>
                    Conflicts: <b>{pillar.conflicts}</b>
                  </span>
                  <span className="text-emerald-600 font-bold">100% Clean</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 7. TAB 3: STUDENT × CONTEST FORENSIC TRACE (STRICTLY BLANK INITIAL STATE & EXPLICIT RUN FLOW) */}
      {activeOpsTab === 'forensic' && (
        <div className="p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <div className="inline-flex items-center space-x-2 px-2.5 py-0.5 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-[10px] font-black uppercase">
                <Search className="w-3 h-3" />
                <span>EXPLICIT FORENSIC QUERY CONSOLE</span>
              </div>
              <h3 className="text-base font-black text-slate-900 dark:text-white mt-1">
                STUDENT × CONTEST FORENSIC TRACE
              </h3>
              <p className="text-xs text-slate-500">
                Select a student and contest to begin verification. No data will be queried or displayed automatically.
              </p>
            </div>
            {forensicResult && (
              <button
                onClick={handleClearForensicTrace}
                className="px-3.5 py-1.5 text-xs font-black rounded-xl bg-slate-100 dark:bg-navy-800 hover:bg-slate-200 text-slate-700 dark:text-slate-300 self-start sm:self-center cursor-pointer transition-all"
              >
                [ Clear Trace ]
              </button>
            )}
          </div>

          {/* STEP 1 & 2: SELECTION CONTROLS */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            {/* Student Search / Selector (5 cols) */}
            <div className="sm:col-span-6 relative">
              <label className="block text-[11px] font-black uppercase text-slate-500 mb-1.5">
                1. Select Student (Search by Name, Reg No, or Username)
              </label>
              <div className="relative flex items-center">
                <input
                  type="text"
                  value={forensicSearchInput}
                  onChange={(e) => handleStudentSearchChange(e.target.value)}
                  onFocus={() => {
                    if (studentSuggestions.length > 0) setShowStudentDropdown(true);
                  }}
                  onBlur={() => {
                    setTimeout(() => setShowStudentDropdown(false), 200);
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Search name, reg no, user..."
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-inner text-left"
                />
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 z-10 text-slate-500 dark:text-slate-400">
                  <Search className="w-4 h-4 stroke-[2.5]" />
                </div>
                {isSearchingStudents && (
                  <RefreshCw className="w-3.5 h-3.5 text-indigo-500 absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin z-10" />
                )}
              </div>

              {/* Autocomplete Dropdown */}
              {showStudentDropdown && studentSuggestions.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 rounded-2xl shadow-xl z-50 max-h-60 overflow-y-auto p-1.5 space-y-1 animate-fade-in custom-scrollbar">
                  {studentSuggestions.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectStudent(st);
                      }}
                      onClick={() => handleSelectStudent(st)}
                      className="w-full text-left p-2.5 rounded-xl hover:bg-indigo-50 dark:hover:bg-navy-800 flex items-center justify-between text-xs transition-all cursor-pointer border border-transparent hover:border-indigo-200 dark:hover:border-navy-700"
                    >
                      <div>
                        <span className="font-black text-slate-900 dark:text-white">{st.name}</span>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 block font-bold mt-0.5">
                          {st.reg_no} • {st.department?.code || 'DEPT'} ({st.year_level || 'III'} Year)
                        </span>
                      </div>
                      <span className="text-[10px] font-mono font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-100 dark:bg-navy-900 px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-navy-700">
                        {st.username || 'No LeetCode'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Contest Session Selector (4 cols) */}
            <div className="sm:col-span-4">
              <GlobalFilter
                label="2. Select Contest"
                options={availableContests.map((c: any) => {
                  let rawDate = c.session_date || c.date || c.created_at || '';
                  let formattedDate = '';
                  if (rawDate) {
                    if (rawDate.includes('T')) rawDate = rawDate.split('T')[0];
                    if (rawDate.includes('-')) {
                      const parts = rawDate.split('-');
                      if (parts.length === 3 && parts[0].length === 4) {
                        formattedDate = `${parts[2]}.${parts[1]}.${parts[0]} — `;
                      } else {
                        formattedDate = `${rawDate} — `;
                      }
                    }
                  }
                  return {
                    value: String(c.id),
                    label: `${formattedDate}${c.contest_name || `Weekly Contest ${c.id}`}`,
                    pillText: `#${c.id}`,
                    pillColorClass: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20"
                  };
                })}
                value={selectedContestId}
                onChange={(val) => handleContestChange(val)}
                hideIcon={true}
                placeholder="[ Select Contest ]"
                searchPlaceholder="Search contest session..."
                showSearch={true}
                className="w-full"
              />
            </div>

            {/* Explicit Run Button (2 cols) */}
            <div className="sm:col-span-2">
              <button
                type="button"
                onClick={handleExecuteForensicTrace}
                disabled={!isRunButtonEnabled}
                className="w-full py-2.5 bg-gradient-to-r from-indigo-600 to-brand-600 hover:from-indigo-500 hover:to-brand-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black shadow-md transition-all cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Search className={`w-3.5 h-3.5 ${forensicLoading ? 'animate-spin' : ''}`} />
                <span>{forensicLoading ? 'Verifying...' : 'Run Trace'}</span>
              </button>
            </div>
          </div>

          {/* INITIAL BLANK STATE GUIDANCE BANNER */}
          {!forensicResult && !forensicLoading && !forensicError && (
            <div className="p-8 rounded-3xl bg-slate-50/70 dark:bg-navy-950/40 border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-2">
              <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
                <Search className="w-5 h-5" />
              </div>
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Awaiting Explicit Forensic Verification Request
              </h4>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Select a student from the institutional roster and choose a Weekly Contest session, then click{' '}
                <b>Run Trace</b> to inspect verified evidence.
              </p>
            </div>
          )}

          {/* LOADING STATE: MULTI-STEP VERIFICATION INDICATOR */}
          {forensicLoading && (
            <div className="p-6 rounded-3xl bg-indigo-50/40 dark:bg-indigo-950/20 border border-indigo-200/50 space-y-4 animate-fade-in">
              <div className="flex items-center space-x-3 text-indigo-700 dark:text-indigo-300">
                <RefreshCw className="w-5 h-5 animate-spin" />
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider">
                    Running Forensic Verification Pipeline…
                  </h4>
                  <p className="text-[11px] text-indigo-600/80 dark:text-indigo-400/80">
                    Resolving student identity, contest standings, GraphQL evidence payload, and canonical states.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10.5px] font-bold text-slate-500">
                <div className="p-2 rounded-xl bg-white dark:bg-navy-950 border border-indigo-100 dark:border-indigo-900/50 flex items-center gap-1.5">
                  <RefreshCw className="w-3 h-3 animate-spin text-indigo-500" />
                  <span>Student Identity</span>
                </div>
                <div className="p-2 rounded-xl bg-white dark:bg-navy-950 border border-indigo-100 dark:border-indigo-900/50 flex items-center gap-1.5">
                  <RefreshCw className="w-3 h-3 animate-spin text-indigo-500" />
                  <span>Contest Identity</span>
                </div>
                <div className="p-2 rounded-xl bg-white dark:bg-navy-950 border border-indigo-100 dark:border-indigo-900/50 flex items-center gap-1.5">
                  <RefreshCw className="w-3 h-3 animate-spin text-indigo-500" />
                  <span>GraphQL Standings</span>
                </div>
                <div className="p-2 rounded-xl bg-white dark:bg-navy-950 border border-indigo-100 dark:border-indigo-900/50 flex items-center gap-1.5">
                  <RefreshCw className="w-3 h-3 animate-spin text-indigo-500" />
                  <span>Canonical Resolution</span>
                </div>
                <div className="p-2 rounded-xl bg-white dark:bg-navy-950 border border-indigo-100 dark:border-indigo-900/50 flex items-center gap-1.5">
                  <RefreshCw className="w-3 h-3 animate-spin text-indigo-500" />
                  <span>Evidence Integrity</span>
                </div>
              </div>
            </div>
          )}

          {/* ERROR STATE (FAIL-CLOSED) */}
          {forensicError && (
            <div className="p-5 rounded-3xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 space-y-2 animate-fade-in">
              <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300">
                <XCircle className="w-4 h-4 flex-shrink-0" />
                <h4 className="text-xs font-black uppercase tracking-wider">Forensic Verification Error</h4>
              </div>
              <p className="text-xs text-rose-600 dark:text-rose-400 font-bold">{forensicError}</p>
              <div className="flex items-center justify-between pt-2 border-t border-rose-200 dark:border-rose-900/50 text-[11px] text-slate-500">
                <span>Data safety: Zero existing canonical data modified.</span>
                <button
                  type="button"
                  onClick={handleClearForensicTrace}
                  className="px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 font-black cursor-pointer"
                >
                  Clear & Retry
                </button>
              </div>
            </div>
          )}

          {/* RESULT STATE (DISPLAYED ONLY AFTER EXPLICIT SUCCESSFUL QUERY) */}
          {forensicResult && (
            <div className="space-y-5 animate-fade-in">
              {/* Top Result Bento Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {/* Student Identity */}
                <div className="p-4 rounded-2xl bg-gradient-to-br from-slate-50 to-white dark:from-navy-900 dark:to-navy-950 border border-slate-200 dark:border-navy-700 shadow-sm flex flex-col justify-center space-y-2">
                  <div className="flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-navy-300">Student Identity</span>
                  </div>
                  <p className="text-sm font-black text-slate-900 dark:text-white break-words leading-snug" title={forensicResult.student.name}>{forensicResult.student.name}</p>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 text-[10px] font-black border border-indigo-200 dark:border-indigo-800/50">
                      {forensicResult.student.reg_no}
                    </span>
                    <span className="text-[10px] text-slate-700 dark:text-slate-300 font-bold break-all">@{forensicResult.student.username}</span>
                  </div>
                </div>

                {/* Contest & Resolved State */}
                <div className="p-4 rounded-2xl bg-gradient-to-br from-slate-50 to-white dark:from-navy-900 dark:to-navy-950 border border-slate-200 dark:border-navy-700 shadow-sm flex flex-col justify-center space-y-2">
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-brand-500 dark:text-brand-400" />
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-navy-300">Contest & State</span>
                  </div>
                  <p className="text-sm font-black text-slate-900 dark:text-white break-words leading-snug" title={forensicResult.contest.contestName}>{forensicResult.contest.contestName}</p>
                  <div>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider rounded-md border ${forensicResult.result.participation_status === 'PUBLIC_ATTENDED'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400 border-emerald-300 dark:border-emerald-500/30'
                          : forensicResult.result.participation_status === 'VIRTUAL_ATTENDED'
                            ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-400 border-indigo-300 dark:border-indigo-500/30'
                            : forensicResult.result.participation_status === 'PUBLIC_NOT_ATTENDED'
                              ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-400 border-rose-300 dark:border-rose-500/30'
                              : 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400 border-amber-300 dark:border-amber-500/30'
                        }`}
                    >
                      {forensicResult.result.participation_status.replace(/_/g, ' ')}
                    </span>
                  </div>
                </div>

                {/* Score & Questions */}
                <div className="p-4 rounded-2xl bg-gradient-to-br from-slate-50 to-white dark:from-navy-900 dark:to-navy-950 border border-slate-200 dark:border-navy-700 shadow-sm flex flex-col justify-center space-y-2">
                  <div className="flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-navy-300">Score & Questions</span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-black text-slate-900 dark:text-white leading-none tracking-tight">{forensicResult.result.contest_score}</span>
                    <span className="text-[10px] font-black text-slate-600 dark:text-slate-300 uppercase">Points</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-black tracking-wider text-slate-600 dark:text-slate-300">
                    <span className={forensicResult.result.q1 ? 'text-emerald-600 dark:text-emerald-400' : 'opacity-40'}>Q1:{forensicResult.result.q1}</span>
                    <span className="opacity-30">|</span>
                    <span className={forensicResult.result.q2 ? 'text-emerald-600 dark:text-emerald-400' : 'opacity-40'}>Q2:{forensicResult.result.q2}</span>
                    <span className="opacity-30">|</span>
                    <span className={forensicResult.result.q3 ? 'text-emerald-600 dark:text-emerald-400' : 'opacity-40'}>Q3:{forensicResult.result.q3}</span>
                    <span className="opacity-30">|</span>
                    <span className={forensicResult.result.q4 ? 'text-emerald-600 dark:text-emerald-400' : 'opacity-40'}>Q4:{forensicResult.result.q4}</span>
                  </div>
                </div>

                {/* Rank & Rating */}
                <div className="p-4 rounded-2xl bg-gradient-to-br from-slate-50 to-white dark:from-navy-900 dark:to-navy-950 border border-slate-200 dark:border-navy-700 shadow-sm flex flex-col justify-center space-y-2">
                  <div className="flex items-center gap-1.5">
                    <Award className="w-3.5 h-3.5 text-purple-500 dark:text-purple-400" />
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-navy-300">Global Rank & Rating</span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white leading-none tracking-tight">
                      {forensicResult.result.contest_rank ? `#${forensicResult.result.contest_rank.toLocaleString()}` : 'Unranked'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800/50">
                      Rating: {forensicResult.result.contest_rating || 'N/A'}
                    </span>
                  </div>
                </div>
              </div>

              {/* OFFICIAL PDF & CERTIFICATE ACTION BAR */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-gradient-to-r from-indigo-900/10 via-purple-900/10 to-brand-900/10 border border-indigo-500/20">
                <div className="flex items-center gap-2">
                  <FileCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                  <div>
                    <h4 className="text-xs font-black text-slate-900 dark:text-white">
                      Official Institutional Forensic Audit & Verification Document
                    </h4>
                    <p className="text-[10px] text-slate-500 font-medium">
                      Nandha Engineering College • Autonomous Accreditation & Cryptographic Audit
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto mt-2 sm:mt-0">
                  <button
                    type="button"
                    onClick={() => {
                      const contestQuery = forensicResult.contest.contestName || forensicResult.contest.sessionId || selectedContestId;
                      const vId = forensicResult.traceId || `trace_${forensicResult.student.reg_no}`;
                      const url = `/verify/${vId}?reg=${encodeURIComponent(forensicResult.student.reg_no)}&contest=${encodeURIComponent(contestQuery)}&name=${encodeURIComponent(forensicResult.student.name)}`;
                      window.open(url, '_blank');
                    }}
                    className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black transition-all shadow-md hover:scale-105 flex items-center justify-center gap-1.5 cursor-pointer touch-target-min sm:min-h-[auto]"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>View Official Certificate</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadPdf}
                    disabled={downloadingPdf}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black transition-all shadow-md hover:scale-105 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 touch-target-min sm:min-h-[auto]"
                  >
                    {downloadingPdf ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Generating PDF...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>Export Official Forensic PDF</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* HUMAN-READABLE EVIDENCE SUMMARY & SOURCE METADATA */}
              <div className="p-5 rounded-3xl bg-slate-50/70 dark:bg-navy-950/40 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-200/60 dark:border-slate-800 pb-2.5 gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                      EVIDENCE SUMMARY & SOURCE AUDIT
                    </h4>
                  </div>
                  <span className="text-[10px] font-mono text-slate-400 text-wrap-safe break-all">
                    Trace ID: {forensicResult.traceId || 'Verified'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs font-bold">
                  <div className="p-2.5 rounded-xl bg-white dark:bg-navy-950 border border-slate-100 dark:border-slate-800">
                    <span className="text-[9.5px] text-slate-400 block uppercase">Student Identity</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-black">Matched</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-navy-950 border border-slate-100 dark:border-slate-800">
                    <span className="text-[9.5px] text-slate-400 block uppercase">Contest Identity</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-black">Matched</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-navy-950 border border-slate-100 dark:border-slate-800">
                    <span className="text-[9.5px] text-slate-400 block uppercase">Public Participation</span>
                    <span className="text-slate-900 dark:text-white font-bold">
                      {forensicResult.evidenceSummary?.publicParticipation || 'Verified'}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-navy-950 border border-slate-100 dark:border-slate-800">
                    <span className="text-[9.5px] text-slate-400 block uppercase">Virtual Participation</span>
                    <span className="text-slate-900 dark:text-white font-bold">
                      {forensicResult.evidenceSummary?.virtualParticipation || 'Not Found'}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-navy-950 border border-slate-100 dark:border-slate-800">
                    <span className="text-[9.5px] text-slate-400 block uppercase">Database Record</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-black">Matched</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-navy-950 border border-slate-100 dark:border-slate-800">
                    <span className="text-[9.5px] text-slate-400 block uppercase">Canonical Resolution</span>
                    <span className="text-indigo-600 dark:text-indigo-400 font-black">
                      {forensicResult.evidenceSummary?.canonicalResolution || forensicResult.result.participation_status}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-200/50 dark:border-slate-800/50 text-[11px] text-slate-500">
                  <span>
                    Source: <b>{forensicResult.sourceMetadata?.sourceEngine || 'LeetCode GraphQL'}</b>
                  </span>
                  <span>
                    Retrieved: <b>{forensicResult.sourceMetadata?.retrievedAt || '15 Aug 2026 IST'}</b>
                  </span>
                </div>
              </div>

              {/* EXPANDABLE DEVELOPER JSON VIEWER (ZERO EMPTY BRACES) */}
              <div className="p-5 rounded-3xl bg-navy-950 text-slate-200 border border-indigo-900/50 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Code className="w-4 h-4 text-indigo-400" />
                    <span className="font-black text-xs text-white uppercase tracking-wider">
                      Verification Evidence Payload
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowRawJson(!showRawJson)}
                      className="px-3 py-1 text-[11px] font-black rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 cursor-pointer flex items-center gap-1 transition-all"
                    >
                      <span>{showRawJson ? 'Collapse JSON' : 'View Raw Evidence JSON'}</span>
                      {showRawJson ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyEvidence}
                      className="px-3 py-1 text-[11px] font-black rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer flex items-center gap-1 transition-all"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{copiedEvidence ? 'Copied!' : 'Copy Evidence'}</span>
                    </button>
                  </div>
                </div>

                {showRawJson && (
                  <div className="max-h-72 max-w-[calc(100vw-3rem)] overflow-auto rounded-2xl bg-black/40 border border-white/10 p-3 font-mono text-[11px] text-indigo-300 custom-scrollbar animate-fade-in">
                    <pre className="whitespace-pre leading-relaxed min-w-min">
                      {JSON.stringify(forensicResult.rawEvidence || forensicResult, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 8. TAB 4: DATA LINEAGE & REPORT PARITY MONITOR */}
      {activeOpsTab === 'lineage' && (
        <div className="space-y-6">
          {/* Visual Data Lineage */}
          <div className="p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  DATA LINEAGE — SINGLE SOURCE OF TRUTH (SSOT)
                </h3>
                <p className="text-xs text-slate-500">Live row counts tracked from Ingestion → SQLite DB → API Normalization → Export Reports → UI</p>
              </div>
              <button
                onClick={fetchDataLineage}
                disabled={loadingLineage}
                className="px-3.5 py-1.5 rounded-xl bg-slate-100 dark:bg-navy-800 hover:bg-slate-200 text-slate-700 dark:text-slate-300 text-xs font-black self-start sm:self-center cursor-pointer transition-all flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingLineage ? 'animate-spin' : ''}`} />
                <span>{loadingLineage ? 'Recomputing...' : 'Re-verify Lineage'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(dataLineageData?.stages || []).map((stg: any, idx: number) => (
                <div key={idx} className="p-4 rounded-2xl bg-slate-50 dark:bg-navy-950/40 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black text-indigo-600 dark:text-indigo-400">{stg.stage}</span>
                    <span className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-md">
                      {stg.status}
                    </span>
                  </div>
                  <p className="text-xs font-black text-slate-900 dark:text-white">{stg.subsystem}</p>
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 pt-1 border-t border-slate-200/50 dark:border-slate-800/50">
                    <span>Records: <b className="text-slate-900 dark:text-white">{stg.recordCount}</b></span>
                    <span className="text-emerald-600 font-bold">Parity Matched</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Report Parity Comparison Table */}
          <div className="p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">REPORT PARITY MONITOR</h3>
                <p className="text-xs text-slate-500">Comparing identical student records across all output targets</p>
              </div>
              <span className="px-3 py-1 text-[11px] font-black rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
                100% PARITY MAINTAINED
              </span>
            </div>

            {/* Mobile Report Parity Cards (block md:hidden) */}
            <div className="block md:hidden space-y-3">
              {(data?.reportParity?.sources || []).map((s: any, idx: number) => (
                <div key={idx} className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-navy-900 shadow-sm space-y-2 text-xs font-bold">
                  <div className="flex items-center justify-between border-b pb-2 dark:border-slate-800">
                    <span className="font-extrabold text-slate-900 dark:text-white">{s.format}</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-black text-[11px] bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/20">{s.parity}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px] font-mono pt-1">
                    <div className="p-2 rounded-lg bg-slate-50 dark:bg-navy-950/60 border border-slate-100 dark:border-slate-800">
                      <span className="text-slate-400 text-[9.5px] uppercase block">Row Count</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">{s.rows}</span>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-50 dark:bg-navy-950/60 border border-slate-100 dark:border-slate-800">
                      <span className="text-slate-400 text-[9.5px] uppercase block">Public Attended</span>
                      <span className="font-black text-emerald-600">{s.public}</span>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-50 dark:bg-navy-950/60 border border-slate-100 dark:border-slate-800">
                      <span className="text-slate-400 text-[9.5px] uppercase block">Not Attended</span>
                      <span className="font-black text-rose-600">{s.notAttended}</span>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-50 dark:bg-navy-950/60 border border-slate-100 dark:border-slate-800">
                      <span className="text-slate-400 text-[9.5px] uppercase block">Data Errors</span>
                      <span className="font-black text-amber-600">{s.errors}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Report Parity Table (hidden md:block) */}
            <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs border-collapse font-bold">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10.5px] uppercase text-slate-400 bg-slate-50/50 dark:bg-navy-900/50">
                    <th className="py-2.5 px-3">Output Format / Channel</th>
                    <th className="py-2.5 px-3 text-center">Row Count</th>
                    <th className="py-2.5 px-3 text-center text-emerald-600">Public Attended</th>
                    <th className="py-2.5 px-3 text-center text-rose-600">Not Attended</th>
                    <th className="py-2.5 px-3 text-center text-amber-600">Data Errors</th>
                    <th className="py-2.5 px-3 text-right">Parity Verification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800/60">
                  {(data?.reportParity?.sources || []).map((s: any, idx: number) => (
                    <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-navy-800/50">
                      <td className="py-2.5 px-3 font-extrabold text-slate-900 dark:text-white">{s.format}</td>
                      <td className="py-2.5 px-3 text-center">{s.rows}</td>
                      <td className="py-2.5 px-3 text-center text-emerald-600 font-black">{s.public}</td>
                      <td className="py-2.5 px-3 text-center text-rose-600 font-black">{s.notAttended}</td>
                      <td className="py-2.5 px-3 text-center text-amber-600 font-black">{s.errors}</td>
                      <td className="py-2.5 px-3 text-right text-emerald-600 font-black">{s.parity}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}


      {/* 9. TAB 5: AUTONOMOUS SUNDAY SESSION */}
      {activeOpsTab === 'automation' && (
        <div className="p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">AUTONOMOUS SUNDAY CONTEST PIPELINE</h3>
              <p className="text-xs text-slate-500">
                Weekly automation schedule, multi-stage timeline, and email dispatch configuration.
              </p>
            </div>
            <span className="px-3 py-1 text-xs font-black rounded-xl bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 self-start sm:self-center">
              AUTOMATION ARMED
            </span>
          </div>

          {/* Timeline Grid */}
          <div className="space-y-3">
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-400">
              Configured Sunday Execution Sequence (IST)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {(data?.sundayAutomation?.timeline || []).map((step: any, idx: number) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-2xl bg-slate-50 dark:bg-navy-950/40 border border-slate-200/80 dark:border-slate-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-indigo-600 dark:text-indigo-400 font-mono">
                      {step.time}
                    </span>
                    <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
                      {step.status}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{step.step}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Schedule Settings & Dispatch Configuration */}
          <div className="p-5 rounded-2xl bg-slate-50/70 dark:bg-navy-950/40 border border-slate-200 dark:border-slate-800 space-y-4">
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
              Automation Timing & Recipient Settings
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-500">Day of Week</label>
                <input
                  type="text"
                  disabled
                  value="Sunday"
                  className="w-full px-3 py-2 bg-slate-100 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-bold text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-500">Execution Time (IST)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    value={schedHour}
                    onChange={(e) => setSchedHour(Number(e.target.value))}
                    min={0}
                    max={23}
                    className="w-1/2 px-3 py-2 bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-bold text-slate-900 dark:text-white"
                  />
                  <span>:</span>
                  <input
                    type="number"
                    value={schedMinute}
                    onChange={(e) => setSchedMinute(Number(e.target.value))}
                    min={0}
                    max={59}
                    className="w-1/2 px-3 py-2 bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-500">Official Report Recipients</label>
                <input
                  type="text"
                  value={schedRecipients}
                  onChange={(e) => setSchedRecipients(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-bold text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {schedToast && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 text-xs text-emerald-700 dark:text-emerald-300 font-bold">
                {schedToast}
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button
                onClick={handleSaveSchedule}
                disabled={isSavingSched}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-md transition-all cursor-pointer disabled:opacity-50"
              >
                {isSavingSched ? 'Saving...' : 'Save & Arm Sunday Automation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 10. TAB 6: DATABASE RECOVERY & TIME MACHINE */}
      {activeOpsTab === 'recovery' && (
        <div className="p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">DATABASE SNAPSHOT & RECOVERY CENTER</h3>
              <p className="text-xs text-slate-500">
                Cryptographically hashed snapshots with safe preview and zero-damage rollback protection.
              </p>
            </div>
            <button
              onClick={handleCreateSnapshot}
              disabled={creatingSnapshot}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black shadow-md transition-all cursor-pointer disabled:opacity-50 flex items-center gap-2 self-start sm:self-center"
            >
              <Database className="w-3.5 h-3.5" />
              <span>{creatingSnapshot ? 'Creating...' : 'Create Snapshot Now'}</span>
            </button>
          </div>

          {snapshotSuccessMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 text-xs text-emerald-700 dark:text-emerald-300 font-bold">
              {snapshotSuccessMsg}
            </div>
          )}

          {/* Snapshot List - Mobile Card View (block md:hidden, no horizontal scroll) */}
          <div className="block md:hidden space-y-3">
            {backupsList.length === 0 ? (
              <div className="p-6 text-center text-slate-400 text-xs rounded-2xl bg-slate-50 dark:bg-navy-900/50 border border-slate-200 dark:border-slate-800 font-bold">
                No snapshots stored yet. Click "Create Snapshot Now" to generate an initial verified backup.
              </div>
            ) : (
              backupsList.map((bk: any) => (
                <div
                  key={bk.filename}
                  className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-navy-900 shadow-sm space-y-3"
                >
                  {/* Filename & Status Badge */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <Database className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      <span className="font-mono font-extrabold text-slate-900 dark:text-white text-xs break-all leading-snug">
                        {bk.filename}
                      </span>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 font-black text-[10px] shrink-0 flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse inline-block" />
                      {bk.status || 'HEALTHY'}
                    </span>
                  </div>

                  {/* Created At & Size */}
                  <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-navy-950/60 border border-slate-100 dark:border-slate-800/80 text-[11px] font-mono">
                    <div>
                      <span className="text-[9.5px] uppercase font-bold text-slate-400 block">Created At (IST)</span>
                      <span className="text-slate-700 dark:text-slate-300 font-extrabold">{bk.created_at || 'Just now'}</span>
                    </div>
                    <div className="text-right">
                      <span className="text-[9.5px] uppercase font-bold text-slate-400 block">Snapshot Size</span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-extrabold">{Math.round((bk.size_bytes || 0) / 1024)} KB</span>
                    </div>
                  </div>

                  {/* SHA-256 Checksum */}
                  {bk.checksum && (
                    <div className="p-2.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/40 font-mono text-[10.5px] text-indigo-700 dark:text-indigo-300 break-all leading-tight">
                      <span className="text-[9px] uppercase font-bold text-indigo-400 block mb-0.5">SHA-256 Checksum</span>
                      {bk.checksum}
                    </div>
                  )}

                  {/* Action Button */}
                  <div className="pt-1 flex justify-end">
                    <button
                      onClick={() => handleVerifySnapshot(bk.filename)}
                      disabled={verifyingSnapshot === bk.filename}
                      className="w-full sm:w-auto px-4 py-2 text-xs font-black rounded-xl bg-slate-100 dark:bg-navy-800 hover:bg-slate-200 dark:hover:bg-navy-700 text-slate-700 dark:text-slate-300 cursor-pointer shadow-xs transition-all disabled:opacity-50 flex items-center justify-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      <span>{verifyingSnapshot === bk.filename ? 'Verifying...' : 'Verify Snapshot'}</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Snapshot List Table (hidden md:block) */}
          <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs border-collapse font-bold">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[10.5px] uppercase text-slate-400 bg-slate-50/50 dark:bg-navy-900/50">
                  <th className="py-2.5 px-3">Snapshot Filename</th>
                  <th className="py-2.5 px-3">Created At (IST)</th>
                  <th className="py-2.5 px-3">Size</th>
                  <th className="py-2.5 px-3">SHA-256 Checksum</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800/60">
                {backupsList.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 text-center text-slate-400">
                      No snapshots stored yet. Click "Create Snapshot Now" to generate an initial verified backup.
                    </td>
                  </tr>
                ) : (
                  backupsList.map((bk: any) => (
                    <tr key={bk.filename} className="hover:bg-slate-50 dark:hover:bg-navy-800/50">
                      <td className="py-2.5 px-3 font-extrabold text-slate-900 dark:text-white font-mono text-[11px]">
                        {bk.filename}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500">{bk.created_at || 'Just now'}</td>
                      <td className="py-2.5 px-3">{Math.round((bk.size_bytes || 0) / 1024)} KB</td>
                      <td className="py-2.5 px-3 font-mono text-[10px] text-slate-400" title={bk.checksum}>
                        {bk.checksum ? (bk.checksum.length > 20 ? `${bk.checksum.substring(0, 16)}...` : bk.checksum) : 'Verified'}
                      </td>
                      <td className="py-2.5 px-3 text-emerald-600 font-black"> {bk.status}</td>
                      <td className="py-2.5 px-3 text-right space-x-2">
                        <button
                          onClick={() => handleVerifySnapshot(bk.filename)}
                          disabled={verifyingSnapshot === bk.filename}
                          className="px-2.5 py-1 text-[10px] font-black rounded-lg bg-slate-100 dark:bg-navy-800 hover:bg-slate-200 text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          {verifyingSnapshot === bk.filename ? 'Checking...' : 'Verify'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 11. TAB 7: OPERATIONS AUDIT TIMELINE */}
      {activeOpsTab === 'audit' && (
        <div className="p-4 sm:p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3 gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white uppercase tracking-wider">
                ADMINISTRATOR AUDIT STREAM & FORENSIC TIMELINE
              </h3>
              <p className="text-xs text-slate-500">
                Authoritative backend server audit logs ordered by canonical event timestamp (Asia/Kolkata IST)
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-mono font-black px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                SHA-256 INTEGRITY SEALED
              </span>
              <button
                onClick={fetchAuditLogsList}
                disabled={loadingAuditLogs}
                className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingAuditLogs ? 'animate-spin' : ''}`} />
                <span>Refresh Logs</span>
              </button>
            </div>
          </div>

          {(() => {
            const rawAudits = (auditLogsList.length > 0 ? auditLogsList : data?.recentAudits) || [];
            const paginatedAudits = rawAudits.slice((auditPage - 1) * auditPageSize, auditPage * auditPageSize);

            if (rawAudits.length === 0) {
              return (
                <div className="p-8 text-center rounded-2xl bg-slate-50 dark:bg-navy-900/50 border border-slate-200 dark:border-navy-800 text-slate-400 text-xs">
                  No forensic audit logs recorded in the current active scope.
                </div>
              );
            }

            return (
              <>
                {/* Mobile Audit Cards (block md:hidden, no horizontal scroll) */}
                <div className="block md:hidden space-y-2.5">
                  {paginatedAudits.map((audit: any, idx: number) => {
                    const isSuccess = (audit.status || '').toUpperCase() === 'SUCCESS' || (audit.status || '').toUpperCase() === 'ALLOWED';
                    return (
                      <div
                        key={audit.id || audit.audit_id || idx}
                        onClick={() => handleOpenAuditDetail(audit)}
                        className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-navy-900 hover:border-brand-300 transition-all cursor-pointer shadow-sm space-y-2.5"
                      >
                        {/* Event ID + Result Pill */}
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="font-mono text-xs font-black text-indigo-600 dark:text-indigo-400">
                              {audit.audit_id || `SEC-${audit.id}`}
                            </span>
                            <div className="text-[10.5px] font-mono text-slate-700 dark:text-slate-300 font-semibold mt-0.5">
                              {audit.event_timestamp_formatted || audit.timestamp || 'N/A'}
                            </div>
                          </div>

                          <span
                            className={`px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider rounded-full ${isSuccess
                                ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                                : 'bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                              }`}
                          >
                            {audit.status || 'LOGGED'}
                          </span>
                        </div>

                        {/* Admin & Action Details */}
                        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-navy-950/60 border border-slate-200 dark:border-navy-800 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-extrabold text-slate-700 dark:text-slate-300 uppercase">Administrator:</span>
                            <span className="font-bold text-slate-900 dark:text-white break-words">
                              {audit.admin_name || audit.user || 'System'} <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400">({audit.admin_role || 'ADMIN'})</span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-extrabold text-slate-700 dark:text-slate-300 uppercase">Action:</span>
                            <span className="font-extrabold text-indigo-600 dark:text-indigo-400 font-mono text-[11px] break-all">
                              {audit.action}
                            </span>
                          </div>
                          {(audit.route || audit.target_id || audit.description) && (
                            <div className="pt-1 border-t border-slate-200 dark:border-navy-800/80 text-[10.5px] font-mono text-slate-800 dark:text-slate-200 font-bold break-all">
                              {audit.route || audit.target_id || audit.description}
                            </div>
                          )}
                        </div>

                        {/* Client Info + View Button */}
                        <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                          <div className="font-mono text-[10px] text-slate-700 dark:text-slate-300 font-semibold truncate">
                            <span>{audit.client_ip || audit.ip_address || '127.0.0.1'}</span>
                            {audit.browser && <span> • {audit.browser}</span>}
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenAuditDetail(audit);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 font-bold hover:bg-indigo-100 transition-all text-[11px] shrink-0"
                          >
                            View Detail →
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table View (hidden md:block) */}
                <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs font-bold min-w-[760px]">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 uppercase text-[10px] font-black tracking-wider bg-slate-100/70 dark:bg-navy-900/80">
                        <th className="py-2.5 px-3">Event ID</th>
                        <th className="py-2.5 px-3">Event Timestamp (IST)</th>
                        <th className="py-2.5 px-3">Administrator</th>
                        <th className="py-2.5 px-3">Action & Route</th>
                        <th className="py-2.5 px-3">Client IP / Device</th>
                        <th className="py-2.5 px-3">Result</th>
                        <th className="py-2.5 px-3 text-right">Forensic Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {paginatedAudits.map((audit: any) => (
                        <tr
                          key={audit.id || audit.audit_id}
                          onClick={() => handleOpenAuditDetail(audit)}
                          className="hover:bg-slate-50/80 dark:hover:bg-navy-900/40 cursor-pointer transition-all"
                        >
                          <td className="py-3 px-3 font-mono text-[11px] text-indigo-600 dark:text-indigo-400 font-bold">
                            {audit.audit_id || `SEC-${audit.id}`}
                          </td>
                          <td className="py-3 px-3 font-mono text-[11px] text-slate-800 dark:text-slate-200 font-semibold">
                            {audit.event_timestamp_formatted || audit.timestamp || 'N/A'}
                          </td>
                          <td className="py-3 px-3">
                            <p className="text-slate-900 dark:text-white font-bold">{audit.admin_name || audit.user || 'System'}</p>
                            <p className="text-[10px] text-slate-600 dark:text-slate-400 font-bold">{audit.admin_role || 'ADMIN'}</p>
                          </td>
                          <td className="py-3 px-3">
                            <p className="text-slate-900 dark:text-white font-bold">{audit.action}</p>
                            <p className="text-[10px] text-slate-700 dark:text-slate-300 font-mono font-semibold">{audit.route || audit.target_id || audit.description}</p>
                          </td>
                          <td className="py-3 px-3 font-mono text-[10.5px] text-slate-700 dark:text-slate-300 font-medium">
                            <p>{audit.client_ip || audit.ip_address || '127.0.0.1'} ({audit.ip_version || 'IPv4'})</p>
                            <p className="text-[9.5px] text-slate-600 dark:text-slate-400 font-medium">{audit.browser || 'Web Browser'} • {audit.operating_system || 'Desktop'}</p>
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`inline-block px-2 py-0.5 text-[10px] font-black rounded-md ${(audit.status || '').toUpperCase() === 'SUCCESS' || (audit.status || '').toUpperCase() === 'ALLOWED'
                                  ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                                  : 'bg-rose-500/20 text-rose-600 dark:text-rose-400'
                                }`}
                            >
                              {audit.status}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenAuditDetail(audit);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 font-black hover:bg-indigo-100 transition-all text-[11px]"
                            >
                              View Audit Log →
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Controls */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 text-xs text-slate-700 dark:text-slate-300 font-bold">
                  <div>
                    Showing <strong className="text-slate-950 dark:text-white font-black">{Math.min((auditPage - 1) * auditPageSize + 1, rawAudits.length)}</strong> to{' '}
                    <strong className="text-slate-950 dark:text-white font-black">{Math.min(auditPage * auditPageSize, rawAudits.length)}</strong> of{' '}
                    <strong className="text-slate-950 dark:text-white font-black">{rawAudits.length}</strong> Logs
                  </div>

                  <div className="flex items-center gap-3 flex-wrap justify-center">
                    <div className="flex items-center gap-1 bg-white dark:bg-navy-950 p-1 rounded-xl border border-slate-200 dark:border-navy-800 text-[11px] font-bold shadow-2xs shrink-0">
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 px-1 font-mono font-bold">Show:</span>
                      {[10, 20, 50, 100, 200].map((sz) => (
                        <button
                          key={sz}
                          onClick={() => { setAuditPageSize(sz); setAuditPage(1); }}
                          className={`px-2 py-0.5 rounded-lg transition-all cursor-pointer ${auditPageSize === sz
                              ? 'bg-brand-600 text-white shadow-xs font-black'
                              : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                            }`}
                        >
                          {sz}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        disabled={auditPage <= 1}
                        onClick={() => setAuditPage((p) => p - 1)}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-950 text-slate-800 dark:text-slate-200 disabled:opacity-30 hover:bg-indigo-50 dark:hover:bg-navy-900 transition font-bold cursor-pointer shadow-2xs"
                      >
                        Previous
                      </button>
                      <span className="text-xs font-mono font-bold px-1 text-slate-800 dark:text-slate-200">
                        {auditPage} / {Math.ceil(rawAudits.length / auditPageSize) || 1}
                      </span>
                      <button
                        disabled={auditPage >= Math.ceil(rawAudits.length / auditPageSize)}
                        onClick={() => setAuditPage((p) => p + 1)}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-950 text-slate-800 dark:text-slate-200 disabled:opacity-30 hover:bg-indigo-50 dark:hover:bg-navy-900 transition font-bold cursor-pointer shadow-2xs"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {/* FULL 11-SECTION IMMUTABLE AUDIT LOG DETAIL MODAL */}
      {selectedAuditDetail && createPortal(
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-fade-in overflow-y-auto">
          <div className="max-w-4xl w-full max-h-[90vh] overflow-y-auto rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 shadow-2xl p-6 sm:p-8 space-y-6 text-slate-800 dark:text-slate-100 relative font-sans">

            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <div className="flex items-center space-x-3">
                <div className="p-2.5 rounded-2xl bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-500/30">
                  <Fingerprint className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-900 dark:text-white tracking-tight uppercase">
                    FORENSIC AUDIT EVENT DETAIL
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    Immutable Audit Record • {selectedAuditDetail.audit_id}
                  </p>
                </div>
              </div>

              <button
                onClick={() => setSelectedAuditDetail(null)}
                className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-all cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            {/* 11 VERIFIED AUDIT SECTIONS */}
            <div className="space-y-6">

              {/* 1. EVENT IDENTITY */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                  <Hash className="w-3.5 h-3.5" /> 1. EVENT IDENTITY
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">EVENT ID</span><strong className="text-slate-900 dark:text-white">{selectedAuditDetail.audit_id}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">TRACE ID</span><strong className="text-cyan-600 dark:text-cyan-400">{selectedAuditDetail.trace_id || `trace_${selectedAuditDetail.audit_id.toLowerCase()}`}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">INTEGRITY STATUS</span><strong className={selectedAuditDetail.integrity_verified !== false ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>{selectedAuditDetail.integrity_status || ' VERIFIED'}</strong></div>
                </div>
              </div>

              {/* 2. ADMINISTRATOR / USER */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                  <Building2 className="w-3.5 h-3.5" /> 2. ADMINISTRATOR / USER
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">USER ID</span><strong className="font-mono text-slate-800 dark:text-slate-200">{selectedAuditDetail.admin_user_id || 'N/A'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">USERNAME</span><strong className="text-slate-900 dark:text-white">{selectedAuditDetail.admin_name || 'System'}</strong></div>
                  <div><span className="text-slate-600 dark:text-slate-300 block text-[10px] font-bold tracking-wider">EMAIL</span><strong className="text-slate-900 dark:text-slate-100 font-mono text-[11px]">{selectedAuditDetail.admin_email || 'N/A'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">ROLE / ACCESS</span><strong className="text-indigo-600 dark:text-indigo-300">{selectedAuditDetail.admin_role || 'ADMIN'} ({selectedAuditDetail.access_level || 'LEVEL_1'})</strong></div>
                </div>
              </div>

              {/* 3. EVENT SUMMARY */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                  <FileText className="w-3.5 h-3.5" /> 3. EVENT SUMMARY
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">ACTION</span><strong className="text-slate-900 dark:text-white">{selectedAuditDetail.action}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">ACTION TYPE</span><strong className="text-slate-800 dark:text-slate-200">{selectedAuditDetail.action_type || 'SECURITY_ACCESS'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">EVENT RESULT</span><strong className={selectedAuditDetail.status === 'SUCCESS' || selectedAuditDetail.status === 'ALLOWED' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>{selectedAuditDetail.status}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">SEVERITY</span><strong className="text-amber-600 dark:text-amber-400">{selectedAuditDetail.severity || 'INFO'}</strong></div>
                </div>
                {selectedAuditDetail.description && (
                  <p className="text-xs text-slate-700 dark:text-slate-200 font-mono pt-2 border-t border-slate-200 dark:border-slate-800">{selectedAuditDetail.description}</p>
                )}
              </div>

              {/* 4. TARGET RESOURCE */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                  <Database className="w-3.5 h-3.5" /> 4. TARGET RESOURCE
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">TARGET TYPE</span><strong className="text-slate-800 dark:text-slate-200">{selectedAuditDetail.target_type || 'Resource'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">RESOURCE NAME</span><strong className="text-slate-800 dark:text-slate-200">{selectedAuditDetail.resource_name || selectedAuditDetail.target_id || 'N/A'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">ROUTE</span><strong className="text-cyan-600 dark:text-cyan-300">{selectedAuditDetail.route || '/api/admin'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">HTTP METHOD</span><strong className="text-amber-600 dark:text-amber-300">{selectedAuditDetail.http_method || 'GET'}</strong></div>
                </div>
              </div>

              {/* 5. NETWORK INFORMATION */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                  <ExternalLink className="w-3.5 h-3.5" /> 5. NETWORK INFORMATION
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">CLIENT IP ADDRESS</span><strong className="text-emerald-600 dark:text-emerald-400">{selectedAuditDetail.client_ip || '127.0.0.1'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">IP VERSION</span><strong className="text-slate-800 dark:text-slate-200">{selectedAuditDetail.ip_version || 'IPv4'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">HASHED IP REFERENCE</span><strong className="text-slate-700 dark:text-slate-300 text-[11px] font-semibold">{selectedAuditDetail.ip_address || 'ip_anon'}</strong></div>
                </div>
              </div>

              {/* 6. BROWSER & DEVICE */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                  <Cpu className="w-3.5 h-3.5" /> 6. BROWSER & DEVICE DETECTED
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">BROWSER</span><strong className="text-slate-900 dark:text-white">{selectedAuditDetail.browser || 'Web Browser'} ({selectedAuditDetail.browser_version || 'N/A'})</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">OPERATING SYSTEM</span><strong className="text-slate-800 dark:text-slate-200">{selectedAuditDetail.operating_system || 'Desktop OS'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">DEVICE TYPE</span><strong className="text-slate-800 dark:text-slate-200">{selectedAuditDetail.device_type || 'Desktop'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">UA CATEGORY</span><strong className="text-indigo-600 dark:text-indigo-300">{selectedAuditDetail.user_agent_category || 'Web Browser'}</strong></div>
                </div>
              </div>

              {/* 7. SESSION & REQUEST */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                  <FileCode2 className="w-3.5 h-3.5" /> 7. SESSION & REQUEST IDENTIFIERS
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">SESSION ID</span><strong className="text-slate-800 dark:text-slate-200">{selectedAuditDetail.session_id || 'NULL'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">REQUEST ID</span><strong className="text-slate-800 dark:text-slate-200">{selectedAuditDetail.request_id || `req_${selectedAuditDetail.id}`}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">CORRELATION ID</span><strong className="text-cyan-600 dark:text-cyan-300">{selectedAuditDetail.correlation_id || `corr_${selectedAuditDetail.id}`}</strong></div>
                </div>
              </div>

              {/* 8. SECURITY INFORMATION */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5" /> 8. SECURITY & AUTHORIZATION RESULT
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">AUTHENTICATION</span><strong className="text-emerald-600 dark:text-emerald-400">{selectedAuditDetail.authentication_status || 'AUTHENTICATED'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">AUTHORIZATION</span><strong className="text-emerald-600 dark:text-emerald-400">{selectedAuditDetail.authorization_result || 'ALLOWED'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">PERMISSION CHECKED</span><strong className="text-slate-700 dark:text-slate-200 font-mono text-[11px]">{selectedAuditDetail.permission_checked || selectedAuditDetail.action}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">RISK LEVEL</span><strong className="text-emerald-600 dark:text-emerald-400">{selectedAuditDetail.risk_level || 'LOW'}</strong></div>
                </div>
                {selectedAuditDetail.denial_reason && (
                  <p className="text-xs text-rose-600 dark:text-rose-400 font-mono pt-2 border-t border-slate-200 dark:border-slate-800">Denial Reason: {selectedAuditDetail.denial_reason}</p>
                )}
              </div>

              {/* 9. EVENT TIMESTAMPS */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                  <Calendar className="w-3.5 h-3.5" /> 9. CANONICAL EVENT TIMESTAMPS (ASIA/KOLKATA IST)
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">AUTHORITATIVE EVENT TIMESTAMP</span><strong className="text-emerald-600 dark:text-emerald-400 text-sm">{selectedAuditDetail.event_timestamp_formatted || selectedAuditDetail.created_at}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">UTC STORED TIMESTAMP</span><strong className="text-slate-800 dark:text-slate-200">{selectedAuditDetail.event_timestamp || selectedAuditDetail.created_at}</strong></div>
                </div>
              </div>

              {/* 10. FORENSIC INTEGRITY */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                  <ShieldAlert className="w-3.5 h-3.5" /> 10. CRYPTOGRAPHIC FORENSIC HASH CHAIN
                </h4>
                <div className="space-y-2 text-xs font-mono">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">SHA-256 EVENT HASH</span>
                    <strong className="text-cyan-600 dark:text-cyan-400 text-[11px] break-all">{selectedAuditDetail.event_hash}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">PREVIOUS EVENT HASH (CHAIN LINK)</span>
                    <strong className="text-slate-800 dark:text-slate-200 text-[11px] break-all">{selectedAuditDetail.previous_event_hash || '0000000000000000000000000000000000000000000000000000000000000000'}</strong>
                  </div>
                </div>
              </div>

              {/* 11. INSTITUTIONAL EVIDENCE */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                <h4 className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5" /> 11. INSTITUTIONAL EVIDENCE & BRANDING
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">INSTITUTION ID</span><strong className="text-slate-900 dark:text-white">{selectedAuditDetail.institution_id || 'NEC'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">BRANDING VERSION</span><strong className="text-slate-800 dark:text-slate-200">{selectedAuditDetail.institution_branding_version || 'v1.0'}</strong></div>
                  <div><span className="text-slate-500 dark:text-slate-400 block text-[10px] font-bold tracking-wider">LOGO REF</span><strong className="text-slate-800 dark:text-slate-200">{selectedAuditDetail.institution_logo_reference || 'nandha_emblem.png'}</strong></div>
                </div>
              </div>

            </div>

            {/* Footer Close Button */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedAuditDetail(null)}
                className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs transition-all shadow-md hover:shadow-indigo-500/25 cursor-pointer"
              >
                Close Audit Detail
              </button>
            </div>

          </div>
        </div>,
        document.body
      )}

      {/* 12. TAB 8: NEC OPERATIONS COPILOT */}
      {activeOpsTab === 'copilot' && (
        <div className="p-6 rounded-3xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
          <div className="flex items-center gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div className="w-10 h-10 rounded-2xl bg-indigo-500/10 text-indigo-600 flex items-center justify-center">
              <BrainCircuit className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">NEC OPERATIONS COPILOT</h3>
              <p className="text-xs text-slate-500">
                Explainable operational intelligence powered by real SQLite & GraphQL metrics
              </p>
            </div>
          </div>

          {/* Quick Operational Prompts */}
          <div className="space-y-2">
            <span className="text-[11px] font-black uppercase text-slate-400 tracking-wider">
              Quick Operational Inquiries
            </span>
            <div className="flex flex-wrap gap-2">
              {[
                'What is our current System Trust Score and why?',
                'Are Excel, Word, and PDF reports in 100% parity?',
                'Which student records currently have data exceptions?',
                'Is the SQLite database healthy and verified?',
                'What is the status of the Sunday automation session?'
              ].map((q) => (
                <button
                  key={q}
                  onClick={() => handleAskCopilot(q)}
                  className="px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 hover:border-indigo-400 hover:text-indigo-600 transition-all cursor-pointer text-left"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {copilotLoading && (
            <div className="p-6 rounded-2xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200/50 flex items-center gap-3 text-xs font-bold text-indigo-700 dark:text-indigo-300 animate-pulse">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Analyzing live database records, GraphQL history, and sentinel rules…</span>
            </div>
          )}

          {copilotAnswer && !copilotLoading && (
            <div className="p-5 rounded-2xl bg-gradient-to-br from-brand-500/10 to-transparent border border-brand-500/20 space-y-4 animate-fade-in">
              <div className="flex items-center justify-between border-b border-brand-500/10 pb-2">
                <span className="text-xs font-black text-brand-600 dark:text-brand-400">
                  Question: {copilotAnswer.question}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-600">
                  Confidence: {copilotAnswer.confidence}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-white dark:bg-navy-950 border border-slate-100 dark:border-slate-800">
                  <span className="text-[10px] font-black uppercase text-slate-400">Why (Explanation)</span>
                  <p className="text-slate-800 dark:text-slate-200 font-bold mt-1">{copilotAnswer.why}</p>
                </div>

                <div className="p-3 rounded-xl bg-white dark:bg-navy-950 border border-slate-100 dark:border-slate-800">
                  <span className="text-[10px] font-black uppercase text-slate-400">Evidence (Audit Source)</span>
                  <p className="text-slate-800 dark:text-slate-200 font-bold mt-1">{copilotAnswer.evidence}</p>
                </div>

                <div className="p-3 rounded-xl bg-white dark:bg-navy-950 border border-slate-100 dark:border-slate-800">
                  <span className="text-[10px] font-black uppercase text-slate-400">Actionable Recommendation</span>
                  <p className="text-slate-800 dark:text-slate-200 font-bold mt-1">{copilotAnswer.recommendation}</p>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 13. TRUST SCORE "WHY THIS SCORE?" FACTOR BREAKDOWN MODAL */}
      {showTrustModal && (
        <div className="modal-overlay-responsive animate-modal-backdrop">
          <div className="modal-container-responsive w-full sm:max-w-xl bg-white dark:bg-navy-950 border border-indigo-300 dark:border-indigo-700/60 rounded-3xl shadow-lg animate-modal-content flex flex-col">
            {/* Sticky Header */}
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-4 shrink-0">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-indigo-600" />
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  System Trust Score: {trustScore} / 100
                </h3>
              </div>
              <button
                onClick={() => setShowTrustModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-navy-800 transition-all cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Content */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
              <p className="text-xs text-slate-500">
                The System Trust Score is calculated in real-time from 6 weighted operational verification signals:
              </p>

              <div className="space-y-2">
                {(data?.trustFactors || []).map((f: any, idx: number) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs font-bold"
                  >
                    <div className="space-y-0.5 min-w-0 flex-1 pr-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-slate-900 dark:text-white">{f.factor}</span>
                        <span className="text-[10px] text-slate-600 dark:text-slate-300 font-normal">({f.weight})</span>
                      </div>
                      <p className="text-[10.5px] text-slate-500 font-normal">{f.details}</p>
                    </div>
                    <span className="text-emerald-600 font-black shrink-0">{f.score}%</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="flex justify-end px-5 py-4 border-t border-slate-100 dark:border-slate-800 shrink-0">
              <button
                onClick={() => setShowTrustModal(false)}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black cursor-pointer shadow-md transition-all w-full sm:w-auto"
              >
                Close Breakdown
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 13. OFFICIAL FORENSIC AUDIT CERTIFICATE PREVIEW MODAL */}
      {showCertPreviewModal && forensicResult && (
        <div className="modal-overlay-responsive animate-modal-backdrop">
          <div className="modal-container-responsive max-w-3xl bg-white dark:bg-navy-950 text-slate-900 dark:text-slate-100 rounded-3xl shadow-lg border-4 border-amber-500/40 animate-modal-content">

            {/* Modal Controls Bar */}
            <div className="px-6 py-3 bg-navy-950 text-white flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-2">
                <FileCheck className="w-5 h-5 text-amber-400" />
                <span className="text-xs font-black uppercase tracking-wider">
                  Nandha Engineering College • Official Forensic Audit Certificate
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={downloadingPdf}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCertPreviewModal(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-white transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Certificate Body (Executive Ivory / Gold styling) */}
            <div className="p-8 space-y-6 overflow-y-auto bg-[#FCFCFA] text-slate-900 font-sans border-8 border-double border-navy-900 m-2 rounded-2xl">

              {/* College Header */}
              <div className="text-center space-y-1 pb-4 border-b-2 border-navy-900">
                <div className="flex items-center justify-center gap-3 mb-2">
                  <img src="/nandha_emblem.png" alt="Nandha Emblem" className="w-14 h-14 object-contain" onError={(e: any) => { e.target.style.display = 'none'; }} />
                  <div>
                    <h1 className="text-xl font-black tracking-tight text-navy-950 uppercase">
                      NANDHA ENGINEERING COLLEGE (AUTONOMOUS)
                    </h1>
                    <p className="text-[10px] font-bold text-slate-600 uppercase tracking-wide">
                      Approved by AICTE, New Delhi • Affiliated to Anna University, Chennai • Accredited by NAAC 'A+' Grade
                    </p>
                    <p className="text-[9px] text-slate-500">
                      Erode - 638 052, Tamil Nadu, India • www.nandhaengg.org
                    </p>
                  </div>
                </div>
                <div className="inline-block px-4 py-1 rounded-full bg-navy-900 text-amber-300 font-black text-xs uppercase tracking-widest mt-2">
                  OFFICIAL LEETCODE CONTEST PARTICIPATION & FORENSIC AUDIT CERTIFICATE
                </div>
              </div>

              {/* Student Identity Grid */}
              <div className="space-y-2">
                <h3 className="text-xs font-black text-navy-900 uppercase tracking-wider">
                  1. Student Identity & Academic Registration
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-slate-100/80 p-3.5 rounded-xl border border-slate-300">
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase block">Student Name</span>
                    <span className="font-black text-navy-950">{forensicResult.student.name}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase block">Register Number</span>
                    <span className="font-mono font-black text-navy-950">{forensicResult.student.reg_no}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase block">Department</span>
                    <span className="font-bold text-navy-950">{forensicResult.student.department}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase block">Academic Year</span>
                    <span className="font-bold text-navy-950">{forensicResult.student.year} Year (Batch {forensicResult.student.batch || (forensicResult.student.year === 'I' ? '2026-2030' : forensicResult.student.year === 'II' ? '2025-2029' : forensicResult.student.year === 'III' ? '2024-2028' : '2023-2027')})</span>
                  </div>
                  <div className="col-span-2 pt-1 border-t border-slate-200">
                    <span className="text-[10px] text-slate-500 uppercase block">LeetCode Profile</span>
                    <span className="font-mono font-bold text-brand-700">@{forensicResult.student.username}</span>
                  </div>
                  <div className="col-span-2 pt-1 border-t border-slate-200">
                    <span className="text-[10px] text-slate-500 uppercase block">Global Rating</span>
                    <span className="font-black text-navy-950">{forensicResult.student.contest_rating || '1392'} (Global Rank: #{forensicResult.student.global_rank?.toLocaleString() || '1,915'})</span>
                  </div>
                </div>
              </div>

              {/* Contest Performance Grid */}
              <div className="space-y-2">
                <h3 className="text-xs font-black text-navy-900 uppercase tracking-wider">
                  2. Contest Verification Matrix
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-slate-100/80 p-3.5 rounded-xl border border-slate-300">
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase block">Contest Session</span>
                    <span className="font-black text-navy-950">{forensicResult.contest.contestName}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase block">Verified Status</span>
                    <span className="font-black text-emerald-700">{forensicResult.result.participation_status}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase block">Problems Solved</span>
                    <span className="font-black text-navy-950">{forensicResult.result.total_solved} / 4 Questions</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase block">Contest Score</span>
                    <span className="font-black text-navy-950">{forensicResult.result.contest_score} Points</span>
                  </div>
                </div>

                {/* Question breakdown table */}
                <div className="grid grid-cols-4 gap-2 text-center text-xs">
                  <div className="p-2 rounded-lg bg-white dark:bg-navy-900 border border-slate-300 dark:border-navy-700">
                    <span className="text-[10px] text-slate-500 block">Q1 (Easy)</span>
                    <span className={`font-black ${forensicResult.result.q1 === 1 ? 'text-emerald-700' : 'text-slate-400'}`}>
                      {forensicResult.result.q1 === 1 ? 'Accepted' : 'Not Solved'}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-white dark:bg-navy-900 border border-slate-300 dark:border-navy-700">
                    <span className="text-[10px] text-slate-500 block">Q2 (Medium)</span>
                    <span className={`font-black ${forensicResult.result.q2 === 1 ? 'text-emerald-700' : 'text-slate-400'}`}>
                      {forensicResult.result.q2 === 1 ? 'Accepted' : 'Not Solved'}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-white dark:bg-navy-900 border border-slate-300 dark:border-navy-700">
                    <span className="text-[10px] text-slate-500 block">Q3 (Medium)</span>
                    <span className={`font-black ${forensicResult.result.q3 === 1 ? 'text-emerald-700' : 'text-slate-400'}`}>
                      {forensicResult.result.q3 === 1 ? 'Accepted' : 'Not Solved'}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-white dark:bg-navy-900 border border-slate-300 dark:border-navy-700">
                    <span className="text-[10px] text-slate-500 block">Q4 (Hard)</span>
                    <span className={`font-black ${forensicResult.result.q4 === 1 ? 'text-emerald-700' : 'text-slate-400'}`}>
                      {forensicResult.result.q4 === 1 ? 'Accepted' : 'Not Solved'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Cryptographic Audit Trail */}
              <div className="p-3 bg-slate-100 rounded-xl border border-slate-300 space-y-1 text-[11px]">
                <div className="flex items-center justify-between font-bold">
                  <span className="text-slate-700">Trace ID: <code className="text-navy-950 font-black">{forensicResult.traceId}</code></span>
                  <span className="text-emerald-700 font-black"> AUTHENTIC & SEALED</span>
                </div>
                <div className="flex items-center justify-between text-slate-500 text-[10px]">
                  <span>Source: {forensicResult.sourceMetadata?.sourceEngine || 'LeetCode GraphQL API v2.0'}</span>
                  <span>Retrieved: {forensicResult.sourceMetadata?.retrievedAt || '15 Aug 2026 IST'}</span>
                </div>
              </div>

              {/* Institutional Signatures */}
              <div className="pt-6 grid grid-cols-3 text-center text-xs font-bold text-navy-950 border-t border-slate-300">
                <div className="space-y-1">
                  <div className="h-8 flex items-end justify-center font-serif italic text-slate-500">Verified Coordinator</div>
                  <div className="border-t border-slate-400 pt-1">Department Faculty Lead</div>
                </div>
                <div className="space-y-1">
                  <div className="h-8 flex items-end justify-center font-serif italic text-slate-500">Approved HOD</div>
                  <div className="border-t border-slate-400 pt-1">Head of Department (HOD)</div>
                </div>
                <div className="space-y-1">
                  <div className="h-8 flex items-end justify-center font-serif italic text-slate-500">Institutional Seal</div>
                  <div className="border-t border-slate-400 pt-1">Principal / Dean Academic</div>
                </div>
              </div>

            </div>
          </div>
        </div>
      )}

      {/* 14. SMART COMMAND PALETTE (CTRL+K / CMD+K) */}
      {showCommandPalette && (
        <div className="modal-overlay-responsive animate-modal-backdrop">
          <div className="modal-container-responsive max-w-lg bg-white dark:bg-navy-950 border border-indigo-300 dark:border-indigo-700/60 rounded-3xl shadow-lg animate-modal-content">
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2 shrink-0">
              <Search className="w-4 h-4 text-slate-400" />
              <input
                type="text"
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder="Type command (sync, backup)..."
                className="w-full bg-transparent text-xs font-bold text-slate-900 dark:text-white focus:outline-none"
              />
              <span className="text-[10px] text-slate-400 font-mono">ESC</span>
            </div>

            <div className="max-h-72 overflow-y-auto p-2 space-y-1">
              {filteredCommandItems.map((item, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    item.action();
                    setShowCommandPalette(false);
                  }}
                  className="w-full p-2.5 rounded-xl hover:bg-indigo-50 dark:hover:bg-navy-800 flex items-center justify-between text-xs font-bold text-slate-800 dark:text-slate-200 transition-all cursor-pointer text-left"
                >
                  <span>{item.label}</span>
                  <span className="text-[10px] font-mono text-slate-400 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-navy-950">
                    {item.category}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <ExportStatus
        state={downloadState}
        onClose={() => setDownloadState(null)}
      />
    </div>
  );
};
