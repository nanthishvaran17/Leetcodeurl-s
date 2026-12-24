import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  FileSpreadsheet,
  Send,
  X,
  CheckCircle2,
  Clock,
  Loader2,
  Plus,
  Check,
} from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { GlobalModalBackdrop } from './GlobalModalBackdrop';
import { useEscapeKey } from '../hooks/useEscapeKey';

interface DeptSummaryItem {
  dept: string;
  filename: string;
  students: number;
  official_attended: number;
  not_attended: number;
  virtual_attended: number;
  data_errors: number;
}

interface RecipientItem {
  email: string;
  name: string;
  role: string;
  department: string;
  source?: string;
}

interface ApprovalPayload {
  status: string;
  approved?: boolean;
  dismissed?: boolean;
  scheduled_date?: string;
  scheduled_time?: string;
  ready_at_ist?: string;
  session_id?: number | null;
  contest_name?: string;
  session_date?: string;
  total_students?: number;
  departments?: DeptSummaryItem[];
  report_recipients_count?: number;
  all_staff_recipients_count?: number;
  recipients_preview?: RecipientItem[];
}

export const SundayReportApprovalModal: React.FC = () => {
  const { user, isAuthenticated } = useAuth();
  const { notify } = useNotification();

  const [isOpen, setIsOpen] = useState(false);
  const [approval, setApproval] = useState<ApprovalPayload | null>(null);
  const [recipients, setRecipients] = useState<RecipientItem[]>([]);
  const [selectedEmails, setSelectedEmails] = useState<Set<string>>(new Set());
  const [customEmail, setCustomEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [dismissing, setDismissing] = useState(false);

  const roleClean = String(user?.role || '').trim().toLowerCase();
  const isAuthorizedApprover =
    isAuthenticated &&
    ['admin', 'administrator', 'super admin', 'super_admin', 'superadmin', 'principal', 'management'].includes(
      roleClean
    );

  const hydratePayload = useCallback((payload: ApprovalPayload) => {
    setApproval(payload);
    const list = payload.recipients_preview || [];
    setRecipients(list);
    setSelectedEmails(new Set(list.map((r) => r.email.toLowerCase())));
    setIsOpen(true);
  }, []);

  const checkPendingApproval = useCallback(async (forcePrepare = false) => {
    if (!isAuthorizedApprover) return;
    try {
      const res = await api.get<{ has_pending?: boolean; approval?: ApprovalPayload }>(
        `/system/schedule/pending-approval${forcePrepare ? '?force_prepare=true' : ''}`,
        { headers: { 'Cache-Control': 'no-cache' } }
      );
      if (res.data?.has_pending && res.data.approval) {
        hydratePayload(res.data.approval);
      } else if (forcePrepare && res.data?.approval) {
        hydratePayload(res.data.approval);
      }
    } catch (err: unknown) {
      if (forcePrepare) {
        const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
        notify.error(detail || 'Could not load 09:50 confirmation popup. Check backend server.', '', {
          category: 'ADMIN',
        });
      }
    }
  }, [isAuthorizedApprover, hydratePayload, notify]);

  useEffect(() => {
    if (!isAuthorizedApprover) {
      setIsOpen(false);
      return;
    }

    const searchParams = new URLSearchParams(window.location.search || '');
    const hashQuery = (window.location.hash || '').split('?')[1] || '';
    const hashParams = new URLSearchParams(hashQuery);
    const shouldForceOpenFromLink =
      searchParams.get('openApproval') === '1' || hashParams.get('openApproval') === '1';

    let bgCheckTimer: number | null = null;
    if (shouldForceOpenFromLink) {
      if (searchParams.has('openApproval')) {
        searchParams.delete('openApproval');
        const nextSearch = searchParams.toString();
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash || ''}`;
        window.history.replaceState(null, '', nextUrl);
      }
      void checkPendingApproval(true);
    } else {
      bgCheckTimer = window.setTimeout(() => {
        void checkPendingApproval(false);
      }, 1100);
    }

    const handleWsReady = (e: Event) => {
      const payload = (e as CustomEvent<ApprovalPayload>)?.detail;
      if (payload && payload.contest_name) {
        hydratePayload(payload);
      } else {
        void checkPendingApproval(false);
      }
    };

    const handleWsResolved = () => {
      setIsOpen(false);
    };

    const handleManualOpen = () => {
      void checkPendingApproval(true);
    };

    window.addEventListener('sunday_report_approval_ready', handleWsReady);
    window.addEventListener('sunday_report_approval_resolved', handleWsResolved);
    window.addEventListener('open_sunday_report_approval_modal', handleManualOpen);

    const timer = window.setInterval(() => {
      const now = new Date();
      if (now.getDay() === 0 && now.getHours() >= 9 && now.getHours() <= 13) {
        void checkPendingApproval(false);
      }
    }, 60_000);

    return () => {
      if (bgCheckTimer !== null) window.clearTimeout(bgCheckTimer);
      window.removeEventListener('sunday_report_approval_ready', handleWsReady);
      window.removeEventListener('sunday_report_approval_resolved', handleWsResolved);
      window.removeEventListener('open_sunday_report_approval_modal', handleManualOpen);
      window.clearInterval(timer);
    };
  }, [isAuthorizedApprover, checkPendingApproval, hydratePayload]);

  const handleDismiss = async () => {
    setDismissing(true);
    try {
      await api.post('/system/schedule/dismiss-approval');
      setIsOpen(false);
      notify.info('Weekly report popup closed — no emails were sent.', '', { category: 'ADMIN' });
    } catch {
      setIsOpen(false);
    } finally {
      setDismissing(false);
    }
  };

  useEscapeKey(() => {
    if (!sending) {
      void handleDismiss();
    }
  }, isOpen && !sending);

  const toggleEmail = (email: string) => {
    const key = email.toLowerCase();
    setSelectedEmails((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedEmails(new Set(recipients.map((r) => r.email.toLowerCase())));
  };

  const handleSelectOfficialAndHods = () => {
    setSelectedEmails(
      new Set(
        recipients
          .filter((r) => {
            const rl = r.role.toLowerCase();
            return (
              r.source === 'report_recipient' ||
              rl.includes('hod') ||
              rl.includes('admin') ||
              rl.includes('principal') ||
              rl.includes('management')
            );
          })
          .map((r) => r.email.toLowerCase())
      )
    );
  };

  const handleClearAll = () => {
    setSelectedEmails(new Set());
  };

  const handleAddCustomEmail = () => {
    const clean = customEmail.trim();
    if (!clean || !clean.includes('@') || !clean.includes('.')) {
      notify.error('Enter a valid email address.', '', { category: 'ADMIN' });
      return;
    }
    const low = clean.toLowerCase();
    if (!recipients.some((r) => r.email.toLowerCase() === low)) {
      setRecipients((prev) => [
        { email: clean, name: clean.split('@')[0], role: 'Added Recipient', department: 'ALL', source: 'custom' },
        ...prev,
      ]);
    }
    setSelectedEmails((prev) => new Set([...prev, low]));
    setCustomEmail('');
  };

  const selectedList = useMemo(
    () => recipients.filter((r) => selectedEmails.has(r.email.toLowerCase())).map((r) => r.email),
    [recipients, selectedEmails]
  );

  const handleConfirmAndSend = async () => {
    if (selectedList.length === 0) {
      notify.error('Select at least one person to send the email.', '', { category: 'ADMIN' });
      return;
    }
    setSending(true);
    try {
      const res = await api.post<{
        success?: boolean;
        message?: string;
        department_files?: string[];
        recipients_count?: number;
      }>(
        '/system/schedule/confirm-send',
        {
          include_all_staff: true,
          selected_emails: selectedList,
          is_safe_test: false,
        },
        {
          timeout: 180000,
          _retryCount: 3,
        } as Record<string, unknown>
      );

      if (res.data?.success) {
        setIsOpen(false);
        notify.success(
          `Sent department Excels to ${res.data.recipients_count || selectedList.length} selected recipient(s).`,
          `${(res.data.department_files || []).length} department workbook(s) delivered.`,
          { category: 'ADMIN' }
        );
      } else {
        notify.error(res.data?.message || 'Failed to dispatch department Excel reports.', '', {
          category: 'ADMIN',
        });
      }
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error(detail || 'Failed to send weekly contest reports.', '', { category: 'ADMIN' });
    } finally {
      setSending(false);
    }
  };

  if (!isOpen || !approval) return null;

  const departments = approval.departments || [];

  return (
    <GlobalModalBackdrop
      isOpen={isOpen}
      onClose={() => {
        if (!sending) void handleDismiss();
      }}
      className="flex items-end sm:items-center justify-center p-0 sm:p-4"
      ariaLabelledBy="sunday-approval-modal-title"
    >
      <div className="w-full sm:max-w-xl max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-slide-up">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-brand-600 to-indigo-600 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/15 text-[10px] font-black uppercase tracking-wider mb-1">
                <Clock className="w-3 h-3" />
                <span>{approval.scheduled_time || '09:50 AM IST'}</span>
              </div>
              <h2 id="sunday-approval-modal-title" className="text-base sm:text-lg font-black leading-snug">
                Send {approval.contest_name || 'Weekly Contest'} Excels
              </h2>
              <p className="text-xs text-white/85 mt-0.5">
                {approval.session_date} · {(approval.total_students || 0).toLocaleString()} Real Students
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={sending}
            onClick={() => void handleDismiss()}
            className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center text-white shrink-0 cursor-pointer disabled:opacity-50"
            aria-label="Close popup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 min-h-0">
          {/* Compact Department Excel Pills */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Ready Department Excels ({departments.length})
            </div>
            <div className="flex flex-wrap gap-2">
              {departments.map((d) => (
                <div
                  key={d.dept}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs flex items-center gap-2"
                >
                  <span className="font-black text-brand-700 dark:text-brand-300">{d.dept}</span>
                  <span className="text-slate-500 dark:text-slate-400 font-semibold">
                    {d.students} ({d.official_attended} Att)
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Simple Recipient Picker */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-black text-slate-900 dark:text-white">
                Who should receive this mail? ({selectedList.length}/{recipients.length})
              </span>
              <div className="flex items-center gap-1.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="!min-h-0 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={handleSelectOfficialAndHods}
                  className="!min-h-0 px-2.5 py-1 rounded-lg bg-brand-50 dark:bg-brand-950/50 hover:bg-brand-100 text-brand-700 dark:text-brand-300 cursor-pointer"
                >
                  HODs &amp; Official
                </button>
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="!min-h-0 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-400 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>

            {/* Quick add email */}
            <div className="flex items-center gap-2">
              <input
                type="email"
                value={customEmail}
                onChange={(e) => setCustomEmail(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomEmail();
                  }
                }}
                placeholder="Add another email (optional)..."
                className="flex-1 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
              />
              <button
                type="button"
                onClick={handleAddCustomEmail}
                className="!min-h-0 h-9 px-3 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>

            {/* Recipient Rows */}
            <div className="max-h-[260px] overflow-y-auto space-y-1.5 pr-0.5">
              {recipients.map((rec) => {
                const isChecked = selectedEmails.has(rec.email.toLowerCase());
                const excelLabel =
                  !rec.department || rec.department.toUpperCase() === 'ALL'
                    ? `All ${departments.length} Dept Excels`
                    : `${rec.department} Excel`;

                return (
                  <button
                    key={rec.email}
                    type="button"
                    onClick={() => toggleEmail(rec.email)}
                    className={`w-full text-left p-2.5 rounded-xl border transition-colors flex items-center justify-between gap-2.5 cursor-pointer ${
                      isChecked
                        ? 'bg-brand-50/50 dark:bg-brand-950/25 border-brand-300 dark:border-brand-700/70'
                        : 'bg-white dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 opacity-70'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                          isChecked
                            ? 'bg-brand-600 border-brand-600 text-white'
                            : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                        }`}
                      >
                        {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                            {rec.name}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[9.5px] font-bold text-slate-600 dark:text-slate-300">
                            {rec.role}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {rec.email}
                        </div>
                      </div>
                    </div>

                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 text-[10px] font-bold shrink-0">
                      {excelLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2.5 shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom,0.875rem))]">
          <button
            type="button"
            disabled={sending || dismissing}
            onClick={() => void handleDismiss()}
            className="h-10 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            {dismissing ? 'Closing...' : 'Cancel'}
          </button>

          <button
            type="button"
            disabled={sending || selectedList.length === 0 || departments.length === 0}
            onClick={() => void handleConfirmAndSend()}
            className="h-10 px-5 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white text-xs sm:text-sm font-black inline-flex items-center gap-2 shadow-lg shadow-brand-500/25 transition-all cursor-pointer disabled:opacity-50 ml-auto"
          >
            {sending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            <span>{sending ? 'Sending...' : `Send Mail (${selectedList.length})`}</span>
            {!sending && <Send className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </GlobalModalBackdrop>
  );
};
