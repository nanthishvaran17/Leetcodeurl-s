import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Code2,
  Search,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Users,
  Layers,
  AlertTriangle,
  MessageSquarePlus,
  CheckCircle2,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  X,
  Eye,
  Lock,
  GitCompare,
} from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useScrollLock } from '../hooks/useScrollLock';
import { copyToClipboard } from '../utils/clipboard';
import { triggerDownload } from '../utils/mobileDownload';

interface SimilarityStudentItem {
  student_id: number;
  reg_no: string;
  name: string;
  dept: string;
  dept_name: string;
  year: string;
  leetcode_username: string;
  submission_id?: string | null;
  lang: string;
  runtime_display: string;
  memory_display: string;
  time_seconds?: number | null;
  similarity_pct: number;
  code: string;
  review_status: 'FLAGGED' | 'QUESTION_RAISED' | 'CONFIRMED_COPY' | 'DISMISSED' | string;
  question_note: string;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
}

interface SimilarityCluster {
  cluster_id: string;
  cluster_hash: string;
  q_idx: number;
  question_label: string;
  problem_slug: string;
  problem_title: string;
  lang: string;
  match_type: 'EXACT_COPY' | 'RENAMED_CLONE' | 'HIGH_SIMILARITY' | 'UNIQUE' | string;
  similarity_pct: number;
  total_matching_students: number;
  scoped_student_count: number;
  external_peer_count: number;
  external_peer_depts: Record<string, number>;
  canonical_code: string;
  students: SimilarityStudentItem[];
}

interface ContestSessionItem {
  id: number;
  session_code?: string;
  session_date: string;
  contest_name: string;
  status: string;
  code_count: number;
}

interface SimilarityAnalysisResponse {
  session: {
    id: number;
    session_code?: string;
    session_date: string;
    contest_name: string;
    status: string;
  } | null;
  sessions: ContestSessionItem[];
  scope: {
    role_key: string;
    scope_type: 'GLOBAL' | 'DEPARTMENT' | 'ALLOCATED_MENTEES' | 'SELF' | string;
    scope_label: string;
    authorized_dept_codes?: string[] | null;
  };
  filters_applied: {
    dept: string;
    year: string;
    q_idx: number | null;
    match_type: string;
    only_repeated: boolean;
  };
  stats: {
    total_submissions: number;
    scoped_submissions: number;
    repeated_clusters: number;
    exact_copy_clusters: number;
    structural_clone_clusters: number;
    near_match_clusters: number;
    matched_students_count: number;
    questions_raised_count: number;
  };
  questions: {
    q_idx: number;
    label: string;
    problem_slug: string;
    problem_title: string;
    submission_count: number;
  }[];
  clusters: SimilarityCluster[];
  available_departments: string[];
  available_years: string[];
}

interface ReviewModalTarget {
  sessionId: number;
  qIdx: number;
  questionLabel: string;
  problemTitle: string;
  clusterId: string;
  clusterHash: string;
  similarityPct: number;
  matchType: string;
  students: SimilarityStudentItem[];
}

interface CodeInspectTarget {
  cluster: SimilarityCluster;
  primaryStudent: SimilarityStudentItem;
  compareStudent: SimilarityStudentItem | null;
}

const MATCH_BADGE_META: Record<string, { label: string; cls: string }> = {
  EXACT_COPY: {
    label: 'Exact Copy',
    cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  },
  RENAMED_CLONE: {
    label: 'Renamed Clone',
    cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  },
  HIGH_SIMILARITY: {
    label: 'High Match',
    cls: 'bg-brand-50 text-brand-700 border-brand-200 dark:bg-brand-950/60 dark:text-brand-300 dark:border-brand-800',
  },
};

const REVIEW_BADGE_META: Record<string, { label: string; cls: string }> = {
  QUESTION_RAISED: {
    label: 'Question Raised',
    cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  },
  CONFIRMED_COPY: {
    label: 'Confirmed Copy',
    cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  },
  DISMISSED: {
    label: 'Dismissed',
    cls: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
  FLAGGED: {
    label: 'Flagged',
    cls: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
};

const QUESTION_PRESETS = [
  'Please explain the exact time complexity and variable choices used in this submission during mentor review.',
  'Identical code structure detected across multiple students. Verify independent problem solving in viva.',
  'Walk through your algorithm line by line in class to confirm original implementation.',
];

interface DropdownOption<T extends string | number> {
  value: T;
  label: string;
  badge?: string;
  badgeTone?: 'success' | 'muted' | 'brand';
  description?: string;
}

interface CustomFilterDropdownProps<T extends string | number> {
  label: string;
  value: T;
  options: DropdownOption<T>[];
  onChange: (val: T) => void;
  disabled?: boolean;
  align?: 'left' | 'right';
}

function CustomFilterDropdown<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  align = 'left',
}: CustomFilterDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) || options[0],
    [options, value]
  );

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const badgeCls = (tone?: 'success' | 'muted' | 'brand') => {
    if (tone === 'success') {
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70';
    }
    if (tone === 'brand') {
      return 'bg-brand-50 text-brand-700 border-brand-200 dark:bg-brand-950/60 dark:text-brand-300 dark:border-brand-800/70';
    }
    return 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700';
  };

  return (
    <div ref={containerRef} className="relative">
      <label className="block text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
        {label}
      </label>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        className={`w-full h-10 px-3 rounded-xl text-xs font-medium bg-slate-50 dark:bg-[#0e1422] border text-slate-900 dark:text-white flex items-center justify-between gap-2 transition-colors ${
          open
            ? 'border-brand-500 ring-2 ring-brand-500/20'
            : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
        } ${disabled ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'}`}
      >
        <span className="truncate text-left flex-1">
          {selected ? selected.label : 'Select...'}
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          {selected?.badge && (
            <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold border ${badgeCls(selected.badgeTone)}`}>
              {selected.badge}
            </span>
          )}
          <ChevronDown size={14} className={`text-slate-400 transition-transform duration-150 ${open ? 'rotate-180 text-brand-600' : ''}`} />
        </span>
      </button>

      {open && (
        <div
          role="listbox"
          className={`absolute z-40 mt-1.5 min-w-full w-full sm:w-max sm:min-w-full max-w-[92vw] sm:max-w-sm rounded-xl bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-slate-700 shadow-xl py-1.5 max-h-72 overflow-y-auto stylish-scrollbar ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {options.map((opt) => {
            const isActive = opt.value === value;
            return (
              <button
                key={String(opt.value)}
                type="button"
                role="option"
                aria-selected={isActive}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full px-3 py-2 text-left text-xs flex items-start justify-between gap-2.5 transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-brand-50/90 dark:bg-brand-950/50 text-brand-700 dark:text-brand-300 font-semibold'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate">{opt.label}</div>
                  {opt.description && (
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400 font-normal mt-0.5 leading-snug">
                      {opt.description}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                  {opt.badge && (
                    <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold border ${badgeCls(opt.badgeTone)}`}>
                      {opt.badge}
                    </span>
                  )}
                  {isActive && <Check size={13} className="text-brand-600 dark:text-brand-400" />}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const CodeSnapshotBlock: React.FC<{
  clusterId: string;
  questionLabel: string;
  lang: string;
  code: string;
  isCopied: boolean;
  onCopy: () => void;
}> = ({ questionLabel, lang, code, isCopied, onCopy }) => {
  const [showFull, setShowFull] = useState(false);
  const lines = useMemo(() => String(code || '').replace(/\r\n/g, '\n').split('\n'), [code]);
  const isLong = lines.length > 35;
  const visibleLines = !isLong || showFull ? lines : lines.slice(0, 35);

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[#0b101b] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[#111827] border-b border-slate-800">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono font-semibold text-slate-200">
            Matched Source Snapshot • {questionLabel} ({lang})
          </span>
          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-800 text-slate-300 border border-slate-700">
            {lines.length} lines
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {isLong && (
            <button
              type="button"
              onClick={() => setShowFull((prev) => !prev)}
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer transition-colors"
            >
              {showFull ? 'Collapse Lines' : `Show Full Code (${lines.length} lines)`}
            </button>
          )}
          <button
            type="button"
            onClick={onCopy}
            className="px-2.5 py-1 rounded-md text-[11px] font-semibold text-slate-200 hover:bg-slate-800 border border-slate-700/80 flex items-center gap-1 cursor-pointer transition-colors"
          >
            {isCopied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
            <span>{isCopied ? 'Copied' : 'Copy Code'}</span>
          </button>
        </div>
      </div>

      <div className="overflow-x-auto stylish-scrollbar">
        <div className="min-w-max py-3 px-2 font-mono text-[11.5px] leading-5">
          {visibleLines.map((line, idx) => (
            <div key={idx} className="flex hover:bg-slate-800/35 px-2 rounded-xs">
              <span className="w-9 pr-3 text-right select-none text-slate-500 text-[10.5px] shrink-0">
                {idx + 1}
              </span>
              <span className="text-slate-100 whitespace-pre">{line || ' '}</span>
            </div>
          ))}
        </div>
      </div>

      {isLong && !showFull && (
        <div className="px-3.5 py-2 bg-[#111827] border-t border-slate-800 flex items-center justify-between text-[11px]">
          <span className="text-slate-400 font-mono">
            Showing lines 1–35 of {lines.length}
          </span>
          <button
            type="button"
            onClick={() => setShowFull(true)}
            className="font-semibold text-brand-400 hover:text-brand-300 cursor-pointer"
          >
            Expand remaining {lines.length - 35} lines →
          </button>
        </div>
      )}
    </div>
  );
};

export const CodeSimilarityPage: React.FC = () => {
  const { user } = useAuth();
  const { notify } = useNotification();

  const [loading, setLoading] = useState(true);
  const [syncingCodes, setSyncingCodes] = useState(false);
  const [exportingFmt, setExportingFmt] = useState<'pdf' | 'excel' | null>(null);
  const [data, setData] = useState<SimilarityAnalysisResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const skipAutoFetchSessionRef = React.useRef<number | null>(null);

  const [sessionId, setSessionId] = useState<number | undefined>(undefined);
  const [dept, setDept] = useState<string>('ALL');
  const [year, setYear] = useState<string>('ALL');
  const [qIdx, setQIdx] = useState<number | null>(null);
  const [matchType, setMatchType] = useState<string>('ALL');
  const [minSimilarity, setMinSimilarity] = useState<number>(80);
  const [onlyRepeated, setOnlyRepeated] = useState<boolean>(true);
  const [reviewFilter, setReviewFilter] = useState<'ALL' | 'QUESTIONED'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedClusters, setExpandedClusters] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const resultsSectionRef = useRef<HTMLDivElement | null>(null);

  const [inspectTarget, setInspectTarget] = useState<CodeInspectTarget | null>(null);
  const [reviewTarget, setReviewTarget] = useState<ReviewModalTarget | null>(null);
  const [reviewStatus, setReviewStatus] = useState<string>('QUESTION_RAISED');
  const [reviewNote, setReviewNote] = useState<string>('');
  const [notifyStudent, setNotifyStudent] = useState<boolean>(true);
  const [savingReview, setSavingReview] = useState<boolean>(false);

  useEscapeKey(() => {
    if (reviewTarget && !savingReview) {
      setReviewTarget(null);
      return;
    }
    if (inspectTarget) {
      setInspectTarget(null);
    }
  }, Boolean(reviewTarget || inspectTarget));

  useScrollLock(Boolean(reviewTarget || inspectTarget));

  const fetchAnalysis = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string | number | boolean> = {
        dept,
        year,
        match_type: matchType,
        min_similarity: minSimilarity,
        only_repeated: onlyRepeated,
      };
      if (sessionId) params.session_id = sessionId;
      if (qIdx) params.q_idx = qIdx;
      if (searchQuery.trim()) params.search = searchQuery.trim();

      const res = await api.get<SimilarityAnalysisResponse>('/code-similarity/analysis', { params });
      setData(res.data);
      if (!sessionId && res.data.session?.id) {
        skipAutoFetchSessionRef.current = res.data.session.id;
        setSessionId(res.data.session.id);
      }
      // Auto-expand the top cluster on load for immediate visibility
      if (res.data.clusters && res.data.clusters.length > 0) {
        setExpandedClusters((prev) => {
          if (Object.keys(prev).length > 0) return prev;
          return { [res.data.clusters[0].cluster_id]: true };
        });
      }
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } }; message?: string })?.response?.data?.detail
        || (err as { message?: string })?.message
        || 'Failed to load code similarity analysis.';
      setError(detail);
    } finally {
      setLoading(false);
    }
  }, [sessionId, dept, year, qIdx, matchType, minSimilarity, onlyRepeated, searchQuery]);

  useEffect(() => {
    if (sessionId && skipAutoFetchSessionRef.current === sessionId) {
      skipAutoFetchSessionRef.current = null;
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchAnalysis();
    }, searchQuery ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [fetchAnalysis, searchQuery, sessionId]);

  const handleSyncCodes = async () => {
    const targetSess = sessionId || data?.session?.id;
    if (!targetSess) return;
    setSyncingCodes(true);
    try {
      const res = await api.post('/code-similarity/sync-codes', {
        session_id: targetSess,
        dept: dept !== 'ALL' ? dept : undefined,
        year: year !== 'ALL' ? year : undefined,
      });
      notify.success(
        'Contest Codes Synced',
        `${res.data.synced_count ?? 0} newly fetched, ${res.data.skipped_count ?? 0} cached.`,
        { category: 'CONTEST' }
      );
      await fetchAnalysis();
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error('Sync Failed', detail || 'Could not fetch verbatim codes right now.', { category: 'CONTEST' });
    } finally {
      setSyncingCodes(false);
    }
  };

  const handleExport = async (fmt: 'pdf' | 'excel') => {
    const targetSess = sessionId || data?.session?.id;
    if (!targetSess) return;
    setExportingFmt(fmt);
    try {
      const params: Record<string, string | number | boolean> = {
        session_id: targetSess,
        dept,
        year,
        match_type: matchType,
        min_similarity: minSimilarity,
        only_repeated: onlyRepeated,
        _t: Date.now(),
      };
      if (qIdx) params.q_idx = qIdx;
      if (searchQuery.trim()) params.search = searchQuery.trim();

      const res = await api.get(`/code-similarity/export/${fmt}`, {
        params,
        responseType: 'blob',
        headers: { 'Cache-Control': 'no-cache' },
      });
      const mimeType = fmt === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const blob = res.data instanceof Blob ? res.data : new Blob([res.data], { type: mimeType });
      const disp = res.headers?.['content-disposition'] || '';
      const fnMatch = disp.match(/filename="?([^";]+)"?/i);
      const fname = fnMatch ? fnMatch[1] : `NEC_Code_Similarity_Report.${fmt === 'pdf' ? 'pdf' : 'xlsx'}`;
      await triggerDownload(blob, fname, mimeType);
      notify.success('Report Downloaded', `${fmt.toUpperCase()} report generated with active filters.`, { category: 'REPORTS' });
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error('Export Failed', detail || `Could not generate ${fmt.toUpperCase()} report.`, { category: 'REPORTS' });
    } finally {
      setExportingFmt(null);
    }
  };

  const openReviewModal = (cluster: SimilarityCluster, students: SimilarityStudentItem[]) => {
    if (!data?.session?.id || students.length === 0) return;
    const firstExistingNote = students.find((s) => s.question_note)?.question_note || '';
    const firstStatus = students.length === 1 && students[0].review_status !== 'FLAGGED'
      ? students[0].review_status
      : 'QUESTION_RAISED';
    setReviewStatus(firstStatus);
    setReviewNote(firstExistingNote);
    setNotifyStudent(true);
    setReviewTarget({
      sessionId: data.session.id,
      qIdx: cluster.q_idx,
      questionLabel: cluster.question_label,
      problemTitle: cluster.problem_title,
      clusterId: cluster.cluster_id,
      clusterHash: cluster.cluster_hash,
      similarityPct: cluster.similarity_pct,
      matchType: cluster.match_type,
      students,
    });
  };

  const handleSaveReview = async () => {
    if (!reviewTarget) return;
    setSavingReview(true);
    try {
      const res = await api.post('/code-similarity/review', {
        session_id: reviewTarget.sessionId,
        q_idx: reviewTarget.qIdx,
        student_ids: reviewTarget.students.map((s) => s.student_id),
        status: reviewStatus,
        question_note: reviewNote,
        cluster_hash: reviewTarget.clusterHash,
        similarity_pct: reviewTarget.similarityPct,
        match_type: reviewTarget.matchType,
        notify_student: notifyStudent,
      });
      notify.success(
        'Review Saved',
        `Updated ${res.data.updated_count} student record(s)${res.data.notified_count ? ` and notified ${res.data.notified_count}` : ''}.`,
        { category: 'CONTEST' }
      );
      setReviewTarget(null);
      await fetchAnalysis();
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error('Review Failed', detail || 'Could not save review.', { category: 'CONTEST' });
    } finally {
      setSavingReview(false);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    }
  };

  const toggleCluster = (clusterId: string) => {
    setExpandedClusters((prev) => ({ ...prev, [clusterId]: !prev[clusterId] }));
  };

  const canModifyReviews = data?.scope?.scope_type !== 'SELF';
  const isHodLockedSingleDept = data?.scope?.scope_type === 'DEPARTMENT' && (data.scope.authorized_dept_codes?.length || 0) === 1;

  const stats = data?.stats || {
    total_submissions: 0,
    scoped_submissions: 0,
    repeated_clusters: 0,
    exact_copy_clusters: 0,
    structural_clone_clusters: 0,
    near_match_clusters: 0,
    matched_students_count: 0,
    questions_raised_count: 0,
  };

  const clusters = data?.clusters || [];
  const visibleClusters = useMemo(() => {
    if (reviewFilter !== 'QUESTIONED') return clusters;
    return clusters.filter((c) =>
      c.students.some((s) => s.review_status === 'QUESTION_RAISED' || s.review_status === 'CONFIRMED_COPY')
    );
  }, [clusters, reviewFilter]);

  const sessionsList = data?.sessions || [];
  const questions = data?.questions || [];

  const sessionOptions = useMemo<DropdownOption<number>[]>(() => {
    const sorted = [...sessionsList].sort((a, b) => {
      const aHas = a.code_count > 0 ? 1 : 0;
      const bHas = b.code_count > 0 ? 1 : 0;
      if (bHas !== aHas) return bHas - aHas;
      return b.id - a.id;
    });
    return sorted.map((s) => ({
      value: s.id,
      label: `${s.contest_name} (${s.session_date})`,
      badge: s.code_count > 0 ? `${s.code_count} codes` : '0 codes',
      badgeTone: s.code_count > 0 ? 'success' : 'muted',
    }));
  }, [sessionsList]);

  const deptOptions = useMemo<DropdownOption<string>[]>(() => {
    const opts: DropdownOption<string>[] = [];
    if (!isHodLockedSingleDept) {
      opts.push({ value: 'ALL', label: 'All Authorized Departments' });
    }
    for (const d of data?.available_departments || []) {
      opts.push({ value: d, label: d, badgeTone: 'brand' });
    }
    return opts;
  }, [data?.available_departments, isHodLockedSingleDept]);

  const yearOptions = useMemo<DropdownOption<string>[]>(() => [
    { value: 'ALL', label: 'All Years' },
    ...(data?.available_years || ['II', 'III', 'IV']).map((y) => ({
      value: y,
      label: `${y} Year`,
    })),
  ], [data?.available_years]);

  const sensitivityOptions = useMemo<DropdownOption<number>[]>(() => [
    { value: 80, label: '80%+ All Copy Categories (80–100%)', badge: '80%+', badgeTone: 'brand', description: 'Includes both 90–100% Critical Copy and 80–90% High Copy bands' },
    { value: 85, label: '85%+ Similar & Clones', badge: '85%+', badgeTone: 'brand', description: 'Catches exact copies, variable renames, and close structural edits' },
    { value: 92, label: '92%+ Strict Match', badge: '92%+', badgeTone: 'brand', description: 'High-confidence near-identical logic & structure matches' },
    { value: 97, label: '97%+ Clones & Exact Only', badge: '97%+', badgeTone: 'success', description: 'Identical syntax or variable-renamed structural clones' },
    { value: 100, label: '100% Exact Syntax Only', badge: '100%', badgeTone: 'success', description: 'Strictly identical code after whitespace/comment stripping' },
  ], []);

  const scrollToResults = () => {
    window.setTimeout(() => {
      resultsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const allClustersExpanded = useMemo(
    () => visibleClusters.length > 0 && visibleClusters.every((c) => Boolean(expandedClusters[c.cluster_id])),
    [visibleClusters, expandedClusters]
  );

  const handleToggleAllClusters = () => {
    if (allClustersExpanded) {
      setExpandedClusters(visibleClusters[0] ? { [visibleClusters[0].cluster_id]: true } : {});
    } else {
      const next: Record<string, boolean> = {};
      visibleClusters.forEach((c) => {
        next[c.cluster_id] = true;
      });
      setExpandedClusters(next);
      scrollToResults();
    }
  };

  const scopeBadgeText = useMemo(() => {
    if (!data?.scope) return null;
    if (data.scope.scope_type === 'GLOBAL') return data.scope.scope_label;
    return `${data.scope.scope_label} — Strict Scope Enforced`;
  }, [data?.scope]);

  return (
    <div className="max-w-[1440px] mx-auto space-y-4 sm:space-y-5 pb-28 sm:pb-14">
      {/* Page Header */}
      <div className="rounded-2xl bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-brand-600 text-white flex items-center justify-center shrink-0">
              <Code2 size={22} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
                  Contest Code Similarity Audit
                </h1>
                {scopeBadgeText && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                    <Lock size={11} className="text-brand-600 dark:text-brand-400" />
                    {scopeBadgeText}
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
                Detect identical &amp; structurally cloned weekly contest solutions across students, inspect verbatim code side-by-side, raise viva questions, and export NEC evidence dossiers.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canModifyReviews && (
              <button
                type="button"
                onClick={handleSyncCodes}
                disabled={syncingCodes || loading}
                className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={14} className={syncingCodes ? 'animate-spin' : ''} />
                <span>{syncingCodes ? 'Syncing Codes...' : 'Fetch Contest Codes'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              disabled={exportingFmt !== null || loading}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Download size={14} />
              <span>{exportingFmt === 'pdf' ? 'Generating PDF...' : 'Download PDF'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('excel')}
              disabled={exportingFmt !== null || loading}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white hover:bg-slate-50 text-slate-800 dark:bg-[#111827] dark:hover:bg-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <FileSpreadsheet size={14} className="text-emerald-600 dark:text-emerald-400" />
              <span>{exportingFmt === 'excel' ? 'Exporting...' : 'Download Excel'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Interactive KPI Filter Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setOnlyRepeated((prev) => !prev);
            setReviewFilter('ALL');
            scrollToResults();
          }}
          className={`text-left rounded-xl bg-white dark:bg-[#111827] border p-4 transition-all cursor-pointer ${
            !onlyRepeated
              ? 'border-brand-500 ring-2 ring-brand-500/20'
              : 'border-slate-200 dark:border-slate-800 hover:border-brand-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1.5">
            <span className="flex items-center gap-1.5"><Code2 size={13} className="text-brand-600 dark:text-brand-400" /> Verbatim Codes</span>
            <span className="text-[10px] font-semibold text-brand-600 dark:text-brand-400">
              {!onlyRepeated ? 'All Active' : 'View All'}
            </span>
          </div>
          <div className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-1">
            {stats.scoped_submissions}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {!onlyRepeated
              ? 'Showing repeated + unique codes'
              : stats.total_submissions !== stats.scoped_submissions
                ? `${stats.total_submissions} institutional total`
                : 'Click to include unique codes'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setOnlyRepeated(true);
            setMatchType('ALL');
            setReviewFilter('ALL');
            scrollToResults();
          }}
          className={`text-left rounded-xl bg-white dark:bg-[#111827] border p-4 transition-all cursor-pointer ${
            onlyRepeated && reviewFilter === 'ALL' && matchType === 'ALL'
              ? 'border-rose-400 dark:border-rose-700 ring-2 ring-rose-500/15'
              : 'border-slate-200 dark:border-slate-800 hover:border-rose-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1.5">
            <span className="flex items-center gap-1.5"><Layers size={13} className="text-rose-500" /> Repeated Clusters</span>
            <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">Focus</span>
          </div>
          <div className="text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400 mt-1">
            {stats.repeated_clusters}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {stats.exact_copy_clusters} exact • {stats.structural_clone_clusters} cloned
          </div>
        </button>

        <button
          type="button"
          onClick={handleToggleAllClusters}
          className={`text-left rounded-xl bg-white dark:bg-[#111827] border p-4 transition-all cursor-pointer ${
            allClustersExpanded
              ? 'border-brand-500 ring-2 ring-brand-500/20'
              : 'border-slate-200 dark:border-slate-800 hover:border-brand-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1.5">
            <span className="flex items-center gap-1.5"><Users size={13} className="text-brand-600 dark:text-brand-400" /> Matched Students</span>
            <span className="text-[10px] font-semibold text-brand-600 dark:text-brand-400">
              {allClustersExpanded ? 'Collapse' : 'Expand All'}
            </span>
          </div>
          <div className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-1">
            {stats.matched_students_count}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {allClustersExpanded ? 'All groups expanded below' : 'Click to inspect all students'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setReviewFilter((prev) => (prev === 'QUESTIONED' ? 'ALL' : 'QUESTIONED'));
            scrollToResults();
          }}
          className={`text-left rounded-xl bg-white dark:bg-[#111827] border p-4 transition-all cursor-pointer ${
            reviewFilter === 'QUESTIONED'
              ? 'border-amber-500 ring-2 ring-amber-500/20'
              : 'border-slate-200 dark:border-slate-800 hover:border-amber-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1.5">
            <span className="flex items-center gap-1.5"><MessageSquarePlus size={13} className="text-amber-600 dark:text-amber-400" /> Questions Raised</span>
            <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
              {reviewFilter === 'QUESTIONED' ? 'Filtered' : 'Filter'}
            </span>
          </div>
          <div className="text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400 mt-1">
            {stats.questions_raised_count}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {reviewFilter === 'QUESTIONED' ? 'Click again to show all' : 'Click to filter flagged'}
          </div>
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <CustomFilterDropdown
            label="Contest Session & Date"
            value={sessionId || data?.session?.id || 0}
            options={sessionOptions}
            onChange={(val) => {
              setSessionId(Number(val));
              setExpandedClusters({});
            }}
          />

          <CustomFilterDropdown
            label="Department"
            value={dept}
            options={deptOptions}
            disabled={isHodLockedSingleDept}
            onChange={(val) => setDept(String(val))}
          />

          <CustomFilterDropdown
            label="Academic Year"
            value={year}
            options={yearOptions}
            onChange={(val) => setYear(String(val))}
          />

          <CustomFilterDropdown
            label="Match Sensitivity"
            value={minSimilarity}
            options={sensitivityOptions}
            align="right"
            onChange={(val) => setMinSimilarity(Number(val))}
          />
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-1 border-t border-slate-100 dark:border-slate-800">
          {/* Question & Match Type Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setQIdx(null)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${qIdx === null
                ? 'bg-brand-600 text-white border-brand-600'
                : 'bg-slate-50 dark:bg-[#0e1422] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
            >
              All Questions
            </button>
            {questions.map((q) => (
              <button
                key={q.q_idx}
                type="button"
                onClick={() => setQIdx(qIdx === q.q_idx ? null : q.q_idx)}
                title={q.problem_title}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${qIdx === q.q_idx
                  ? 'bg-brand-600 text-white border-brand-600'
                  : 'bg-slate-50 dark:bg-[#0e1422] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
              >
                {q.label} ({q.submission_count})
              </button>
            ))}

            <span className="hidden sm:inline-block w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

            {[
              { id: 'ALL', label: 'All Types' },
              { id: 'EXACT_COPY', label: 'Exact Copy' },
              { id: 'RENAMED_CLONE', label: 'Renamed Clone' },
              { id: 'HIGH_SIMILARITY', label: 'High Match' },
            ].map((mt) => (
              <button
                key={mt.id}
                type="button"
                onClick={() => setMatchType(mt.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${matchType === mt.id
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                  : 'bg-slate-50 dark:bg-[#0e1422] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
              >
                {mt.label}
              </button>
            ))}
          </div>

          {/* Search Box */}
          <div className="relative w-full md:w-72 shrink-0">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, reg no, cluster, code..."
              className="w-full h-9 pl-9 pr-8 rounded-xl text-xs bg-slate-50 dark:bg-[#0e1422] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div ref={resultsSectionRef}>
      {loading ? (
        <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 p-12 flex flex-col items-center justify-center gap-3">
          <div className="w-8 h-8 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Comparing normalized syntax &amp; AST fingerprints across contest submissions...
          </p>
        </div>
      ) : error ? (
        <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-4 flex items-center gap-3 text-rose-800 dark:text-rose-200">
          <ShieldAlert size={20} className="shrink-0" />
          <span className="text-sm font-medium">{error}</span>
        </div>
      ) : visibleClusters.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
          <CheckCircle2 size={28} className="mx-auto text-emerald-500" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            {reviewFilter === 'QUESTIONED' ? 'No Questioned Submissions Found' : 'No Repeated Code Clusters Found'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {reviewFilter === 'QUESTIONED'
              ? 'No clusters currently have raised viva questions or confirmed copy flags under these filters.'
              : stats.scoped_submissions === 0
                ? 'No verbatim submissions are cached for this contest & filter yet. Click "Fetch Contest Codes" to sync live code from LeetCode, or switch to another session.'
                : 'No submissions exceeded your selected similarity threshold inside the active role/department/year filter.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleClusters.map((cluster) => {
            const isExpanded = Boolean(expandedClusters[cluster.cluster_id]);
            const matchMeta = MATCH_BADGE_META[cluster.match_type] || MATCH_BADGE_META.HIGH_SIMILARITY;
            const raisedCount = cluster.students.filter((s) => s.review_status === 'QUESTION_RAISED' || s.review_status === 'CONFIRMED_COPY').length;

            return (
              <div
                key={cluster.cluster_id}
                className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-hidden"
              >
                {/* Cluster Box Header */}
                <div
                  onClick={() => toggleCluster(cluster.cluster_id)}
                  className="p-4 cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">
                          {cluster.cluster_id}
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 border border-brand-200 dark:border-brand-800">
                          {cluster.question_label}
                        </span>
                        <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                          {cluster.problem_title}
                        </h3>
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                          {cluster.lang}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${matchMeta.cls}`}>
                          {matchMeta.label} ({cluster.similarity_pct}%)
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                        <span className="font-semibold text-rose-600 dark:text-rose-400">
                          Submitted by {cluster.total_matching_students} student{cluster.total_matching_students === 1 ? '' : 's'}
                        </span>
                        {cluster.external_peer_count > 0 && (
                          <span>
                            ({cluster.scoped_student_count} in your scope + {cluster.external_peer_count} external peer{cluster.external_peer_count === 1 ? '' : 's'})
                          </span>
                        )}
                        {raisedCount > 0 && (
                          <span className="text-amber-600 dark:text-amber-400 font-semibold">
                            • {raisedCount}/{cluster.scoped_student_count} questioned
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          setInspectTarget({
                            cluster,
                            primaryStudent: cluster.students[0],
                            compareStudent: cluster.students.length > 1 ? cluster.students[1] : null,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer"
                      >
                        <GitCompare size={13} />
                        <span>Inspect Code</span>
                      </button>
                      {canModifyReviews && (
                        <button
                          type="button"
                          onClick={() => openReviewModal(cluster, cluster.students)}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800 flex items-center gap-1.5 cursor-pointer"
                        >
                          <AlertTriangle size={13} />
                          <span>Question Cluster</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleCluster(cluster.cluster_id)}
                        aria-label={isExpanded ? 'Collapse cluster' : 'Expand cluster'}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                      >
                        {isExpanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Expanded Matched Students + Code */}
                {isExpanded && (
                  <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e1422] p-3.5 sm:p-4 space-y-3.5">
                    {/* Mobile Cards */}
                    <div className="sm:hidden space-y-2.5">
                      {cluster.students.map((st, idx) => {
                        const revMeta = REVIEW_BADGE_META[st.review_status] || REVIEW_BADGE_META.FLAGGED;
                        return (
                          <div key={st.student_id} className="p-3 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[11px] font-mono text-slate-400">#{idx + 1}</span>
                                  <span className="font-bold text-xs text-slate-900 dark:text-white">{st.name}</span>
                                </div>
                                <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 mt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(`m-reg-${st.student_id}`, st.reg_no)}
                                    className="hover:text-brand-600 flex items-center gap-1 cursor-pointer"
                                  >
                                    <span>{st.reg_no}</span>
                                    {copiedKey === `m-reg-${st.student_id}` ? <Check size={10} className="text-emerald-500" /> : <Copy size={10} />}
                                  </button>
                                  <span>{st.dept} / {st.year}</span>
                                </div>
                              </div>
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${revMeta.cls}`}>
                                {revMeta.label}
                              </span>
                            </div>

                            {st.question_note && (
                              <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 p-2 rounded-lg border border-amber-200 dark:border-amber-800/60">
                                Question: {st.question_note}
                              </p>
                            )}

                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                              <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                                Match: <strong>{st.similarity_pct}%</strong> • Sub {st.submission_id || '—'}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setInspectTarget({
                                      cluster,
                                      primaryStudent: st,
                                      compareStudent: cluster.students.find((other) => other.student_id !== st.student_id) || null,
                                    })
                                  }
                                  className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                                >
                                  Code
                                </button>
                                {canModifyReviews && (
                                  <button
                                    type="button"
                                    onClick={() => openReviewModal(cluster, [st])}
                                    className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-brand-600 text-white cursor-pointer"
                                  >
                                    Question
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Table */}
                    <div className="hidden sm:block rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
                      <div className="max-h-[440px] overflow-y-auto stylish-scrollbar">
                        <table className="w-full table-fixed text-left border-collapse text-xs">
                          <colgroup>
                            <col className="w-12" />
                            <col className="w-[26%]" />
                            <col className="w-[13%]" />
                            <col className="w-[14%]" />
                            <col className="w-[7%]" />
                            <col className="w-[9%]" />
                            <col className="w-[18%]" />
                            <col className="w-[168px]" />
                          </colgroup>
                          <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#161e2e]">
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              <th className="py-2 px-2.5 text-center">S.No</th>
                              <th className="py-2 px-3">Student</th>
                              <th className="py-2 px-3">Dept / Year</th>
                              <th className="py-2 px-3">Submission</th>
                              <th className="py-2 px-2 text-center">Q.No</th>
                              <th className="py-2 px-2 text-center">Match %</th>
                              <th className="py-2 px-3">Status / Question</th>
                              <th className="py-2 px-3 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                            {cluster.students.map((st, idx) => {
                              const revMeta = REVIEW_BADGE_META[st.review_status] || REVIEW_BADGE_META.FLAGGED;
                              return (
                                <tr key={st.student_id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors">
                                  <td className="py-2 px-2.5 text-center font-mono text-slate-500 tabular-nums">{idx + 1}</td>
                                  <td className="py-2 px-3 min-w-0">
                                    <div className="font-semibold text-slate-900 dark:text-white truncate" title={st.name}>
                                      {st.name}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleCopy(`d-reg-${st.student_id}`, st.reg_no)}
                                      className="text-[11px] font-mono text-slate-500 dark:text-slate-400 hover:text-brand-600 dark:hover:text-brand-400 inline-flex items-center gap-1 cursor-pointer mt-0.5"
                                      title="Copy register number"
                                    >
                                      <span>{st.reg_no}</span>
                                      {copiedKey === `d-reg-${st.student_id}` && <Check size={10} className="text-emerald-500" />}
                                    </button>
                                  </td>
                                  <td className="py-2 px-3 font-medium text-slate-700 dark:text-slate-300 truncate">
                                    {st.dept} / {st.year}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
                                    {st.submission_id ? `#${st.submission_id}` : '—'}
                                  </td>
                                  <td className="py-2 px-2 text-center font-mono font-bold text-brand-600 dark:text-brand-400">
                                    {cluster.question_label}
                                  </td>
                                  <td className="py-2 px-2 text-center font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                                    {st.similarity_pct}%
                                  </td>
                                  <td className="py-2 px-3 min-w-0">
                                    <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold border ${revMeta.cls}`}>
                                      {revMeta.label}
                                    </span>
                                    {st.question_note && (
                                      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 truncate" title={st.question_note}>
                                        {st.question_note}
                                      </p>
                                    )}
                                  </td>
                                  <td className="py-2 px-3 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center justify-end gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setInspectTarget({
                                            cluster,
                                            primaryStudent: st,
                                            compareStudent: cluster.students.find((other) => other.student_id !== st.student_id) || null,
                                          })
                                        }
                                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <Eye size={12} /> View Code
                                      </button>
                                      {canModifyReviews && (
                                        <button
                                          type="button"
                                          onClick={() => openReviewModal(cluster, [st])}
                                          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-brand-600 hover:bg-brand-700 text-white inline-flex items-center gap-1 cursor-pointer"
                                        >
                                          <MessageSquarePlus size={12} /> Question
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Representative Full-Height Unclipped Code View */}
                    <CodeSnapshotBlock
                      clusterId={cluster.cluster_id}
                      questionLabel={cluster.question_label}
                      lang={cluster.lang}
                      code={cluster.canonical_code}
                      isCopied={copiedKey === `code-${cluster.cluster_id}`}
                      onCopy={() => handleCopy(`code-${cluster.cluster_id}`, cluster.canonical_code)}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      </div>

      {/* Side-by-Side Code Comparison Modal */}
      {inspectTarget && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[999999] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5"
          onClick={(e) => e.target === e.currentTarget && setInspectTarget(null)}
        >
          <div className="w-full max-w-6xl max-h-[92dvh] rounded-2xl bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3.5 sm:px-5 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-brand-600 text-white">
                    {inspectTarget.cluster.cluster_id}
                  </span>
                  <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                    Side-by-Side Submission Comparison — {inspectTarget.cluster.question_label}: {inspectTarget.cluster.problem_title}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectTarget(null)}
                aria-label="Close code comparison"
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Pane 1: Primary Student */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col bg-[#0b101b]">
                <div className="px-3.5 py-2.5 bg-[#111827] border-b border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">
                      {inspectTarget.primaryStudent.name} ({inspectTarget.primaryStudent.reg_no})
                    </div>
                    <div className="text-[11px] font-mono text-slate-400">
                      {inspectTarget.primaryStudent.dept} / {inspectTarget.primaryStudent.year} • {inspectTarget.primaryStudent.lang} • Match {inspectTarget.primaryStudent.similarity_pct}%
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 shrink-0">
                    #{inspectTarget.primaryStudent.submission_id || '—'}
                  </span>
                </div>
                <pre className="p-3.5 text-xs leading-relaxed font-mono text-slate-200 overflow-auto max-h-[55dvh] stylish-scrollbar">
                  <code>{inspectTarget.primaryStudent.code}</code>
                </pre>
              </div>

              {/* Pane 2: Selectable Peer Student */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col bg-[#0b101b]">
                <div className="px-3.5 py-2 bg-[#111827] border-b border-slate-800 flex items-center justify-between gap-2">
                  {inspectTarget.cluster.students.length > 1 ? (
                    <select
                      value={inspectTarget.compareStudent?.student_id || ''}
                      onChange={(e) => {
                        const found = inspectTarget.cluster.students.find((s) => s.student_id === Number(e.target.value)) || null;
                        setInspectTarget((prev) => prev ? { ...prev, compareStudent: found } : null);
                      }}
                      className="w-full h-8 px-2.5 rounded-lg text-xs font-semibold bg-slate-800 border border-slate-700 text-white"
                    >
                      {inspectTarget.cluster.students
                        .filter((s) => s.student_id !== inspectTarget.primaryStudent.student_id)
                        .map((s) => (
                          <option key={s.student_id} value={s.student_id}>
                            Compare with: {s.name} ({s.reg_no}) — {s.dept} {s.year} ({s.similarity_pct}%)
                          </option>
                        ))}
                    </select>
                  ) : (
                    <span className="text-xs font-medium text-slate-300">
                      Matched with {inspectTarget.cluster.external_peer_count} peer(s) outside your mentor scope
                    </span>
                  )}
                </div>
                <pre className="p-3.5 text-xs leading-relaxed font-mono text-slate-200 overflow-auto max-h-[55dvh] stylish-scrollbar">
                  <code>{inspectTarget.compareStudent ? inspectTarget.compareStudent.code : inspectTarget.cluster.canonical_code}</code>
                </pre>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Faculty Question / Review Modal */}
      {reviewTarget && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[999999] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onClick={(e) => !savingReview && e.target === e.currentTarget && setReviewTarget(null)}
        >
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0e1422] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Raise Question / Code Review
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {reviewTarget.clusterId} • {reviewTarget.questionLabel}: {reviewTarget.problemTitle} ({reviewTarget.students.length} student{reviewTarget.students.length === 1 ? '' : 's'})
                </p>
              </div>
              <button
                type="button"
                disabled={savingReview}
                onClick={() => setReviewTarget(null)}
                aria-label="Close modal"
                className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Target Students Preview */}
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {reviewTarget.students.map((st) => (
                  <span
                    key={st.student_id}
                    className="px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                  >
                    {st.reg_no} • {st.name}
                  </span>
                ))}
              </div>

              {/* Disposition Status */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Review Status
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { id: 'QUESTION_RAISED', label: 'Question Raised' },
                    { id: 'CONFIRMED_COPY', label: 'Confirmed Copy' },
                    { id: 'DISMISSED', label: 'Dismissed' },
                    { id: 'FLAGGED', label: 'Flagged' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setReviewStatus(opt.id)}
                      className={`px-2.5 py-2 rounded-xl text-[11px] font-semibold border cursor-pointer transition-colors ${reviewStatus === opt.id
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'bg-slate-50 dark:bg-[#111827] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Viva / Question Prompt */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Question / Faculty Remarks (Shown on Report &amp; Student Notice)
                </label>
                <textarea
                  rows={3}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="Enter viva question or verification instruction for the student(s)..."
                  className="w-full p-3 rounded-xl text-xs bg-slate-50 dark:bg-[#111827] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {QUESTION_PRESETS.map((preset, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setReviewNote(preset)}
                      className="px-2 py-1 rounded-md text-[10.5px] font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer text-left"
                    >
                      Use Preset {i + 1}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyStudent}
                  onChange={(e) => setNotifyStudent(e.target.checked)}
                  className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                <span>Send in-app notification alert to student(s)</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={savingReview}
                  onClick={() => setReviewTarget(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingReview}
                  onClick={handleSaveReview}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white cursor-pointer disabled:opacity-50"
                >
                  {savingReview ? 'Saving...' : 'Save Review'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
