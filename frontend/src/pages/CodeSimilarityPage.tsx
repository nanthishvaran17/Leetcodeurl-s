import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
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
  SlidersHorizontal,
  RotateCcw,
  Calendar,
  Building2,
  GraduationCap,
  ShieldCheck,
} from 'lucide-react';
import api from '../services/api';
import { formatRomanYear } from '../utils/filterUtils';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useScrollLock } from '../hooks/useScrollLock';
import { copyToClipboard } from '../utils/clipboard';
import { triggerDownload } from '../utils/mobileDownload';
import { SwipeHandle } from '../components/SwipeHandle';
import { triggerHaptic } from '../utils/haptics';
import { CustomDropdown, DropdownOption as SiteDropdownOption } from '../components/CustomDropdown';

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
  contest_solved_count?: number;
  contest_languages?: {
    q_idx: number;
    q_label: string;
    lang: string;
  }[];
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
  solver_count?: number;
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
    lang?: string;
    review_filter?: string;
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
  available_languages?: {
    lang: string;
    submissions: number;
    students: number;
    repeated_clusters?: number;
  }[];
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
  UNIQUE: {
    label: 'Original / Unique',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  },
};

const REVIEW_BADGE_META: Record<string, { label: string; cls: string }> = {
  QUESTION_RAISED: {
    label: 'Question Raised',
    cls: 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-700/80',
  },
  CONFIRMED_COPY: {
    label: 'Confirmed Copy',
    cls: 'bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-700/80',
  },
  DISMISSED: {
    label: 'Cleared',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-700/80',
  },
  FLAGGED: {
    label: 'Needs Review',
    cls: 'bg-slate-100 text-slate-700 border-slate-300/90 dark:bg-white/[0.06] dark:text-slate-200 dark:border-white/12',
  },
};

const matchPctTextClass = (pct: number): string => {
  if (pct >= 100) return 'text-rose-600 dark:text-rose-400 font-black';
  if (pct >= 95) return 'text-amber-600 dark:text-amber-400 font-extrabold';
  return 'text-brand-600 dark:text-brand-400 font-bold';
};

const LANG_DOT_MAP: Record<string, string> = {
  java: 'bg-orange-500',
  'python 3': 'bg-sky-500',
  python3: 'bg-sky-500',
  python: 'bg-sky-500',
  'c++': 'bg-indigo-500',
  cpp: 'bg-indigo-500',
  c: 'bg-slate-500',
  javascript: 'bg-yellow-500',
  typescript: 'bg-blue-500',
};

const langDotClass = (lang?: string | null): string => {
  const key = (lang || '').trim().toLowerCase();
  return LANG_DOT_MAP[key] || 'bg-slate-400';
};

const langBadgeClass = (): string =>
  'bg-slate-100/90 text-slate-800 border-slate-200/90 dark:bg-[#1B1F27] dark:text-slate-200 dark:border-white/10';

const QUESTION_PRESETS = [
  'Please explain the exact time complexity and variable choices used in this submission during mentor review.',
  'Identical code structure detected across multiple students. Verify independent problem solving in viva.',
  'Walk through your algorithm line by line in class to confirm original implementation.',
];

interface FilterOptionMeta<T extends string | number> {
  value: T;
  label: string;
  badge?: string;
  badgeTone?: 'success' | 'muted' | 'brand';
  description?: string;
}

interface ComparePeerSelectorProps {
  peers: SimilarityStudentItem[];
  selectedPeer: SimilarityStudentItem | null;
  onSelect: (peer: SimilarityStudentItem) => void;
}

const ComparePeerSelector: React.FC<ComparePeerSelectorProps> = ({
  peers,
  selectedPeer,
  onSelect,
}) => {
  const [open, setOpen] = useState(false);
  const [peerQuery, setPeerQuery] = useState('');
  const [isCompactView, setIsCompactView] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );
  const [popoverCoords, setPopoverCoords] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const portalPopoverRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const check = () => setIsCompactView(window.innerWidth < 1024);
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  const updatePopoverPosition = useCallback(() => {
    if (!boxRef.current) return;
    const rect = boxRef.current.getBoundingClientRect();
    const spaceBelow = Math.max(180, window.innerHeight - rect.bottom - 20);
    setPopoverCoords({
      top: rect.bottom + 6,
      left: Math.max(12, Math.min(rect.left, window.innerWidth - rect.width - 12)),
      width: rect.width,
      maxHeight: Math.min(340, spaceBelow),
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    if (!isCompactView) {
      updatePopoverPosition();
    }
    const focusTimer = window.setTimeout(() => searchInputRef.current?.focus(), 60);
    const onDocClick = (e: MouseEvent) => {
      if (isCompactView) return;
      const target = e.target as Node;
      if (boxRef.current?.contains(target)) return;
      if (portalPopoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onReposition = () => {
      if (!isCompactView) updatePopoverPosition();
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, isCompactView, updatePopoverPosition]);

  const filteredPeers = useMemo(() => {
    const q = peerQuery.trim().toLowerCase();
    if (!q) return peers;
    return peers.filter((s) =>
      `${s.name} ${s.reg_no} ${s.dept} ${formatRomanYear(s.year, s.reg_no)} ${s.submission_id || ''} ${s.similarity_pct}`
        .toLowerCase()
        .includes(q)
    );
  }, [peers, peerQuery]);

  const peerListContent = (listMaxHeightClass: string) => (
    <>
      <div className="p-2.5 border-b border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#1B1F27] flex items-center gap-2 shrink-0">
        <Search size={13} className="text-slate-400 shrink-0 ml-1" />
        <input
          ref={searchInputRef}
          type="text"
          value={peerQuery}
          onChange={(e) => setPeerQuery(e.target.value)}
          placeholder="Search name, reg no, dept, or year..."
          className="flex-1 bg-transparent text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none py-1"
        />
        {peerQuery && (
          <button
            type="button"
            onClick={() => setPeerQuery('')}
            aria-label="Clear peer search"
            className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
          >
            <X size={12} />
          </button>
        )}
        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-white dark:bg-[#111318] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/10 shrink-0">
          {filteredPeers.length}
        </span>
      </div>

      <div className={`${listMaxHeightClass} overflow-y-auto stylish-scrollbar py-1.5 px-1.5 space-y-1 flex-1 min-h-0`}>
        {filteredPeers.length === 0 ? (
          <div className="px-3 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
            No matching peers found for &ldquo;{peerQuery}&rdquo;
          </div>
        ) : (
          filteredPeers.map((s) => {
            const isSelected = selectedPeer?.student_id === s.student_id;
            return (
              <button
                key={s.student_id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  triggerHaptic('selection');
                  onSelect(s);
                  setOpen(false);
                }}
                className={`w-full px-3 py-2.5 rounded-xl text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${isSelected
                  ? 'bg-brand-50 dark:bg-brand-600/20 text-brand-900 dark:text-white border border-brand-500/40'
                  : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] border border-transparent'
                  }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-semibold truncate">{s.name}</span>
                    <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                      ({s.reg_no})
                    </span>
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {s.dept} • {formatRomanYear(s.year, s.reg_no)}
                    {s.submission_id ? ` • #${s.submission_id}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 dark:bg-[#111318] text-brand-600 dark:text-brand-300 border border-slate-200 dark:border-white/10">
                    {s.similarity_pct}%
                  </span>
                  {isSelected && <Check size={13} className="text-brand-600 dark:text-brand-400" />}
                </div>
              </button>
            );
          })
        )}
      </div>
    </>
  );

  return (
    <div ref={boxRef} className="relative w-full">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          setOpen((prev) => {
            if (!prev) setPeerQuery('');
            return !prev;
          });
        }}
        className={`w-full px-3 py-1.5 rounded-lg text-left bg-slate-50 hover:bg-slate-100 dark:bg-[#1B1F27] dark:hover:bg-[#232834] border text-slate-900 dark:text-white flex items-center justify-between gap-2 transition-colors cursor-pointer ${open ? 'border-brand-500 ring-2 ring-brand-500/25' : 'border-slate-200 dark:border-white/10'
          }`}
      >
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
            {selectedPeer
              ? `Compare with: ${selectedPeer.name} (${selectedPeer.reg_no})`
              : 'Select peer to compare'}
          </div>
          {selectedPeer && (
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
              {selectedPeer.dept} / {formatRomanYear(selectedPeer.year, selectedPeer.reg_no)} • Match {selectedPeer.similarity_pct}%
              {selectedPeer.submission_id ? ` • #${selectedPeer.submission_id}` : ''}
            </div>
          )}
        </div>
        <ChevronDown
          size={15}
          className={`text-slate-500 dark:text-slate-400 shrink-0 transition-transform duration-150 ${open ? 'rotate-180 text-brand-600 dark:text-brand-400' : ''}`}
        />
      </button>

      {open && !isCompactView && popoverCoords && typeof document !== 'undefined' && createPortal(
        <div
          ref={portalPopoverRef}
          role="listbox"
          style={{
            position: 'fixed',
            top: `${popoverCoords.top}px`,
            left: `${popoverCoords.left}px`,
            width: `${popoverCoords.width}px`,
            maxHeight: `${popoverCoords.maxHeight}px`,
            zIndex: 100000000,
          }}
          className="rounded-xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/10 shadow-2xl overflow-hidden flex flex-col"
        >
          {peerListContent('max-h-72')}
        </div>,
        document.body
      )}

      {open && isCompactView && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[99999999] flex flex-col justify-end sm:items-center sm:justify-center sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/85 backdrop-blur-md"
            onClick={() => setOpen(false)}
          />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 350 }}
            className="relative z-10 w-full sm:max-w-lg max-h-[82dvh] flex flex-col bg-white dark:bg-[#16191F] rounded-t-[28px] sm:rounded-2xl border-t sm:border border-slate-200 dark:border-white/[0.08] shadow-2xl overflow-hidden pb-4"
          >
            <SwipeHandle onClose={() => setOpen(false)} className="pt-2 pb-1 shrink-0 sm:hidden" pillClassName="bg-slate-300 dark:bg-slate-700" />
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-white/[0.08] shrink-0">
              <span className="text-sm font-black text-slate-900 dark:text-white">Select Peer Submission</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {peerListContent('max-h-[58dvh]')}
          </motion.div>
        </div>,
        document.body
      )}
    </div>
  );
};

const NumberedCodeLines: React.FC<{
  code: string;
  maxLines?: number;
  className?: string;
}> = ({ code, maxLines, className = '' }) => {
  const lines = useMemo(() => String(code || '').replace(/\r\n/g, '\n').split('\n'), [code]);
  const visibleLines = maxLines && lines.length > maxLines ? lines.slice(0, maxLines) : lines;

  return (
    <div className={`w-full min-w-0 font-mono text-[11px] sm:text-xs leading-[1.55] ${className}`}>
      {visibleLines.map((line, idx) => (
        <div key={idx} className="flex items-start hover:bg-slate-200/50 dark:hover:bg-white/[0.04] px-2 sm:px-2.5 rounded-xs min-w-0">
          <span className="w-6 sm:w-8 pr-2 sm:pr-3 text-right select-none text-slate-400 dark:text-slate-500 text-[10px] sm:text-[10.5px] shrink-0 pt-[1px]">
            {idx + 1}
          </span>
          <span className="min-w-0 flex-1 text-slate-900 dark:text-slate-100 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
            {line || ' '}
          </span>
        </div>
      ))}
    </div>
  );
};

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

  return (
    <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0D1015] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-white dark:bg-[#16191F] border-b border-slate-200 dark:border-white/[0.08]">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono font-semibold text-slate-800 dark:text-slate-200">
            Matched Source Snapshot • {questionLabel} ({lang})
          </span>
          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-[#1B1F27] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/10">
            {lines.length} lines
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {isLong && (
            <button
              type="button"
              onClick={() => setShowFull((prev) => !prev)}
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-[#1B1F27] dark:hover:bg-[#242934] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-white/10 cursor-pointer transition-colors"
            >
              {showFull ? 'Collapse Lines' : `Show Full Code (${lines.length} lines)`}
            </button>
          )}
          <button
            type="button"
            onClick={onCopy}
            className="px-2.5 py-1 rounded-md text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B1F27] border border-slate-200 dark:border-white/10 flex items-center gap-1 cursor-pointer transition-colors"
          >
            {isCopied ? <Check size={12} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={12} />}
            <span>{isCopied ? 'Copied' : 'Copy Code'}</span>
          </button>
        </div>
      </div>

      <div className="overflow-y-auto overflow-x-hidden py-3 stylish-scrollbar">
        <NumberedCodeLines code={code} maxLines={isLong && !showFull ? 35 : undefined} />
      </div>

      {isLong && !showFull && (
        <div className="px-3.5 py-2 bg-white dark:bg-[#16191F] border-t border-slate-200 dark:border-white/[0.08] flex items-center justify-between text-[11px]">
          <span className="text-slate-500 dark:text-slate-400 font-mono">
            Showing lines 1–35 of {lines.length}
          </span>
          <button
            type="button"
            onClick={() => setShowFull(true)}
            className="font-semibold text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 cursor-pointer"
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
  const [autoSyncNote, setAutoSyncNote] = useState<string | null>(null);
  const skipAutoFetchSessionRef = React.useRef<number | null>(null);
  const autoSyncedSessionsRef = React.useRef<Set<number>>(new Set());
  const fetchSeqRef = React.useRef<number>(0);

  const [sessionId, setSessionId] = useState<number | undefined>(undefined);
  const [dept, setDept] = useState<string>('ALL');
  const [year, setYear] = useState<string>('ALL');
  const [qIdx, setQIdx] = useState<number | null>(null);
  const [matchType, setMatchType] = useState<string>('ALL');
  const [langFilter, setLangFilter] = useState<string>('ALL');
  const [minSimilarity, setMinSimilarity] = useState<number>(80);
  const [onlyRepeated, setOnlyRepeated] = useState<boolean>(true);
  const [autoUniqueMode, setAutoUniqueMode] = useState<boolean>(false);
  const [reviewFilter, setReviewFilter] = useState<'ALL' | 'QUESTIONED'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedClusters, setExpandedClusters] = useState<Record<string, boolean>>({});
  const [showAllStudentsByCluster, setShowAllStudentsByCluster] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const resultsSectionRef = useRef<HTMLDivElement | null>(null);

  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [mobileComparePane, setMobileComparePane] = useState<'primary' | 'peer'>('primary');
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
      return;
    }
    if (isMobileFilterOpen) {
      setIsMobileFilterOpen(false);
    }
  }, Boolean(reviewTarget || inspectTarget || isMobileFilterOpen));

  useScrollLock(Boolean(reviewTarget || inspectTarget || isMobileFilterOpen));

  useEffect(() => {
    const anyOverlayOpen = Boolean(reviewTarget || inspectTarget || isMobileFilterOpen);
    document.body.classList.toggle('hide-mobile-bottom-nav', anyOverlayOpen);
    return () => {
      document.body.classList.remove('hide-mobile-bottom-nav');
    };
  }, [reviewTarget, inspectTarget, isMobileFilterOpen]);

  useEffect(() => {
    if (inspectTarget) {
      setMobileComparePane('primary');
    }
  }, [inspectTarget]);

  const fetchAnalysis = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string | number | boolean> = {
        dept,
        year,
        match_type: matchType,
        lang: langFilter,
        review_filter: reviewFilter,
        min_similarity: minSimilarity,
        only_repeated: onlyRepeated,
      };
      if (sessionId) params.session_id = sessionId;
      if (qIdx) params.q_idx = qIdx;
      if (searchQuery.trim()) params.search = searchQuery.trim();

      const res = await api.get<SimilarityAnalysisResponse>('/code-similarity/analysis', { params });
      if (seq !== fetchSeqRef.current) return;
      setData(res.data);

      // Sync single-department HOD selection cleanly so desktop dropdown displays active dept instead of placeholder
      const authDepts = res.data.scope?.authorized_dept_codes;
      if (res.data.scope?.scope_type === 'DEPARTMENT' && authDepts && authDepts.length === 1 && dept === 'ALL') {
        setDept(authDepts[0]);
      }

      // Keep selected language aligned with active session/dept/year & auto-show unique submissions when 0 repeated clusters exist
      const langsMeta = res.data.available_languages || [];
      if (langFilter !== 'ALL') {
        const matchedLang = langsMeta.find((item) => item.lang.toLowerCase() === langFilter.toLowerCase());
        if (!matchedLang) {
          setLangFilter('ALL');
          if (autoUniqueMode) {
            setOnlyRepeated(true);
            setAutoUniqueMode(false);
          }
        } else if ((matchedLang.repeated_clusters ?? 0) === 0 && matchedLang.submissions > 0 && onlyRepeated) {
          setAutoUniqueMode(true);
          setOnlyRepeated(false);
        }
      }

      if (!sessionId && res.data.session?.id) {
        skipAutoFetchSessionRef.current = res.data.session.id;
        setSessionId(res.data.session.id);
      }
      // Auto-expand the top visible cluster for immediate inspection
      if (res.data.clusters && res.data.clusters.length > 0) {
        setExpandedClusters((prev) => {
          if (res.data.clusters.some((c) => prev[c.cluster_id])) return prev;
          return { [res.data.clusters[0].cluster_id]: true };
        });
      }
    } catch (err: unknown) {
      if (seq !== fetchSeqRef.current) return;
      const detail = (err as { response?: { data?: { detail?: string } }; message?: string })?.response?.data?.detail
        || (err as { message?: string })?.message
        || 'Failed to load code similarity analysis.';
      setError(detail);
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [sessionId, dept, year, qIdx, matchType, langFilter, reviewFilter, minSimilarity, onlyRepeated, searchQuery, autoUniqueMode]);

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

  const handleSyncCodes = useCallback(async (targetOverrideId?: number, isAuto = false) => {
    const targetSess = targetOverrideId || sessionId || data?.session?.id;
    if (!targetSess) return;
    setSyncingCodes(true);
    if (isAuto) {
      setAutoSyncNote('Auto-fetching contest codes & detecting matches...');
    }
    try {
      const res = await api.post('/code-similarity/sync-codes', {
        session_id: targetSess,
        dept: dept !== 'ALL' ? dept : undefined,
        year: year !== 'ALL' ? year : undefined,
      });
      if (!isAuto || (res.data.synced_count ?? 0) > 0) {
        notify.success(
          isAuto ? 'Auto-Detected Contest Matches' : 'Contest Codes Synced',
          `${res.data.synced_count ?? 0} newly fetched, ${res.data.skipped_count ?? 0} cached.`,
          { category: 'CONTEST' }
        );
      }
      await fetchAnalysis();
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      if (!isAuto) {
        notify.error('Sync Failed', detail || 'Could not fetch verbatim codes right now.', { category: 'CONTEST' });
      }
    } finally {
      setSyncingCodes(false);
      setAutoSyncNote(null);
    }
  }, [sessionId, data?.session?.id, dept, year, notify, fetchAnalysis]);

  // Automatically fetch & detect matches whenever switching to a finalized/live week with solvers but 0 cached codes
  useEffect(() => {
    const activeSess = data?.session;
    if (!activeSess || loading || syncingCodes || data?.scope?.scope_type === 'SELF') return;
    const sessMeta = (data?.sessions || []).find((s) => s.id === activeSess.id);
    const hasNoCodes = (sessMeta?.code_count ?? 0) === 0 && (data?.stats?.total_submissions ?? 0) === 0;
    const hasSolvers = (sessMeta?.solver_count ?? 0) > 0;
    const isSyncableStatus = ['FINALIZED', 'LIVE', 'FINALIZING'].includes((activeSess.status || '').toUpperCase());

    if (hasNoCodes && hasSolvers && isSyncableStatus && !autoSyncedSessionsRef.current.has(activeSess.id)) {
      autoSyncedSessionsRef.current.add(activeSess.id);
      void handleSyncCodes(activeSess.id, true);
    }
  }, [data, loading, syncingCodes, handleSyncCodes]);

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
        lang: langFilter,
        review_filter: reviewFilter,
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
  const availableLanguages = data?.available_languages || [];
  const visibleClusters = useMemo(() => {
    return clusters.filter((c) => {
      if (
        reviewFilter === 'QUESTIONED' &&
        !c.students.some((s) => s.review_status === 'QUESTION_RAISED' || s.review_status === 'CONFIRMED_COPY')
      ) {
        return false;
      }
      if (langFilter !== 'ALL') {
        const target = langFilter.toLowerCase();
        const matchesLang =
          (c.lang || '').toLowerCase() === target ||
          c.students.some((s) => (s.lang || '').toLowerCase() === target);
        if (!matchesLang) return false;
      }
      return true;
    });
  }, [clusters, reviewFilter, langFilter]);

  const sessionsList = data?.sessions || [];
  const questions = data?.questions || [];

  const sessionOptions = useMemo<FilterOptionMeta<number>[]>(() => {
    // Preserve backend's chronological date-descending order, prioritizing sessions with codes or solvers
    const sorted = [...sessionsList].sort((a, b) => {
      const aHas = a.code_count > 0 || (a.solver_count ?? 0) > 0 ? 1 : 0;
      const bHas = b.code_count > 0 || (b.solver_count ?? 0) > 0 ? 1 : 0;
      if (bHas !== aHas) return bHas - aHas;
      return 0;
    });
    return sorted.map((s) => {
      const hasCodes = s.code_count > 0;
      const hasSolvers = (s.solver_count ?? 0) > 0;
      return {
        value: s.id,
        label: `${s.contest_name} (${s.session_date})`,
        badge: hasCodes
          ? `${s.code_count} codes`
          : hasSolvers
            ? `${s.solver_count} solvers`
            : '0 codes',
        badgeTone: hasCodes ? 'success' : hasSolvers ? 'brand' : 'muted',
      };
    });
  }, [sessionsList]);

  const deptOptions = useMemo<FilterOptionMeta<string>[]>(() => {
    const opts: FilterOptionMeta<string>[] = [];
    if (!isHodLockedSingleDept) {
      opts.push({ value: 'ALL', label: 'All Authorized Departments' });
    }
    for (const d of data?.available_departments || []) {
      opts.push({ value: d, label: d, badgeTone: 'brand' });
    }
    return opts;
  }, [data?.available_departments, isHodLockedSingleDept]);

  const yearOptions = useMemo<FilterOptionMeta<string>[]>(() => {
    const rawList = data?.available_years || ['II', 'III', 'IV'];
    const seen = new Set<string>();
    const opts: FilterOptionMeta<string>[] = [{ value: 'ALL', label: 'All Years' }];
    for (const raw of rawList) {
      const roman = formatRomanYear(raw);
      if (roman && roman !== '—' && !seen.has(roman)) {
        seen.add(roman);
        opts.push({ value: roman, label: `${roman} Year` });
      }
    }
    return opts;
  }, [data?.available_years]);

  const sensitivityOptions = useMemo<FilterOptionMeta<number>[]>(() => [
    { value: 80, label: '80%+ All Copy Categories (80–100%)', badge: '80%+', badgeTone: 'brand', description: 'Includes both 90–100% Critical Copy and 80–90% High Copy bands' },
    { value: 85, label: '85%+ Similar & Clones', badge: '85%+', badgeTone: 'brand', description: 'Catches exact copies, variable renames, and close structural edits' },
    { value: 92, label: '92%+ Strict Match', badge: '92%+', badgeTone: 'brand', description: 'High-confidence near-identical logic & structure matches' },
    { value: 97, label: '97%+ Clones & Exact Only', badge: '97%+', badgeTone: 'success', description: 'Identical syntax or variable-renamed structural clones' },
    { value: 100, label: '100% Exact Syntax Only', badge: '100%', badgeTone: 'success', description: 'Strictly identical code after whitespace/comment stripping' },
  ], []);

  const sessionDropdownOptions = useMemo<SiteDropdownOption[]>(
    () =>
      sessionOptions.map((o) => ({
        value: String(o.value),
        label: o.label,
        badge: o.badge,
        badgeColor:
          o.badgeTone === 'success'
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70'
            : o.badgeTone === 'brand'
              ? 'bg-brand-50 text-brand-700 border-brand-200 dark:bg-brand-950/60 dark:text-brand-300 dark:border-brand-800/70'
              : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-white/[0.06] dark:text-slate-400 dark:border-white/10',
      })),
    [sessionOptions]
  );

  const deptDropdownOptions = useMemo<SiteDropdownOption[]>(
    () =>
      deptOptions.map((o) => ({
        value: String(o.value),
        label: o.label,
      })),
    [deptOptions]
  );

  const yearDropdownOptions = useMemo<SiteDropdownOption[]>(
    () =>
      yearOptions.map((o) => ({
        value: String(o.value),
        label: o.label,
      })),
    [yearOptions]
  );

  const sensitivityDropdownOptions = useMemo<SiteDropdownOption[]>(
    () =>
      sensitivityOptions.map((o) => ({
        value: String(o.value),
        label: o.label,
        sublabel: o.description,
        badge: o.badge,
        badgeColor:
          o.badgeTone === 'success'
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70'
            : 'bg-brand-50 text-brand-700 border-brand-200 dark:bg-brand-950/60 dark:text-brand-300 dark:border-brand-800/70',
      })),
    [sensitivityOptions]
  );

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

  const activeFilterCount = useMemo(() => {
    let cnt = 0;
    if (dept !== 'ALL' && !isHodLockedSingleDept) cnt += 1;
    if (year !== 'ALL') cnt += 1;
    if (qIdx !== null) cnt += 1;
    if (matchType !== 'ALL') cnt += 1;
    if (langFilter !== 'ALL') cnt += 1;
    if (minSimilarity !== 80) cnt += 1;
    if (reviewFilter !== 'ALL') cnt += 1;
    if (!onlyRepeated) cnt += 1;
    if (searchQuery.trim()) cnt += 1;
    return cnt;
  }, [dept, isHodLockedSingleDept, year, qIdx, matchType, langFilter, minSimilarity, reviewFilter, onlyRepeated, searchQuery]);

  const handleResetFilters = () => {
    triggerHaptic('light');
    if (!isHodLockedSingleDept) setDept('ALL');
    setYear('ALL');
    setQIdx(null);
    setMatchType('ALL');
    setLangFilter('ALL');
    setMinSimilarity(80);
    setReviewFilter('ALL');
    setOnlyRepeated(true);
    setAutoUniqueMode(false);
    setSearchQuery('');
  };

  const handleSelectLanguage = (targetLang: string) => {
    triggerHaptic('selection');
    const nextLang = targetLang === langFilter ? 'ALL' : targetLang;
    if (nextLang === 'ALL') {
      setLangFilter('ALL');
      if (autoUniqueMode) {
        setOnlyRepeated(true);
        setAutoUniqueMode(false);
      }
      return;
    }
    const langMeta = availableLanguages.find((item) => item.lang.toLowerCase() === nextLang.toLowerCase());
    setLangFilter(nextLang);
    if (langMeta && (langMeta.repeated_clusters ?? 0) === 0 && langMeta.submissions > 0) {
      setOnlyRepeated(false);
      setAutoUniqueMode(true);
    } else if (autoUniqueMode) {
      setOnlyRepeated(true);
      setAutoUniqueMode(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5 pb-28 sm:pb-20">
      {/* Institutional Hero Header Banner — Matches Reports & Weekly Contest Pages */}
      <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl bg-gradient-to-br from-[#0f1626] via-[#131b2e] to-[#0b101d] dark:from-[#111622] dark:via-[#141925] dark:to-[#0D1015] text-white border border-white/[0.09] p-4 sm:p-5 md:p-6 shadow-xl shadow-slate-950/15">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(37,99,235,0.14),transparent_60%)]" />
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5 sm:gap-5">
          <div className="flex items-start gap-3 sm:gap-3.5 min-w-0">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-brand-600/20 text-brand-400 border border-brand-500/30 flex items-center justify-center shrink-0">
              <Code2 size={20} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-[17px] sm:text-xl md:text-2xl font-display tracking-tight text-white uppercase font-black leading-[1.18]">
                  <span className="block sm:inline">Contest Code </span>
                  <span className="block sm:inline text-slate-300 font-bold">Similarity Audit</span>
                </h1>
                {scopeBadgeText && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white/[0.08] text-slate-200 border border-white/10">
                    <Lock size={11} className="text-brand-400" />
                    {scopeBadgeText}
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-slate-300/90 mt-1.5 leading-relaxed font-medium">
                Detect identical &amp; structurally cloned weekly contest solutions across students, inspect verbatim code side-by-side, and export NEC evidence dossiers.
              </p>
            </div>
          </div>

          {canModifyReviews && (
            <button
              type="button"
              onClick={() => void handleSyncCodes()}
              disabled={syncingCodes || loading}
              className="w-full sm:w-auto justify-center whitespace-nowrap h-10 px-4 rounded-xl text-xs font-bold bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-700 hover:to-brand-800 text-white shadow-md shadow-brand-600/25 border border-brand-500/30 flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-50 shrink-0"
            >
              <RefreshCw size={14} className={syncingCodes ? 'animate-spin' : ''} />
              <span>{autoSyncNote ? 'Auto-Detecting Matches...' : syncingCodes ? 'Syncing Contest Codes...' : 'Fetch Contest Codes'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Interactive Institutional KPI Filter Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={() => {
            setAutoUniqueMode(false);
            setOnlyRepeated((prev) => !prev);
            setReviewFilter('ALL');
            scrollToResults();
          }}
          className={`text-left rounded-2xl border p-3 sm:p-4 transition-all cursor-pointer flex flex-col justify-between ${!onlyRepeated
            ? 'bg-white dark:bg-[#192030] border-brand-500 ring-2 ring-brand-500/20'
            : 'bg-white hover:bg-slate-50/70 dark:bg-[#16191F] dark:hover:bg-[#1B2029] border-slate-200 dark:border-white/[0.08]'
            }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-brand-50 dark:bg-brand-500/15 border border-brand-200/80 dark:border-brand-500/25 flex items-center justify-center shrink-0">
                <Code2 size={13} className="text-brand-600 dark:text-brand-400" />
              </span>
              <span className="leading-tight">All Solutions</span>
            </span>
            <span className="hidden sm:inline text-[10px] font-bold text-brand-600 dark:text-brand-400 shrink-0">
              {!onlyRepeated ? 'Showing All' : 'Include Unique'}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-1.5 mt-2">
            <span className="text-xl sm:text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">
              {stats.scoped_submissions}
            </span>
            <span className="sm:hidden text-[10px] font-bold text-brand-600 dark:text-brand-400 shrink-0">
              {!onlyRepeated ? 'All' : '+Unique'}
            </span>
          </div>
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-1 leading-snug">
            {!onlyRepeated
              ? 'Repeated + unique answers'
              : stats.total_submissions !== stats.scoped_submissions
                ? `${stats.total_submissions} total across campus`
                : 'Tap to include unique codes'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setAutoUniqueMode(false);
            if (langFilter !== 'ALL') {
              const langMeta = availableLanguages.find((l) => l.lang.toLowerCase() === langFilter.toLowerCase());
              if (langMeta && (langMeta.repeated_clusters ?? 0) === 0) {
                setLangFilter('ALL');
              }
            }
            setOnlyRepeated(true);
            setMatchType('ALL');
            setReviewFilter('ALL');
            scrollToResults();
          }}
          className={`text-left rounded-2xl border p-3 sm:p-4 transition-all cursor-pointer flex flex-col justify-between ${onlyRepeated && reviewFilter === 'ALL' && matchType === 'ALL'
            ? 'bg-white dark:bg-[#1E171B] border-rose-400 dark:border-rose-500/60 ring-2 ring-rose-500/15'
            : 'bg-white hover:bg-slate-50/70 dark:bg-[#16191F] dark:hover:bg-[#1B2029] border-slate-200 dark:border-white/[0.08]'
            }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-200/80 dark:border-rose-500/25 flex items-center justify-center shrink-0">
                <Layers size={13} className="text-rose-600 dark:text-rose-400" />
              </span>
              <span className="leading-tight sm:hidden">Same Code</span>
              <span className="leading-tight hidden sm:inline">Same Code Groups</span>
            </span>
            <span className="hidden sm:inline text-[10px] font-bold text-rose-600 dark:text-rose-400 shrink-0">Repeated Only</span>
          </div>
          <div className="flex items-baseline justify-between gap-1.5 mt-2">
            <span className="text-xl sm:text-2xl font-extrabold tabular-nums text-rose-600 dark:text-rose-400">
              {stats.repeated_clusters}
            </span>
            <span className="sm:hidden text-[10px] font-bold text-rose-600 dark:text-rose-400 shrink-0">Repeated</span>
          </div>
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-1 leading-snug">
            {stats.exact_copy_clusters} exact • {stats.structural_clone_clusters} cloned • {stats.near_match_clusters} similar
          </div>
        </button>

        <button
          type="button"
          onClick={handleToggleAllClusters}
          className={`text-left rounded-2xl border p-3 sm:p-4 transition-all cursor-pointer flex flex-col justify-between ${allClustersExpanded
            ? 'bg-white dark:bg-[#16212C] border-brand-500 ring-2 ring-brand-500/20'
            : 'bg-white hover:bg-slate-50/70 dark:bg-[#16191F] dark:hover:bg-[#1B2029] border-slate-200 dark:border-white/[0.08]'
            }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-sky-50 dark:bg-sky-500/15 border border-sky-200/80 dark:border-sky-500/25 flex items-center justify-center shrink-0">
                <Users size={13} className="text-sky-600 dark:text-sky-400" />
              </span>
              <span className="leading-tight sm:hidden">Flagged</span>
              <span className="leading-tight hidden sm:inline">Students Flagged</span>
            </span>
            <span className="hidden sm:inline text-[10px] font-bold text-brand-600 dark:text-brand-400 shrink-0">
              {allClustersExpanded ? 'Collapse' : 'Expand All'}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-1.5 mt-2">
            <span className="text-xl sm:text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">
              {stats.matched_students_count}
            </span>
            <span className="sm:hidden text-[10px] font-bold text-brand-600 dark:text-brand-400 shrink-0">
              {allClustersExpanded ? 'Collapse' : 'Expand'}
            </span>
          </div>
          <div className="text-[10.5px] sm:text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-1 leading-snug">
            {allClustersExpanded ? 'Showing all student groups' : 'Flagged in repeated groups'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setReviewFilter((prev) => (prev === 'QUESTIONED' ? 'ALL' : 'QUESTIONED'));
            scrollToResults();
          }}
          className={`text-left rounded-2xl border p-3 sm:p-4 transition-all cursor-pointer flex flex-col justify-between ${reviewFilter === 'QUESTIONED'
            ? 'bg-white dark:bg-[#231D14] border-amber-500 ring-2 ring-amber-500/20'
            : 'bg-white hover:bg-slate-50/70 dark:bg-[#16191F] dark:hover:bg-[#1B2029] border-slate-200 dark:border-white/[0.08]'
            }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/25 flex items-center justify-center shrink-0">
                <MessageSquarePlus size={13} className="text-amber-600 dark:text-amber-400" />
              </span>
              <span className="leading-tight sm:hidden">Viva Cases</span>
              <span className="leading-tight hidden sm:inline">Viva / Review Cases</span>
            </span>
            <span className="hidden sm:inline text-[10px] font-bold text-amber-600 dark:text-amber-400 shrink-0">
              {reviewFilter === 'QUESTIONED' ? 'Filtered' : 'Filter'}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-1.5 mt-2">
            <span className="text-xl sm:text-2xl font-extrabold tabular-nums text-amber-600 dark:text-amber-400">
              {stats.questions_raised_count}
            </span>
            <span className="sm:hidden text-[10px] font-bold text-amber-600 dark:text-amber-400 shrink-0">
              {reviewFilter === 'QUESTIONED' ? 'Active' : 'Filter'}
            </span>
          </div>
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-1 leading-snug">
            {reviewFilter === 'QUESTIONED' ? 'Tap again to show all' : 'Questioned or confirmed'}
          </div>
        </button>
      </div>

      {/* Mobile Compact Search, Filter & Dedicated Export Bar */}
      <div className="sm:hidden rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/[0.08] p-3 space-y-2.5 shadow-2xs">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name / reg..."
              className="w-full h-10 pl-9 pr-8 rounded-xl text-xs bg-slate-50 dark:bg-[#111318] border border-slate-200 dark:border-white/[0.08] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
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

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              setIsMobileFilterOpen(true);
            }}
            className="h-10 px-3.5 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs"
          >
            <SlidersHorizontal size={14} />
            <span>Filters</span>
            {activeFilterCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-white text-brand-700">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Dedicated Equal-Sized PDF & Excel Export Actions on Mobile */}
        <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
          <button
            type="button"
            onClick={() => handleExport('pdf')}
            disabled={exportingFmt !== null || loading}
            className="w-full h-10 px-3 rounded-xl text-xs font-semibold bg-brand-50 hover:bg-brand-100 text-brand-700 border border-brand-200/90 dark:bg-brand-500/15 dark:hover:bg-brand-500/25 dark:text-brand-300 dark:border-brand-500/30 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
          >
            <Download size={14} className="shrink-0" />
            <span>{exportingFmt === 'pdf' ? 'Generating PDF...' : 'Download PDF'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('excel')}
            disabled={exportingFmt !== null || loading}
            className="w-full h-10 px-3 rounded-xl text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/90 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 dark:text-emerald-300 dark:border-emerald-500/30 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
          >
            <FileSpreadsheet size={14} className="shrink-0" />
            <span>{exportingFmt === 'excel' ? 'Exporting...' : 'Download Excel'}</span>
          </button>
        </div>
      </div>

      {/* Desktop Filters & Evidence Export Toolbar */}
      <div className="hidden sm:block rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/[0.08] p-3.5 sm:p-4 space-y-3 shadow-2xs">
        <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            <SlidersHorizontal size={14} className="text-brand-600 dark:text-brand-400" />
            <span>Audit Filters &amp; Evidence Dossier Export</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              disabled={exportingFmt !== null || loading}
              className="h-9 px-3.5 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shadow-xs"
            >
              <Download size={13} />
              <span>{exportingFmt === 'pdf' ? 'Generating PDF...' : 'Download PDF'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('excel')}
              disabled={exportingFmt !== null || loading}
              className="h-9 px-3.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shadow-xs"
            >
              <FileSpreadsheet size={13} />
              <span>{exportingFmt === 'excel' ? 'Exporting...' : 'Download Excel'}</span>
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <CustomDropdown
            id="sim-session-select"
            label="Contest Session & Date"
            compact
            icon={Calendar}
            value={String(sessionId || data?.session?.id || 0)}
            options={sessionDropdownOptions}
            onChange={(val) => {
              setSessionId(Number(val));
              setExpandedClusters({});
            }}
          />

          <CustomDropdown
            id="sim-dept-select"
            label="Department"
            compact
            icon={Building2}
            disabled={isHodLockedSingleDept}
            value={dept}
            options={deptDropdownOptions}
            onChange={(val) => setDept(String(val))}
          />

          <CustomDropdown
            id="sim-year-select"
            label="Academic Year"
            compact
            icon={GraduationCap}
            value={year}
            options={yearDropdownOptions}
            onChange={(val) => setYear(String(val))}
          />

          <CustomDropdown
            id="sim-sensitivity-select"
            label="Match Sensitivity"
            compact
            icon={ShieldCheck}
            align="right"
            value={String(minSimilarity)}
            options={sensitivityDropdownOptions}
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
                : 'bg-slate-50 dark:bg-[#111318] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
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
                  : 'bg-slate-50 dark:bg-[#111318] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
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
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-[#2A303D] dark:text-white dark:border-white/20'
                  : 'bg-slate-50 dark:bg-[#111318] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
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
              className="w-full h-9 pl-9 pr-8 rounded-xl text-xs bg-slate-50 dark:bg-[#111318] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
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

        {availableLanguages.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">
              Solved Languages:
            </span>
            <button
              type="button"
              onClick={() => handleSelectLanguage('ALL')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${langFilter === 'ALL'
                ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                : 'bg-slate-50 dark:bg-[#111318] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
            >
              All Languages
            </button>
            {availableLanguages.map((item) => {
              const hasRepeated = (item.repeated_clusters ?? 0) > 0;
              return (
                <button
                  key={item.lang}
                  type="button"
                  onClick={() => handleSelectLanguage(item.lang)}
                  title={`${item.students} unique student${item.students === 1 ? '' : 's'} • ${item.submissions} submission${item.submissions === 1 ? '' : 's'} • ${hasRepeated ? `${item.repeated_clusters} repeated group(s)` : '0 repeated matches (click to view original code)'}`}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-all inline-flex items-center gap-1.5 ${langFilter === item.lang
                    ? 'bg-brand-600 text-white border-brand-600 shadow-2xs'
                    : 'bg-slate-50 dark:bg-[#111318] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${langFilter === item.lang ? 'bg-white' : langDotClass(item.lang)}`} />
                  <span className="font-mono">{item.lang}</span>
                  <span className={`font-sans ${langFilter === item.lang ? 'text-white/85' : 'text-slate-500 dark:text-slate-400'}`}>
                    ({item.students})
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Content */}
      <div ref={resultsSectionRef} className="scroll-mt-24">
        {loading ? (
          <div className="rounded-xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-slate-800 p-12 flex flex-col items-center justify-center gap-3">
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
          <div className="rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/[0.08] p-8 sm:p-10 text-center space-y-3">
            <CheckCircle2 size={30} className="mx-auto text-emerald-500" />
            <div className="space-y-1">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                {reviewFilter === 'QUESTIONED'
                  ? 'No Questioned Submissions Found'
                  : langFilter !== 'ALL' && onlyRepeated
                    ? `No Repeated Code Clusters Found in ${langFilter}`
                    : 'No Repeated Code Clusters Found'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                {reviewFilter === 'QUESTIONED'
                  ? 'No clusters currently have raised viva questions or confirmed copy flags under these filters.'
                  : stats.scoped_submissions === 0
                    ? 'No verbatim submissions are cached for this contest & filter yet. Click "Fetch Contest Codes" to sync live code from LeetCode, or switch to another session.'
                    : onlyRepeated
                      ? `All ${stats.scoped_submissions} verified submission${stats.scoped_submissions === 1 ? '' : 's'}${langFilter !== 'ALL' ? ` in ${langFilter}` : ''} are original with 0 repeated plagiarism clusters above ${minSimilarity}%.`
                      : 'No submissions matched the active filter criteria (Question / Match Type / Search).'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {onlyRepeated && stats.scoped_submissions > 0 && reviewFilter === 'ALL' && (
                <button
                  type="button"
                  onClick={() => {
                    setAutoUniqueMode(false);
                    setOnlyRepeated(false);
                  }}
                  className="h-9 px-3.5 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
                >
                  <Code2 size={14} />
                  <span>View {stats.scoped_submissions} Original Submission{stats.scoped_submissions === 1 ? '' : 's'}</span>
                </button>
              )}
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="h-9 px-3.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/10 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <RotateCcw size={13} />
                  <span>Reset Filters</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {!onlyRepeated && langFilter !== 'ALL' && (() => {
              const langMeta = availableLanguages.find((item) => item.lang.toLowerCase() === langFilter.toLowerCase());
              if (!langMeta || (langMeta.repeated_clusters ?? 0) > 0) return null;
              return (
                <div className="rounded-xl bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200/90 dark:border-emerald-800/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-200 font-medium">
                    <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>
                      <strong>0 repeated code clusters</strong> found in <strong className="font-mono">{langMeta.lang}</strong> — showing <strong>{langMeta.submissions}</strong> verified original submission{langMeta.submissions === 1 ? '' : 's'} by <strong>{langMeta.students}</strong> student{langMeta.students === 1 ? '' : 's'}.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectLanguage('ALL')}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-[#16191F] text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-700 hover:bg-emerald-100/70 cursor-pointer shrink-0"
                  >
                    Back to All Languages
                  </button>
                </div>
              );
            })()}
            {visibleClusters.map((cluster) => {
              const isExpanded = Boolean(expandedClusters[cluster.cluster_id]);
              const isUniqueCluster = cluster.match_type === 'UNIQUE';
              const matchMeta = MATCH_BADGE_META[cluster.match_type] || MATCH_BADGE_META.HIGH_SIMILARITY;
              const raisedCount = cluster.students.filter((s) => s.review_status === 'QUESTION_RAISED' || s.review_status === 'CONFIRMED_COPY').length;

              return (
                <div
                  key={cluster.cluster_id}
                  className="rounded-xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-slate-800 overflow-hidden"
                >
                  {/* Cluster Box Header */}
                  <div
                    onClick={() => toggleCluster(cluster.cluster_id)}
                    className="p-4 cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-slate-900 text-white dark:bg-[#262B36] dark:text-white border border-transparent dark:border-white/15">
                            {cluster.cluster_id}
                          </span>
                          <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 border border-brand-200 dark:border-brand-800">
                            {cluster.question_label}
                          </span>
                          <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug sm:truncate">
                            {cluster.problem_title}
                          </h3>
                          <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            {cluster.lang}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${matchMeta.cls}`}>
                            {isUniqueCluster ? matchMeta.label : `${matchMeta.label} (${cluster.similarity_pct}%)`}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                          {isUniqueCluster ? (
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                              Verified original submission (no matching peers)
                            </span>
                          ) : (
                            <span className="font-semibold text-rose-600 dark:text-rose-400">
                              Submitted by {cluster.total_matching_students} student{cluster.total_matching_students === 1 ? '' : 's'}
                            </span>
                          )}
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
                          <span>{isUniqueCluster && cluster.external_peer_count === 0 ? 'View Code' : 'Inspect Code'}</span>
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
                  {isExpanded && (() => {
                    const showAllSt = Boolean(showAllStudentsByCluster[cluster.cluster_id]);
                    const visibleStudents = showAllSt ? cluster.students : cluster.students.slice(0, 12);
                    const hiddenCount = Math.max(0, cluster.students.length - visibleStudents.length);

                    return (
                      <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#111318] p-3.5 sm:p-4 space-y-3.5">
                        {/* Mobile Cards */}
                        <div className="sm:hidden space-y-2.5">
                          {visibleStudents.map((st, idx) => {
                            const revMeta = REVIEW_BADGE_META[st.review_status] || REVIEW_BADGE_META.FLAGGED;
                            return (
                              <div key={st.student_id} className="p-3.5 rounded-xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-slate-800 space-y-2.5">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-xs font-mono font-bold text-slate-500 dark:text-slate-400">#{idx + 1}</span>
                                      <span className="font-bold text-[13px] text-slate-900 dark:text-white leading-snug">{st.name}</span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono mt-1">
                                      <button
                                        type="button"
                                        onClick={() => handleCopy(`m-reg-${st.student_id}`, st.reg_no)}
                                        className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold hover:text-brand-600 flex items-center gap-1 cursor-pointer"
                                      >
                                        <span>{st.reg_no}</span>
                                        {copiedKey === `m-reg-${st.student_id}` ? <Check size={10} className="text-emerald-500" /> : <Copy size={10} className="text-slate-400" />}
                                      </button>
                                      <span className="text-slate-700 dark:text-slate-300 font-sans font-semibold">{st.dept} / {formatRomanYear(st.year, st.reg_no)}</span>
                                    </div>
                                  </div>
                                  {st.review_status && st.review_status !== 'FLAGGED' && (
                                    <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border shrink-0 ${revMeta.cls}`}>
                                      {revMeta.label}
                                    </span>
                                  )}
                                </div>

                                {st.question_note && (
                                  <p className="text-xs text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 p-2.5 rounded-lg border border-amber-200 dark:border-amber-800/60">
                                    Question: {st.question_note}
                                  </p>
                                )}

                                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                                  <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                                    <span className={`text-xs font-mono tabular-nums whitespace-nowrap ${isUniqueCluster ? 'text-emerald-600 dark:text-emerald-400 font-bold' : matchPctTextClass(st.similarity_pct)}`}>
                                      {isUniqueCluster ? 'Unique' : `${st.similarity_pct}%`}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] text-[10.5px] font-mono font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                                      {Math.min(4, Math.max(1, st.contest_solved_count ?? st.contest_languages?.length ?? 1))}/4
                                    </span>
                                    <span className="text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                                      {st.lang || cluster.lang}
                                    </span>
                                    {st.submission_id && (
                                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                        #{st.submission_id}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setInspectTarget({
                                          cluster,
                                          primaryStudent: st,
                                          compareStudent: cluster.students.find((other) => other.student_id !== st.student_id) || null,
                                        })
                                      }
                                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 whitespace-nowrap cursor-pointer"
                                    >
                                      View Code
                                    </button>
                                    {canModifyReviews && (
                                      <button
                                        type="button"
                                        onClick={() => openReviewModal(cluster, [st])}
                                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-brand-600 hover:bg-brand-700 text-white whitespace-nowrap cursor-pointer"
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

                        {/* Desktop Table — Clean 8-Column Evidence Matrix */}
                        <div className="hidden sm:block rounded-2xl border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#16191F] shadow-2xs overflow-x-auto stylish-scrollbar">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-50/95 dark:bg-[#0D1015] border-b border-slate-200/90 dark:border-white/[0.08] text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                <th className="py-3 pl-4 pr-2 w-12 text-center whitespace-nowrap">S.No</th>
                                <th className="py-3 pl-5 pr-2 w-[205px] max-w-[220px] text-left">Student</th>
                                <th className="py-3 px-3 text-center whitespace-nowrap">Dept / Year</th>
                                <th className="py-3 px-3 min-w-[200px] max-w-[250px] text-left">Problem Solved</th>
                                <th className="py-3 px-3 text-center whitespace-nowrap">Contest Solved</th>
                                <th className="py-3 px-3 text-center whitespace-nowrap">Language</th>
                                <th className="py-3 px-3 text-center whitespace-nowrap">Match %</th>
                                <th className="py-3 pl-3 pr-4 text-center whitespace-nowrap w-[1%]">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                              {visibleStudents.map((st, idx) => {
                                const solvedLang = st.lang || cluster.lang;
                                const solvedCount = Math.min(4, Math.max(1, st.contest_solved_count ?? st.contest_languages?.length ?? 1));
                                const solvedTooltip = st.contest_languages?.length
                                  ? `Solved ${st.contest_languages.map((q) => q.q_label).join(', ')} in this contest`
                                  : `Solved ${cluster.question_label} in this contest`;
                                const hasCustomReview = Boolean(st.review_status && st.review_status !== 'FLAGGED');
                                const revMeta = REVIEW_BADGE_META[st.review_status] || REVIEW_BADGE_META.FLAGGED;
                                return (
                                  <tr key={st.student_id} className="group hover:bg-brand-50/35 dark:hover:bg-white/[0.03] transition-colors">
                                    <td className="py-3.5 pl-4 pr-2 text-center font-mono text-xs font-bold text-slate-500 dark:text-slate-400">
                                      {idx + 1}
                                    </td>
                                    <td className="py-3.5 pl-5 pr-2 w-[205px] max-w-[220px]">
                                      <div className="font-bold text-[13px] text-slate-900 dark:text-white leading-snug truncate uppercase" title={st.name}>
                                        {st.name}
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono mt-1">
                                        <button
                                          type="button"
                                          onClick={() => handleCopy(`d-reg-${st.student_id}`, st.reg_no)}
                                          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-navy-800 text-slate-800 dark:text-slate-100 font-bold border border-slate-300/80 dark:border-navy-700 hover:text-brand-600 dark:hover:text-brand-400 inline-flex items-center gap-1 cursor-pointer transition-colors"
                                          title="Copy register number"
                                        >
                                          <span>{st.reg_no}</span>
                                          {copiedKey === `d-reg-${st.student_id}` && <Check size={10} className="text-emerald-500" />}
                                        </button>
                                        {st.submission_id && (
                                          <span className="text-slate-500 dark:text-slate-400 font-medium whitespace-nowrap">
                                            #{st.submission_id}
                                          </span>
                                        )}
                                        {hasCustomReview && (
                                          <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-sans font-semibold border whitespace-nowrap ${revMeta.cls}`}>
                                            {revMeta.label}
                                          </span>
                                        )}
                                      </div>
                                      {st.question_note && (
                                        <p className="text-[11px] text-amber-800 dark:text-amber-200 mt-1 line-clamp-1 font-medium" title={st.question_note}>
                                          Note: {st.question_note}
                                        </p>
                                      )}
                                    </td>
                                    <td className="py-3.5 px-3 text-center whitespace-nowrap text-xs">
                                      <span className="font-bold text-slate-900 dark:text-white">{st.dept}</span>
                                      <span className="text-slate-400 dark:text-slate-500 mx-1">/</span>
                                      <span className="font-semibold text-slate-600 dark:text-slate-300">{formatRomanYear(st.year, st.reg_no)}</span>
                                    </td>
                                    <td className="py-3.5 px-3 min-w-[200px] max-w-[250px]">
                                      <div className="flex items-start gap-2 min-w-0">
                                        <span className="inline-flex px-1.5 py-0.5 rounded text-[11px] font-mono font-bold bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 border border-brand-200/80 dark:border-brand-800/70 shrink-0 mt-0.5">
                                          {cluster.question_label}
                                        </span>
                                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 leading-snug line-clamp-2" title={cluster.problem_title}>
                                          {cluster.problem_title}
                                        </span>
                                      </div>
                                    </td>
                                    <td className="py-3.5 px-3 text-center whitespace-nowrap">
                                      <span
                                        title={solvedTooltip}
                                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-mono font-bold tabular-nums border ${solvedCount >= 4
                                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/80'
                                          : solvedCount === 3
                                            ? 'bg-brand-50 text-brand-700 border-brand-200 dark:bg-brand-950/60 dark:text-brand-300 dark:border-brand-800/80'
                                            : solvedCount === 2
                                              ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/80'
                                              : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-white/[0.06] dark:text-slate-300 dark:border-white/10'
                                          }`}
                                      >
                                        {solvedCount} / 4
                                      </span>
                                    </td>
                                    <td className="py-3.5 px-3 text-center whitespace-nowrap">
                                      <div className="inline-flex flex-col items-center gap-0.5">
                                        <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-200">
                                          {solvedLang}
                                        </span>
                                        {st.runtime_display && st.runtime_display !== '—' && (
                                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                            {st.runtime_display}
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-3.5 px-3 text-center whitespace-nowrap">
                                      <span className={`text-xs font-mono tabular-nums ${isUniqueCluster ? 'text-emerald-600 dark:text-emerald-400 font-bold' : matchPctTextClass(st.similarity_pct)}`}>
                                        {isUniqueCluster ? 'Unique' : `${st.similarity_pct}%`}
                                      </span>
                                    </td>
                                    <td className="py-3.5 pl-3 pr-4 text-center whitespace-nowrap w-[1%]">
                                      <div className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setInspectTarget({
                                              cluster,
                                              primaryStudent: st,
                                              compareStudent: cluster.students.find((other) => other.student_id !== st.student_id) || null,
                                            })
                                          }
                                          className="h-8 px-2.5 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-[#1B1F27] dark:hover:bg-[#242934] text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-white/10 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                        >
                                          <Eye size={13} /> View Code
                                        </button>
                                        {canModifyReviews && (
                                          <button
                                            type="button"
                                            onClick={() => openReviewModal(cluster, [st])}
                                            className="h-8 px-2.5 rounded-lg text-[11px] font-semibold bg-brand-600 hover:bg-brand-700 text-white shadow-2xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                          >
                                            <MessageSquarePlus size={13} /> Question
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

                        {cluster.students.length > 12 && (
                          <div className="flex items-center justify-between gap-2 px-1">
                            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                              Showing {visibleStudents.length} of {cluster.students.length} matched students
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setShowAllStudentsByCluster((prev) => ({
                                  ...prev,
                                  [cluster.cluster_id]: !showAllSt,
                                }))
                              }
                              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-[#16191F] hover:bg-slate-100 dark:hover:bg-slate-800 text-brand-700 dark:text-brand-300 border border-slate-200 dark:border-slate-700 cursor-pointer transition-colors"
                            >
                              {showAllSt ? 'Show Top 12' : `Show Remaining ${hiddenCount} Students`}
                            </button>
                          </div>
                        )}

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
                    );
                  })()}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Native Spring Mobile Filter Swipe Drawer */}
      {isMobileFilterOpen && typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Code Similarity Filters"
            className="fixed inset-0 z-[9999999] flex flex-col justify-end sm:items-center sm:justify-center sm:p-4"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 bg-slate-950/85 backdrop-blur-md"
              onClick={() => setIsMobileFilterOpen(false)}
            />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 350 }}
              className="relative z-10 w-full sm:max-w-lg bg-white dark:bg-[#16191F] rounded-t-[28px] sm:rounded-[28px] shadow-2xl border-t sm:border border-slate-200/90 dark:border-white/[0.08] overflow-hidden flex flex-col max-h-[88dvh]"
              onClick={(e) => e.stopPropagation()}
            >
              <SwipeHandle
                onClose={() => setIsMobileFilterOpen(false)}
                className="pt-2.5 pb-1 sm:hidden"
                pillClassName="bg-slate-300 dark:bg-slate-700 w-12 h-1.5"
              />

              <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#1B1F27] shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-brand-600/10 text-brand-600 dark:text-brand-400 flex items-center justify-center border border-brand-500/20">
                    <SlidersHorizontal size={16} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-white text-sm">Filter Contest Audit</span>
                      {activeFilterCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 border border-brand-200 dark:border-brand-800">
                          {activeFilterCount} active
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Swipe down or tap Apply when done</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileFilterOpen(false)}
                  aria-label="Close filters"
                  className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4 stylish-scrollbar">
                {/* Contest Session Chips */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Contest Session &amp; Date
                  </label>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                    {sessionOptions.map((opt) => {
                      const active = opt.value === (sessionId || data?.session?.id || 0);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            triggerHaptic('selection');
                            setSessionId(Number(opt.value));
                            setExpandedClusters({});
                          }}
                          className={`w-full px-3 py-2.5 rounded-xl text-xs border flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${active
                            ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-500 text-brand-700 dark:text-brand-300 font-semibold'
                            : 'bg-slate-50 dark:bg-[#16191F] border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                            }`}
                        >
                          <span className="truncate">{opt.label}</span>
                          {opt.badge && (
                            <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold border shrink-0 ${opt.badgeTone === 'success'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                              : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                              }`}>
                              {opt.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Department Chips */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Department
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {deptOptions.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={isHodLockedSingleDept}
                        onClick={() => {
                          triggerHaptic('selection');
                          setDept(String(opt.value));
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${dept === opt.value
                          ? 'bg-brand-600 text-white border-brand-600'
                          : 'bg-slate-50 dark:bg-[#16191F] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                          }`}
                      >
                        {opt.value === 'ALL' ? 'All Departments' : opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Year Chips */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Academic Year
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {yearOptions.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          setYear(String(opt.value));
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${year === opt.value
                          ? 'bg-brand-600 text-white border-brand-600'
                          : 'bg-slate-50 dark:bg-[#16191F] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                          }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Question Selector */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Contest Question
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setQIdx(null)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${qIdx === null
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'bg-slate-50 dark:bg-[#16191F] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                        }`}
                    >
                      All Questions
                    </button>
                    {questions.map((q) => (
                      <button
                        key={q.q_idx}
                        type="button"
                        onClick={() => setQIdx(qIdx === q.q_idx ? null : q.q_idx)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${qIdx === q.q_idx
                          ? 'bg-brand-600 text-white border-brand-600'
                          : 'bg-slate-50 dark:bg-[#16191F] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                          }`}
                      >
                        {q.label} ({q.submission_count})
                      </button>
                    ))}
                  </div>
                </div>

                {/* Solved Languages */}
                {availableLanguages.length > 0 && (
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Solved Languages
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSelectLanguage('ALL')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${langFilter === 'ALL'
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                          : 'bg-slate-50 dark:bg-[#16191F] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                          }`}
                      >
                        All Languages
                      </button>
                      {availableLanguages.map((item) => (
                        <button
                          key={item.lang}
                          type="button"
                          onClick={() => handleSelectLanguage(item.lang)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors inline-flex items-center gap-1.5 ${langFilter === item.lang
                            ? 'bg-brand-600 text-white border-brand-600'
                            : 'bg-slate-50 dark:bg-[#16191F] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                            }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${langFilter === item.lang ? 'bg-white' : langDotClass(item.lang)}`} />
                          <span className="font-mono">{item.lang}</span>
                          <span className={langFilter === item.lang ? 'text-white/85' : 'text-slate-500 dark:text-slate-400'}>
                            ({item.students})
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Submission Scope */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Submission Scope
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setAutoUniqueMode(false);
                        setOnlyRepeated(true);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${onlyRepeated
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'bg-slate-50 dark:bg-[#16191F] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                        }`}
                    >
                      Repeated Only
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAutoUniqueMode(false);
                        setOnlyRepeated(false);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${!onlyRepeated
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'bg-slate-50 dark:bg-[#16191F] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                        }`}
                    >
                      Include Unique
                    </button>
                  </div>
                </div>

                {/* Match Type & Sensitivity */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Match Type &amp; Sensitivity
                  </label>
                  <div className="flex flex-wrap gap-1.5 pb-1">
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
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${matchType === mt.id
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-[#2A303D] dark:text-white dark:border-white/20'
                          : 'bg-slate-50 dark:bg-[#16191F] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                          }`}
                      >
                        {mt.label}
                      </button>
                    ))}
                  </div>
                  <div className="space-y-1.5">
                    {sensitivityOptions.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setMinSimilarity(Number(opt.value))}
                        className={`w-full px-3 py-2 rounded-xl text-xs border flex items-center justify-between gap-2 text-left cursor-pointer ${minSimilarity === opt.value
                          ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-500 text-brand-700 dark:text-brand-300 font-semibold'
                          : 'bg-slate-50 dark:bg-[#16191F] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                          }`}
                      >
                        <span>{opt.label}</span>
                        <span className="text-[10.5px] font-mono font-bold">{opt.badge}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 p-4 border-t border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#1B1F27] shrink-0" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom, 1rem))' }}>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="w-full h-11 px-3 rounded-xl text-xs font-semibold bg-white dark:bg-[#111318] hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/10 flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <RotateCcw size={14} className="shrink-0" />
                  <span>Reset</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsMobileFilterOpen(false)}
                  className="w-full h-11 px-3 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-700 text-white flex items-center justify-center whitespace-nowrap cursor-pointer transition-colors"
                >
                  <span className="truncate">Apply ({visibleClusters.length} Clusters)</span>
                </button>
              </div>
            </motion.div>
          </div>
        </AnimatePresence>,
        document.body
      )}

      {/* Side-by-Side Code Comparison Modal (Viewport-Locked Frame, Zero Overlap) */}
      {inspectTarget && typeof document !== 'undefined' && (() => {
        const isSingleOriginalInspect =
          inspectTarget.cluster.match_type === 'UNIQUE' &&
          inspectTarget.cluster.students.length <= 1 &&
          inspectTarget.cluster.external_peer_count === 0;
        return createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[999999] bg-slate-950/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 lg:p-6"
            onClick={(e) => e.target === e.currentTarget && setInspectTarget(null)}
          >
            <div className="w-full sm:w-[96vw] sm:max-w-6xl h-[92dvh] sm:h-[88dvh] rounded-t-[26px] sm:rounded-2xl bg-white dark:bg-[#111318] border border-slate-200 dark:border-white/[0.08] shadow-2xl flex flex-col overflow-hidden">
              <SwipeHandle onClose={() => setInspectTarget(null)} className="pt-2.5 pb-1 lg:hidden shrink-0" pillClassName="bg-slate-300 dark:bg-slate-700 w-12 h-1.5" />
              <div className="flex items-center justify-between px-4 py-3 sm:px-5 sm:py-3.5 border-b border-slate-200 dark:border-white/[0.08] shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-brand-600 text-white">
                      {inspectTarget.cluster.cluster_id}
                    </span>
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                      {isSingleOriginalInspect ? 'Verified Submission' : 'Code Comparison'} — {inspectTarget.cluster.question_label}: {inspectTarget.cluster.problem_title}
                    </h2>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {canModifyReviews && (
                    <button
                      type="button"
                      onClick={() => {
                        const targets = inspectTarget.compareStudent
                          ? [inspectTarget.primaryStudent, inspectTarget.compareStudent]
                          : [inspectTarget.primaryStudent];
                        openReviewModal(inspectTarget.cluster, targets);
                      }}
                      className="h-9 px-3 rounded-xl text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <MessageSquarePlus size={14} />
                      <span className="hidden sm:inline">Question</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInspectTarget(null)}
                    aria-label="Close code comparison"
                    className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#1B1F27] dark:hover:bg-white/[0.1] text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* Mobile & Tablet Switcher Between Student 1 & Peer 2 */}
              {!isSingleOriginalInspect && (
                <div className="lg:hidden grid grid-cols-2 gap-2 p-2.5 bg-slate-50 dark:bg-[#0D1015] border-b border-slate-200 dark:border-white/[0.08] shrink-0">
                  <button
                    type="button"
                    onClick={() => setMobileComparePane('primary')}
                    className={`w-full h-10 px-3 rounded-xl text-xs font-semibold truncate border cursor-pointer transition-colors ${mobileComparePane === 'primary'
                      ? 'bg-brand-600 text-white border-brand-600'
                      : 'bg-white dark:bg-[#16191F] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-white/10'
                      }`}
                  >
                    1. {inspectTarget.primaryStudent.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileComparePane('peer')}
                    className={`w-full h-10 px-3 rounded-xl text-xs font-semibold truncate border cursor-pointer transition-colors ${mobileComparePane === 'peer'
                      ? 'bg-brand-600 text-white border-brand-600'
                      : 'bg-white dark:bg-[#16191F] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-white/10'
                      }`}
                  >
                    2. {inspectTarget.compareStudent ? inspectTarget.compareStudent.name : 'Matched Peer'}
                  </button>
                </div>
              )}

              <div className={`flex-1 min-h-0 overflow-hidden p-3 sm:p-4 lg:p-5 grid grid-cols-1 ${isSingleOriginalInspect ? '' : 'lg:grid-cols-2'} gap-3 sm:gap-4`}>
                {/* Pane 1: Primary Student */}
                <div className={`${isSingleOriginalInspect || mobileComparePane === 'primary' ? 'flex' : 'hidden lg:flex'} h-full min-h-0 rounded-xl border border-slate-200 dark:border-white/[0.08] overflow-hidden flex-col bg-slate-50 dark:bg-[#0D1015]`}>
                  <div className="px-3.5 py-2.5 bg-white dark:bg-[#16191F] border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {inspectTarget.primaryStudent.name} ({inspectTarget.primaryStudent.reg_no})
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-300 truncate">
                        {inspectTarget.primaryStudent.dept} / {formatRomanYear(inspectTarget.primaryStudent.year, inspectTarget.primaryStudent.reg_no)} • {inspectTarget.primaryStudent.lang} • {isSingleOriginalInspect ? 'Original Verified Code' : `Match ${inspectTarget.primaryStudent.similarity_pct}%`}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                        #{inspectTarget.primaryStudent.submission_id || '—'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(`cmp-p1-${inspectTarget.primaryStudent.student_id}`, inspectTarget.primaryStudent.code)}
                        className="px-2 py-1 rounded-md text-[10.5px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-[#1B1F27] dark:hover:bg-[#242934] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/10 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === `cmp-p1-${inspectTarget.primaryStudent.student_id}` ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                        <span>{copiedKey === `cmp-p1-${inspectTarget.primaryStudent.student_id}` ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden py-3 stylish-scrollbar">
                    <NumberedCodeLines code={inspectTarget.primaryStudent.code} />
                  </div>
                </div>

                {/* Pane 2: Searchable Custom Peer Student Selector */}
                {!isSingleOriginalInspect && (
                  <div className={`${mobileComparePane === 'peer' ? 'flex' : 'hidden lg:flex'} h-full min-h-0 rounded-xl border border-slate-200 dark:border-white/[0.08] overflow-hidden flex-col bg-slate-50 dark:bg-[#0D1015]`}>
                    <div className="px-3 py-2 bg-white dark:bg-[#16191F] border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
                      {inspectTarget.cluster.students.length > 1 ? (
                        <ComparePeerSelector
                          peers={inspectTarget.cluster.students.filter(
                            (s) => s.student_id !== inspectTarget.primaryStudent.student_id
                          )}
                          selectedPeer={inspectTarget.compareStudent}
                          onSelect={(found) =>
                            setInspectTarget((prev) => (prev ? { ...prev, compareStudent: found } : null))
                          }
                        />
                      ) : (
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-300 py-1">
                          Matched with {inspectTarget.cluster.external_peer_count} peer(s) outside your mentor scope
                        </span>
                      )}
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden py-3 stylish-scrollbar">
                      <NumberedCodeLines code={inspectTarget.compareStudent ? inspectTarget.compareStudent.code : inspectTarget.cluster.canonical_code} />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {/* Faculty Question / Review Modal */}
      {reviewTarget && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[999999] bg-slate-950/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-5"
          onClick={(e) => !savingReview && e.target === e.currentTarget && setReviewTarget(null)}
        >
          <div className="w-full sm:max-w-lg rounded-t-[26px] sm:rounded-2xl bg-white dark:bg-[#111318] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col">
            <SwipeHandle onClose={() => !savingReview && setReviewTarget(null)} className="pt-2.5 pb-1 sm:hidden" pillClassName="bg-slate-300 dark:bg-slate-700 w-12 h-1.5" />
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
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

            <div className="p-5 space-y-4 overflow-y-auto stylish-scrollbar" style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom, 1.25rem))' }}>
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
                    { id: 'DISMISSED', label: 'Cleared' },
                    { id: 'FLAGGED', label: 'Needs Review' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setReviewStatus(opt.id)}
                      className={`px-2.5 py-2 rounded-xl text-[11px] font-semibold border cursor-pointer transition-colors ${reviewStatus === opt.id
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'bg-slate-50 dark:bg-[#16191F] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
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
                  className="w-full p-3 rounded-xl text-xs bg-slate-50 dark:bg-[#16191F] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30"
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
