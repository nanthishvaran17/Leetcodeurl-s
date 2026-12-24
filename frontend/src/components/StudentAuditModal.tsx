import React, { useState, useEffect, useCallback } from 'react';
import { formatContestRating } from '../utils/ratingUtils';
import { formatRomanYear } from '../utils/filterUtils';
import { safeDeptLabel, safeDisplayText } from '../utils/safeRender';
import { createPortal } from 'react-dom';
import {
  X,
  ShieldCheck,
  RefreshCw,
  FileText,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  AlertCircle,
  ExternalLink,
  Trophy,
  Code2,
  CalendarCheck,
  Activity,
} from 'lucide-react';
import api from '../services/api';
import { useNotification } from '../context/NotificationContext';
import { useScrollLock } from '../hooks/useScrollLock';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { SwipeHandle } from './SwipeHandle';

export interface StudentAuditModalProps {
  isOpen: boolean;
  studentId: number | string | null;
  studentName?: string;
  regNo?: string;
  sessionId?: number | string | null;
  onClose: () => void;
  onDownloadForensic?: (sessionId?: number | string | null) => Promise<void> | void;
}

function formatStatusLabel(raw?: string | null, fallback = 'Pending'): string {
  if (!raw) return fallback;
  const cleaned = String(raw).trim();
  if (!cleaned) return fallback;
  const upper = cleaned.toUpperCase();
  if (upper === 'OK' || upper === 'SUCCESS') return 'Synced';
  if (upper === 'NOT_STARTED') return 'Not Started';
  return cleaned
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function getActionBadgeStyle(action?: string): string {
  const act = String(action || '').toUpperCase();
  if (act.includes('DELETE') || act.includes('REMOVE') || act.includes('FAIL')) {
    return 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200 dark:border-rose-800/70';
  }
  if (act.includes('CREATE') || act.includes('VERIFY') || act.includes('SYNC') || act.includes('APPROVE')) {
    return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70';
  }
  if (act.includes('UPDATE') || act.includes('EDIT') || act.includes('PATCH')) {
    return 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800/70';
  }
  return 'bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 border-brand-200 dark:border-brand-800/70';
}

function formatShortDate(iso?: string | null): { date: string; time: string } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return {
    date: d.toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' }),
    time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
  };
}

export const StudentAuditModal: React.FC<StudentAuditModalProps> = ({
  isOpen,
  studentId,
  studentName,
  regNo,
  sessionId,
  onClose,
  onDownloadForensic,
}) => {
  const { notify } = useNotification();
  const [loading, setLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [auditData, setAuditData] = useState<any>(null);

  useScrollLock(isOpen);
  useEscapeKey(onClose, isOpen);

  const fetchAuditData = useCallback(async () => {
    if (!studentId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.get(`/students/${encodeURIComponent(studentId)}/audit-history`, {
        params: { _t: Date.now() },
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (res.data) {
        setAuditData(res.data);
      } else {
        setError('No audit response received from backend.');
      }
    } catch (err: any) {
      console.error('Failed to load student audit log:', err);
      const msg = err.response?.data?.detail || err.message || 'Unable to load student audit history.';
      setError(msg);
      notify.error('Audit Load Error', msg, { category: 'FORENSIC AUDIT' });
    } finally {
      setLoading(false);
    }
  }, [studentId, notify]);

  useEffect(() => {
    if (isOpen && studentId) {
      fetchAuditData();
    }
  }, [isOpen, studentId, fetchAuditData]);

  useEffect(() => {
    if (!isOpen || !studentId) return;
    const handleLiveStudentChange = (e: Event) => {
      const detail = (e as CustomEvent<any>)?.detail || {};
      const inner = detail?.latest || detail || {};
      const targetId = inner?.student_id ?? inner?.entityId ?? inner?.id;
      const targetReg = inner?.reg_no || inner?.data?.reg_no;
      if (
        (targetId != null && String(targetId) === String(studentId)) ||
        (regNo && targetReg && String(targetReg).toUpperCase() === String(regNo).toUpperCase())
      ) {
        fetchAuditData();
      }
    };
    window.addEventListener('student_updated', handleLiveStudentChange);
    window.addEventListener('nec_realtime_sync', handleLiveStudentChange);
    return () => {
      window.removeEventListener('student_updated', handleLiveStudentChange);
      window.removeEventListener('nec_realtime_sync', handleLiveStudentChange);
    };
  }, [isOpen, studentId, regNo, fetchAuditData]);

  const handleExportPdf = async () => {
    if (!onDownloadForensic || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await onDownloadForensic(sessionId);
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (!isOpen) return null;

  const pipeline = auditData?.stats_pipeline || {};
  const logs: any[] = Array.isArray(auditData?.logs) ? auditData.logs : [];
  const stInfo = auditData?.student || {};

  const displayName = stInfo.name || studentName || 'Student';
  const displayReg = stInfo.reg_no || regNo || `ID: ${studentId}`;
  const syncRaw = String(pipeline.sync_status || '').toLowerCase();
  const isSyncOk = syncRaw === 'success' || syncRaw === 'ok';
  const isSyncFail = syncRaw === 'failed' || syncRaw === 'error';

  const valRaw = String(pipeline.validation_status || '').toLowerCase();
  const isValidated = valRaw === 'verified' || valRaw === 'valid';

  const easySolved = Number(pipeline.easy_solved || 0);
  const mediumSolved = Number(pipeline.medium_solved || 0);
  const hardSolved = Number(pipeline.hard_solved || 0);
  const totalSolved = Number(pipeline.total_solved || 0);
  const breakdownSum = easySolved + mediumSolved + hardSolved;

  const formattedRating = formatContestRating(pipeline.contest_rating, 'Unrated', pipeline.attended_contests);

  const verifiedFmt = formatShortDate(pipeline.last_verified_at);
  const attemptFmt = formatShortDate(pipeline.last_attempt_at);

  return createPortal(
    <div
      className="fixed inset-0 z-[99999999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/75 sm:backdrop-blur-sm animate-fade-in"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#0b101b] border-t sm:border border-slate-200/90 dark:border-white/[0.09] rounded-t-[26px] sm:rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[92vh] sm:max-h-[88vh] animate-slide-up sm:animate-scale-in">
        {/* Mobile Swipe Indicator */}
        <SwipeHandle
          onClose={onClose}
          className="sm:hidden pt-2.5 pb-1 bg-[#0b1120] shrink-0"
          pillClassName="bg-white/30 hover:bg-white/50"
        />

        {/* Refined Obsidian Header */}
        <div className="px-4 py-3.5 sm:px-5 sm:py-4 bg-[#0b1120] text-white border-b border-white/[0.08] flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-400/25 flex items-center justify-center shrink-0 mt-0.5">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm sm:text-base font-extrabold tracking-tight text-white truncate">
                  Forensic &amp; Audit Ledger
                </h3>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    isSyncOk
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                      : isSyncFail
                      ? 'bg-rose-500/15 text-rose-300 border-rose-400/25'
                      : 'bg-amber-500/15 text-amber-300 border-amber-400/25'
                  }`}
                >
                  {formatStatusLabel(pipeline.sync_status, 'Pending')}
                </span>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap mt-1 text-[11px] font-mono">
                <span className="font-bold text-slate-200 truncate max-w-[200px] sm:max-w-none">
                  {displayName}
                </span>
                <span className="text-emerald-300 font-semibold">{displayReg}</span>
                {stInfo.department && (
                  <>
                    <span className="text-slate-300 font-sans font-medium">
                      {safeDeptLabel(stInfo.department)}
                      {stInfo.year_level ? ` (${formatRomanYear(stInfo.year_level, displayReg)})` : ''}
                    </span>
                  </>
                )}
              </div>

              {(stInfo.username || stInfo.phone_number || stInfo.twelfth_cutoff != null) && (
                <div className="mt-1.5 flex items-center flex-wrap gap-1.5">
                  {stInfo.username && (
                    stInfo.leetcode_url ? (
                      <a
                        href={stInfo.leetcode_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[10.5px] font-mono text-slate-300 hover:text-white transition-colors"
                      >
                        <span>@{stInfo.username}</span>
                        <ExternalLink className="w-2.5 h-2.5 text-slate-400" />
                      </a>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[10.5px] font-mono text-slate-300">
                        @{stInfo.username}
                      </span>
                    )
                  )}
                  {stInfo.phone_number && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[10.5px] font-mono text-sky-200">
                      Phone: {stInfo.phone_number}
                    </span>
                  )}
                  {stInfo.twelfth_cutoff != null && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[10.5px] font-mono text-amber-200">
                      12th Cut-off: {Number(stInfo.twelfth_cutoff).toFixed(1)}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.16] text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
            title="Close modal"
            aria-label="Close Forensic Audit Ledger"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4 custom-scrollbar bg-slate-50/80 dark:bg-[#080c15]">
          {loading && !auditData && (
            <div className="space-y-4 py-2">
              <div className="bg-white dark:bg-[#0f1523] rounded-2xl p-4 border border-slate-200/80 dark:border-white/[0.07] space-y-3 animate-pulse">
                <div className="h-3.5 w-44 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="h-16 rounded-xl bg-slate-100 dark:bg-slate-800/70" />
                  ))}
                </div>
              </div>
              <div className="h-24 rounded-2xl bg-white dark:bg-[#0f1523] border border-slate-200/80 dark:border-white/[0.07] animate-pulse" />
            </div>
          )}

          {!loading && error && (
            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <h4 className="text-xs font-bold">Failed to Load Audit History</h4>
                <p className="text-xs mt-1 break-words">{safeDisplayText(error, 'Unable to load audit ledger.')}</p>
                <button
                  type="button"
                  onClick={fetchAuditData}
                  className="mt-3 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry Request</span>
                </button>
              </div>
            </div>
          )}

          {auditData && !error && (
            <>
              {/* Telemetry Pipeline Verification Card */}
              <div className="bg-white dark:bg-[#0f1523] rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 dark:border-white/[0.08] shadow-xs space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Database className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 truncate">
                      Pipeline Telemetry
                    </h4>
                  </div>
                  {loading && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400">
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      Refreshing
                    </span>
                  )}
                </div>

                {/* Compact 2x2 Grid on Mobile, 4-Column on Desktop */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded-xl p-3 bg-slate-50/90 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06] flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <span>Validation</span>
                      {isValidated ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      )}
                    </div>
                    <div className="mt-1.5 text-sm font-extrabold text-slate-900 dark:text-white tracking-tight">
                      {formatStatusLabel(pipeline.validation_status, 'Unverified')}
                    </div>
                  </div>

                  <div className="rounded-xl p-3 bg-slate-50/90 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06] flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <span>Solved</span>
                      <Code2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-1.5">
                      <span className="text-sm font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {totalSolved.toLocaleString('en-IN')}
                      </span>
                      <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">problems</span>
                    </div>
                  </div>

                  <div className="rounded-xl p-3 bg-slate-50/90 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06] flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <span>Rating</span>
                      <Trophy className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                    </div>
                    <div className="mt-1.5 text-sm font-extrabold tabular-nums text-brand-600 dark:text-brand-400">
                      {formattedRating}
                    </div>
                  </div>

                  <div className="rounded-xl p-3 bg-slate-50/90 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06] flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <span>Verified</span>
                      <CalendarCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </div>
                    <div className="mt-1.5">
                      <div className="text-xs sm:text-sm font-extrabold text-slate-800 dark:text-slate-100 leading-tight">
                        {verifiedFmt ? verifiedFmt.date : 'Never'}
                      </div>
                      {verifiedFmt && (
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                          {verifiedFmt.time}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Difficulty Breakdown Strip (Uses real E/M/H counts from backend) */}
                {breakdownSum > 0 && (
                  <div className="pt-1 space-y-1.5">
                    <div className="h-1.5 w-full rounded-full overflow-hidden bg-slate-100 dark:bg-white/[0.06] flex">
                      {easySolved > 0 && (
                        <div
                          className="bg-emerald-500 h-full"
                          style={{ width: `${(easySolved / breakdownSum) * 100}%` }}
                        />
                      )}
                      {mediumSolved > 0 && (
                        <div
                          className="bg-amber-500 h-full"
                          style={{ width: `${(mediumSolved / breakdownSum) * 100}%` }}
                        />
                      )}
                      {hardSolved > 0 && (
                        <div
                          className="bg-rose-500 h-full"
                          style={{ width: `${(hardSolved / breakdownSum) * 100}%` }}
                        />
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 flex-wrap gap-2">
                      <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1">
                          Easy <strong className="tabular-nums text-slate-900 dark:text-white">{easySolved}</strong>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          Med <strong className="tabular-nums text-slate-900 dark:text-white">{mediumSolved}</strong>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          Hard <strong className="tabular-nums text-slate-900 dark:text-white">{hardSolved}</strong>
                        </span>
                      </div>
                      {attemptFmt && (
                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          Last attempt: {attemptFmt.date}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {pipeline.error_message && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <span className="break-words leading-relaxed">{pipeline.error_message}</span>
                  </div>
                )}
              </div>

              {/* Audit Activity Trail */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between px-0.5">
                  <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-brand-500" />
                    <span>Audit Event Ledger</span>
                  </h4>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums bg-slate-200/80 dark:bg-white/[0.08] text-slate-700 dark:text-slate-300">
                    {logs.length} {logs.length === 1 ? 'event' : 'events'}
                  </span>
                </div>

                {logs.length === 0 ? (
                  <div className="bg-white dark:bg-[#0f1523] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] p-4 flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        Clean Audit Trail
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        No manual overrides or administrative modifications recorded for this student.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white dark:bg-[#0f1523] rounded-2xl border border-slate-200/90 dark:border-white/[0.08] divide-y divide-slate-100 dark:divide-white/[0.06] max-h-64 overflow-y-auto custom-scrollbar">
                    {logs.map((log: any) => {
                      const ts = formatShortDate(log.timestamp);
                      const fieldChanges: Array<{ field: string; old: string; new: string }> = Array.isArray(log.changes) ? log.changes : [];
                      const summaryHeadline = typeof log.details === 'string' && log.details.includes('|')
                        ? log.details.split('|')[0].trim()
                        : (log.details || 'Event logged successfully.');
                      return (
                        <div key={log.id} className="p-3.5 flex items-start gap-3">
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wide border ${getActionBadgeStyle(
                                    log.action
                                  )}`}
                                >
                                  {log.action}
                                </span>
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  by <strong className="text-slate-800 dark:text-slate-200">{log.actor_name || log.user_name || 'System'}</strong>
                                </span>
                                {log.actor_role && (
                                  <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase tracking-wide bg-slate-100 dark:bg-white/[0.07] text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-white/[0.08]">
                                    {log.actor_role}
                                  </span>
                                )}
                              </div>
                              {ts && (
                                <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                                  {ts.date} - {ts.time}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-700 dark:text-slate-300 break-words leading-relaxed">
                              {summaryHeadline}
                            </p>
                            {fieldChanges.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {fieldChanges.map((chg, idx) => (
                                  <span
                                    key={`${log.id}-chg-${idx}`}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] text-[10.5px] font-mono text-slate-700 dark:text-slate-200"
                                  >
                                    <span className="font-sans font-bold text-slate-500 dark:text-slate-400">{chg.field}:</span>
                                    <span className="text-rose-600 dark:text-rose-300 line-through">{chg.old}</span>
                                    <span className="text-slate-400">→</span>
                                    <span className="text-emerald-600 dark:text-emerald-300 font-bold">{chg.new}</span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer Action Bar */}
        <div className="px-4 py-3 sm:px-5 bg-white dark:bg-[#0b101b] border-t border-slate-200/90 dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0 safe-area-bottom">
          <button
            type="button"
            onClick={fetchAuditData}
            disabled={loading}
            className="px-3 py-2 min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-slate-700 dark:text-slate-200 font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            {onDownloadForensic && (
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={downloadingPdf}
                className="px-3.5 sm:px-4 py-2 min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors shadow-xs cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                {downloadingPdf ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{downloadingPdf ? 'Exporting...' : 'Export PDF'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 sm:px-4 py-2 min-h-[40px] rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white/[0.1] dark:hover:bg-white/[0.16] text-white font-bold text-xs transition-colors cursor-pointer shrink-0"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
