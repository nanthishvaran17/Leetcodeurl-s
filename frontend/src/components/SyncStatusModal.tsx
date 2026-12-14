import React, { useState, useEffect, useRef } from 'react';
import ReactDOM from 'react-dom';
import { useScrollLock } from '../hooks/useScrollLock';
import { Activity, RefreshCw, X, AlertTriangle, CheckCircle2, Clock, ShieldCheck, Database, UserCheck, AlertCircle, XCircle } from 'lucide-react';
import { getSyncStatus, getDataFreshness } from '../services/api';
import { useLiveLeaderboard } from '../hooks/useLiveLeaderboard';
import { SwipeHandle } from './SwipeHandle';

interface SyncStatusModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SyncStatusModal: React.FC<SyncStatusModalProps> = ({ isOpen, onClose }) => {
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<any>(null);
  const [freshness, setFreshness] = useState<any>(null);
  const [refreshBadge, setRefreshBadge] = useState<string>('');
  const activeJobIdRef = useRef<string | null>(null);
  const lastWsRefreshRef = useRef<number>(0);

  const isScopedUser = (() => {
    try {
      const uStr = localStorage.getItem('user');
      if (!uStr) return false;
      const u = JSON.parse(uStr);
      const r = String(u?.override_role || u?.role || '').trim().toLowerCase();
      return !['admin', 'administrator', 'super admin', 'super_admin', 'principal', 'management', 'director', 'executive'].includes(r);
    } catch {
      return false;
    }
  })();

  // Subscribe to live WebSocket progress events
  useLiveLeaderboard((data) => {
    if (!isOpen || !data) return;

    if (data.type === 'sync_progress') {
      // Prevent stale job event pollution
      if (activeJobIdRef.current && data.job_id && data.job_id !== activeJobIdRef.current) {
        activeJobIdRef.current = data.job_id;
      }

      // Scoped users (Staff/Faculty/HOD): throttle scoped API refresh instead of overwriting with global 563 WS numbers
      if (syncStatus?.is_scoped || isScopedUser) {
        const now = Date.now();
        if (now - lastWsRefreshRef.current >= 1200) {
          lastWsRefreshRef.current = now;
          fetchStatus(false);
        }
        return;
      }

      setSyncStatus((prev: any) => ({
        ...prev,
        is_running: true,
        operation: 'RUNNING',
        status: 'RUNNING',
        job_id: data.job_id,
        total: data.total,
        total_students: data.total,
        processed: data.processed,
        completed: data.processed,
        successful: data.successful,
        success: data.successful,
        profiles_synced: data.successful,
        failed: data.failed,
        pending: data.pending,
        pending_usernames: data.pending,
        invalid: data.invalid,
        current_student: data.current_student,
        current_username: data.current_username,
        current_student_status: data.current_status,
        progress_percentage: data.progress_percent,
        progress_percent: data.progress_percent,
        recent_completed: data.recent_completed || prev?.recent_completed || []
      }));
    } else if (data.type === 'SYNC_COMPLETED') {
      setSyncStatus((prev: any) => ({
        ...prev,
        is_running: false,
        operation: 'COMPLETED',
        status: 'COMPLETED',
        progress_percentage: 100,
        progress_percent: 100,
        completed: prev?.total || prev?.total_students || 0,
        processed: prev?.total || prev?.total_students || 0
      }));
      fetchStatus(false);
    }
  });

  const fetchStatus = async (isManual = false) => {
    if (isManual) {
      setRefreshing(true);
    } else if (!syncStatus) {
      setLoading(true);
    }
    setError(null);

    try {
      const [statusData, freshnessData] = await Promise.all([
        getSyncStatus().catch(() => null),
        getDataFreshness().catch(() => null)
      ]);

      if (statusData) {
        setSyncStatus(statusData);
        if (statusData.job_id) {
          activeJobIdRef.current = statusData.job_id;
        }
      }
      if (freshnessData) {
        setFreshness(freshnessData);
      }

      if (!statusData && !freshnessData) {
        throw new Error("Unable to retrieve synchronization status.");
      }

      if (isManual) {
        setRefreshBadge('Updated');
        setTimeout(() => setRefreshBadge(''), 2000);
      }
    } catch (err: any) {
      console.warn("Sync status fetch error:", err);
      setError("The synchronization service is temporarily unavailable.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useScrollLock(isOpen);

  // Keyboard ESC Key listener & Polling fallback (2s while running, 15s otherwise)
  useEffect(() => {
    if (!isOpen) return;

    fetchStatus();

    const pollInterval = setInterval(() => {
      fetchStatus(false);
    }, syncStatus?.is_running ? 2000 : 15000);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      clearInterval(pollInterval);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, syncStatus?.is_running]);

  if (!isOpen) return null;

  const isRunning = syncStatus?.is_running ?? false;
  const systemStatus = syncStatus?.system_status || 'Operational';
  const lastSyncTime = syncStatus?.last_sync_timestamp || freshness?.last_sync_timestamp || 'Just now';
  const totalStudents = syncStatus?.total || syncStatus?.total_students || freshness?.total_students || 0;
  const processed = syncStatus?.processed ?? syncStatus?.completed ?? (isRunning ? 0 : totalStudents);
  const successful = syncStatus?.successful ?? syncStatus?.success ?? (isRunning ? 0 : totalStudents);
  const pending = syncStatus?.pending ?? syncStatus?.pending_usernames ?? 0;
  const failed = syncStatus?.failed ?? 0;
  const invalid = syncStatus?.invalid ?? 0;
  const progressPercent = syncStatus?.progress_percent ?? syncStatus?.progress_percentage ?? (totalStudents > 0 ? Math.round((processed / totalStudents) * 100 * 10) / 10 : 0);
  const currentStudent = syncStatus?.current_student;
  const currentUsername = syncStatus?.current_username;
  const currentStatus = syncStatus?.current_student_status;
  const recentCompleted: any[] = syncStatus?.recent_completed || [];

  const getWorkerStatusBadge = () => {
    if (isRunning) {
      return { text: ' Sync Engine Running', color: 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/30' };
    }
    if (syncStatus?.operation === 'COMPLETED' || syncStatus?.status === 'COMPLETED') {
      return { text: 'Synchronization Complete', color: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30' };
    }
    if (syncStatus?.operation === 'FAILED' || syncStatus?.status === 'FAILED') {
      return { text: 'Sync Engine Error', color: 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/30' };
    }
    return { text: ' Sync Engine Ready', color: 'text-brand-600 dark:text-brand-400 bg-brand-500/10 border-brand-500/30' };
  };
  const workerBadge = getWorkerStatusBadge();

  const getInitiatedByDisplay = () => {
    const raw = syncStatus?.triggered_by || syncStatus?.last_triggered_by;
    if (!raw) return 'System Auto-Sync';

    let activeUser = '';
    try {
      const uStr = localStorage.getItem('user');
      if (uStr) {
        const u = JSON.parse(uStr);
        activeUser = u.full_name || u.name || u.displayName || u.username || (u.email ? u.email.split('@')[0] : '');
      }
    } catch (e) {}

    const lower = raw.toLowerCase();
    if (lower.includes('system automated sync') || lower.includes('automated sync')) {
      return 'System Automated Sync';
    }
    if (lower === 'admin' || lower === 'system') {
      return activeUser ? `${activeUser} (Admin)` : 'Administrator';
    }
    if (raw.startsWith('scheduler_')) {
      const jobName = raw.replace('scheduler_', '').replace(/_/g, ' ');
      return `Auto-Scheduler (${jobName})`;
    }
    if (raw.startsWith('excel_import')) {
      return `Excel Import (${raw.replace('excel_import_', '')})`;
    }
    return activeUser && !lower.includes(activeUser.toLowerCase()) ? `${activeUser} (${raw})` : raw;
  };

  const modalContent = (
    <div
      className="modal-overlay-responsive animate-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-container-responsive max-w-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-lg animate-modal-content">
        {/* Mobile Top Swipe Bar */}
        <SwipeHandle onClose={onClose} className="pt-2 pb-0 block sm:hidden shrink-0" />
        
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-navy-800 bg-slate-50/50 dark:bg-navy-950/50 shrink-0 safe-area-pt">
          <div className="flex items-center space-x-3">
            <div className="p-2 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-400 border border-brand-500/20">
              <Activity className={`w-5 h-5 ${isRunning ? 'animate-spin' : ''}`} />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight flex items-center space-x-2">
                <span>Live Synchronization Engine</span>
              </h3>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Real-time per-student telemetry & sync progress
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close Sync Engine Status"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-navy-800 transition-all cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="overflow-y-auto flex-1 min-h-0 p-5 sm:p-6 flex flex-col gap-5 sm:gap-6 text-xs">
          
          {loading ? (
            <div className="py-12 text-center space-y-3">
              <RefreshCw className="w-8 h-8 text-brand-500 animate-spin mx-auto" />
              <p className="text-sm font-extrabold text-slate-700 dark:text-slate-300">
                Loading current synchronization status...
              </p>
            </div>
          ) : error ? (
            <div className="p-6 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-center space-y-3">
              <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
              <h4 className="text-sm font-black text-rose-700 dark:text-rose-300">
                Unable to retrieve synchronization status
              </h4>
              <p className="text-xs text-rose-600 dark:text-rose-400">
                {error}
              </p>
              <button
                type="button"
                onClick={() => fetchStatus(true)}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs transition-all shadow-md shadow-rose-600/30 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              {/* Progress Bar & Header Banner */}
              <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-navy-950/80 border border-slate-200/80 dark:border-navy-800 shadow-sm flex flex-col gap-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-black">
                  <div className={`px-3 py-1.5 rounded-xl border flex items-center space-x-2 shrink-0 ${workerBadge.color}`}>
                    <span className={`w-2 h-2 rounded-full ${isRunning ? 'bg-amber-500 animate-ping' : 'bg-emerald-500'}`} />
                    <span className="font-black tracking-tight">{workerBadge.text}</span>
                  </div>
                  <div className="font-mono text-xs sm:text-sm text-slate-900 dark:text-white shrink-0 ml-auto bg-white dark:bg-navy-900 px-3 py-1 rounded-xl border border-slate-200/60 dark:border-navy-800 shadow-2xs">
                    <span>{processed}</span> <span className="text-slate-400">/ {totalStudents}</span>
                    <span className="ml-2 text-brand-600 dark:text-brand-400 font-bold">({progressPercent}%)</span>
                  </div>
                </div>

                {/* Progress Bar Track */}
                <div className="w-full h-3 bg-slate-200 dark:bg-navy-800 rounded-full overflow-hidden p-0.5 border border-slate-300/50 dark:border-navy-700">
                  <div
                    className="h-full bg-gradient-to-r from-brand-600 via-indigo-600 to-emerald-500 rounded-full transition-all duration-300 relative shadow-sm"
                    style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }}
                  />
                </div>

                {/* Currently Processing Student Indicator */}
                {isRunning && (
                  <div className="pt-2.5 border-t border-slate-200/60 dark:border-navy-800 flex items-center justify-between text-[11px] gap-2">
                    <div className="flex items-center space-x-2 truncate min-w-0">
                      <RefreshCw className="w-3.5 h-3.5 text-brand-500 animate-spin flex-shrink-0" />
                      <span className="text-slate-500 dark:text-slate-400 font-semibold shrink-0">Processing:</span>
                      <span className="font-black text-slate-900 dark:text-white truncate">
                        {currentStudent || 'Connecting...'}
                      </span>
                      {currentUsername && (
                        <span className="text-slate-400 font-mono text-[10px] truncate shrink-0">
                          @{currentUsername}
                        </span>
                      )}
                    </div>
                    {currentStatus && (
                      <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase font-mono shrink-0 ${
                        currentStatus === 'SUCCESS' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' :
                        currentStatus === 'PENDING_USERNAME' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' :
                        'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                      }`}>
                        {currentStatus}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* 3-Column Real-Time Metrics Counters */}
              <div className="grid grid-cols-3 gap-3 sm:gap-4">
                <div className="p-3.5 sm:p-4 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 text-center shadow-2xs">
                  <div className="text-[10px] font-black uppercase text-emerald-700 dark:text-emerald-400 tracking-wider">
                    Successful
                  </div>
                  <div className="text-xl sm:text-2xl font-black text-emerald-600 dark:text-emerald-300 font-mono mt-1">
                    {successful}
                  </div>
                </div>

                <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 text-center shadow-2xs">
                  <div className="text-[10px] font-black uppercase text-amber-700 dark:text-amber-400 tracking-wider">
                    Pending
                  </div>
                  <div className="text-xl sm:text-2xl font-black text-amber-600 dark:text-amber-300 font-mono mt-1">
                    {pending}
                  </div>
                </div>

                <div className="p-3.5 sm:p-4 rounded-2xl bg-rose-50/80 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-800/60 text-center shadow-2xs">
                  <div className="text-[10px] font-black uppercase text-rose-700 dark:text-rose-400 tracking-wider">
                    Failed / Invalid
                  </div>
                  <div className="text-xl sm:text-2xl font-black text-rose-600 dark:text-rose-300 font-mono mt-1">
                    {failed + invalid}
                  </div>
                </div>
              </div>

              {/* Real "Recently Synced" Live Stream */}
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400 px-1">
                  <span className="tracking-wider text-[10.5px]">RECENTLY SYNCHRONIZED PROFILES</span>
                  <span className="text-[10px] font-mono bg-slate-100 dark:bg-navy-900 px-2 py-0.5 rounded-md border border-slate-200/60 dark:border-navy-800">{recentCompleted.length} recorded</span>
                </div>
                
                <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900 text-slate-200 font-mono text-[11px] max-h-40 overflow-y-auto space-y-2 border border-slate-800 shadow-inner">
                  {recentCompleted.length > 0 ? (
                    recentCompleted.map((rec: any, idx: number) => {
                      const isOk = rec.status === 'SUCCESS' || rec.status === 'VERIFIED' || rec.status === 'PROFILE_VERIFIED';
                      return (
                        <div key={idx} className="flex items-center justify-between text-[10.5px] py-1 border-b border-slate-800/60 last:border-0">
                          <div className="flex items-center space-x-2 truncate">
                            {isOk ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                            )}
                            <span className="text-slate-100 font-sans font-bold truncate">{rec.student_name}</span>
                            {rec.username && (
                              <span className="text-slate-500 text-[10px]">@{rec.username}</span>
                            )}
                          </div>
                          <div className="flex-shrink-0 ml-2">
                            {isOk && rec.total_solved !== null && rec.total_solved !== undefined ? (
                              <span className="text-emerald-400 font-bold">{rec.total_solved} solved</span>
                            ) : (
                              <span className="text-rose-400 font-bold text-[10px]">{rec.status}</span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  ) : syncStatus?.recent_logs && syncStatus.recent_logs.length > 0 ? (
                    syncStatus.recent_logs.slice(-6).map((log: string, idx: number) => (
                      <div key={idx} className="truncate text-slate-300 text-[10.5px] leading-relaxed py-0.5">{log}</div>
                    ))
                  ) : (
                    <div className="text-slate-500 py-3 text-center text-xs">
                      {isRunning ? 'Listening for per-student sync events...' : `Synchronization engine ready (${successful} verified profiles).`}
                    </div>
                  )}
                </div>
              </div>

              {/* Timestamp Footer Info */}
              <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-navy-950/80 border border-slate-200/80 dark:border-navy-800 shadow-sm flex flex-col gap-3 text-xs">
                <div className="flex flex-wrap sm:flex-nowrap justify-between items-center gap-3">
                  <span className="font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider text-[10px] shrink-0">
                    Last Successful Sync
                  </span>
                  <span className="font-black text-slate-900 dark:text-white font-mono text-right whitespace-nowrap text-xs sm:text-sm">
                    {lastSyncTime}
                  </span>
                </div>
                {(syncStatus?.triggered_by || syncStatus?.last_triggered_by) && (
                  <div className="flex flex-wrap sm:flex-nowrap justify-between items-center gap-3 pt-3 border-t border-slate-200/70 dark:border-navy-800">
                    <span className="font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider text-[10px] shrink-0">
                      Initiated By / Device
                    </span>
                    <span className="font-extrabold text-brand-600 dark:text-brand-400 font-mono text-right truncate max-w-[240px] text-xs sm:text-sm">
                      {getInitiatedByDisplay()}
                    </span>
                  </div>
                )}
              </div>
            </>
          )}

        </div>

        {/* Modal Footer Actions */}
        <div className="flex items-center justify-between p-4 border-t border-slate-100 dark:border-navy-800 bg-slate-50/50 dark:bg-navy-950/50 shrink-0 safe-area-pb">
          <button
            type="button"
            onClick={() => fetchStatus(true)}
            disabled={refreshing}
            className="px-4 py-2 bg-brand-50 dark:bg-brand-950/50 hover:bg-brand-100 dark:hover:bg-brand-900/60 text-brand-700 dark:text-brand-300 rounded-xl text-xs font-bold transition-all border border-brand-200 dark:border-brand-800 flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshBadge || (refreshing ? 'Refreshing...' : 'Refresh Status')}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-100 dark:bg-navy-800 hover:bg-slate-200 dark:hover:bg-navy-700 text-slate-900 dark:text-white rounded-xl text-xs font-extrabold transition-colors cursor-pointer"
          >
            {isRunning ? 'Run in Background' : 'Close Summary'}
          </button>
        </div>

      </div>
    </div>
  );

  return ReactDOM.createPortal(modalContent, document.body);
};
