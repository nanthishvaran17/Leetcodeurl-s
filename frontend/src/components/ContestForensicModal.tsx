import api from '../services/api';
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, useDragControls } from 'framer-motion';
import {
  X,
  ExternalLink,
  ArrowRight,
  FileText,
  RefreshCw,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Code2,
  ChevronLeft,
  ChevronRight,
  Download,
  WrapText
} from 'lucide-react';
import {
  ParticipationRecord,
  PreviousWeekSummary,
  extractContestSeconds,
  formatContestTime,
  formatFinishClockTime,
  getStartTimeInfo,
  normalizeYear
} from './PreviousWeekContestPanel';
import { downloadManager } from '../services/download/downloadManager';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useScrollLock } from '../hooks/useScrollLock';

export interface ContestForensicModalProps {
  record: ParticipationRecord | null;
  onClose: () => void;
  summary?: PreviousWeekSummary | null;
  questionTitles?: { q1: string; q2: string; q3: string; q4: string } | null;
  isLiveContest?: boolean;
  onStudentClick?: (student: any) => void;
  onNextStudent?: () => void;
  onPrevStudent?: () => void;
  hasNextStudent?: boolean;
  hasPrevStudent?: boolean;
  currentIndex?: number;
  totalCount?: number;
}


// VS Code Dark+ Lightweight Tokenizer for Python3, Java, and C++
const highlightCodeLine = (line: string, lang: 'python3' | 'java' | 'cpp') => {
  if (!line) return <span>&nbsp;</span>;
  // Python comment
  if (lang === 'python3' && line.trim().startsWith('#')) {
    return <span className="text-emerald-500/80 italic">{line}</span>;
  }
  // C++ / Java comment
  if ((lang === 'java' || lang === 'cpp') && (line.trim().startsWith('//') || line.trim().startsWith('/*') || line.trim().startsWith('*'))) {
    return <span className="text-emerald-500/80 italic">{line}</span>;
  }

  // Tokenize regex
  // 1: Comments 2: Strings 3: Words (keywords / identifiers) 4: Numbers
  const regex = /(\/\/.*|#.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b[A-Za-z_][A-Za-z0-9_]*\b|\b\d+(?:\.\d+)?\b|[^A-Za-z0-9_\s"'#/]+|\s+)/g;
  const tokens = line.match(regex) || [line];

  const pyKeywords = new Set([
    'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'in', 'import', 'from',
    'as', 'try', 'except', 'finally', 'with', 'pass', 'break', 'continue', 'yield', 'lambda',
    'and', 'or', 'not', 'is', 'None', 'True', 'False', 'self', 'range', 'len', 'sum', 'min', 'max'
  ]);

  const jCppKeywords = new Set([
    'public', 'private', 'protected', 'class', 'static', 'final', 'const', 'return', 'if', 'else',
    'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'new', 'this', 'throw', 'throws',
    'try', 'catch', 'finally', 'void', 'int', 'long', 'float', 'double', 'char', 'boolean', 'bool',
    'String', 'vector', 'pair', 'unordered_map', 'map', 'set', 'unordered_set', 'queue', 'stack',
    'auto', 'size_t', 'override', 'include', 'namespace', 'using', 'std', 'Solution'
  ]);

  const activeKeywords = lang === 'python3' ? pyKeywords : jCppKeywords;

  return (
    <>
      {tokens.map((token, i) => {
        if (token.startsWith('//') || token.startsWith('#')) {
          return <span key={i} className="text-emerald-500/80 italic">{token}</span>;
        }
        if (token.startsWith('"') || token.startsWith("'")) {
          return <span key={i} className="text-amber-300">{token}</span>;
        }
        if (/^\d+(\.\d+)?$/.test(token)) {
          return <span key={i} className="text-teal-300 font-mono">{token}</span>;
        }
        if (activeKeywords.has(token)) {
          if (['int', 'long', 'void', 'bool', 'boolean', 'float', 'double', 'char', 'String', 'vector', 'size_t', 'auto'].includes(token)) {
            return <span key={i} className="text-cyan-400 font-semibold">{token}</span>;
          }
          if (['def', 'class', 'return', 'public', 'private', 'static', 'new', 'if', 'else', 'for', 'while', 'in'].includes(token)) {
            return <span key={i} className="text-purple-400 font-bold">{token}</span>;
          }
          return <span key={i} className="text-indigo-400 font-semibold">{token}</span>;
        }
        return <span key={i} className="text-slate-100">{token}</span>;
      })}
    </>
  );
};

const getParticipantEntryInfo = (
  r: ParticipationRecord | null,
  contestTitle?: string,
  isLive?: boolean
): { formattedTime: string; statusNote: string } => {
  if (!r || r.participation_type === 'NOT_PARTICIPATED') {
    return {
      formattedTime: isLive ? 'NO SUBMISSION' : 'DID NOT JOIN',
      statusNote: 'No window activity'
    };
  }

  const startInfo = getStartTimeInfo(contestTitle || r.contest_title || r.contest_slug);
  const baseStartSec = startInfo.hour24 * 3600 + startInfo.minute * 60;

  const validSecs = [
    r.q1_observed_seconds,
    r.q2_observed_seconds,
    r.q3_observed_seconds,
    r.q4_observed_seconds
  ].filter((s): s is number => s != null && s > 0);

  if (validSecs.length > 0) {
    const firstSolveSec = Math.min(...validSecs);
    const firstSolveMin = Math.floor(firstSolveSec / 60);
    const totalEntrySec = baseStartSec + firstSolveSec;
    const h24 = Math.floor(totalEntrySec / 3600) % 24;
    const m = Math.floor((totalEntrySec % 3600) / 60);
    const dispH = h24 % 12 === 0 ? 12 : h24 % 12;
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    const padM = m.toString().padStart(2, '0');
    const padH = dispH.toString().padStart(2, '0');

    if (r.participation_type === 'VIRTUAL') {
      return {
        formattedTime: `${padH}:${padM} ${ampm} IST`,
        statusNote: 'Virtual Practice Solve'
      };
    }

    return {
      formattedTime: `${padH}:${padM} ${ampm} IST`,
      statusNote: firstSolveMin > 0 ? `First observed solve +${firstSolveMin}m` : 'First observed solve <1m'
    };
  }

  return {
    formattedTime: r.participation_type === 'VIRTUAL' ? 'Virtual Participation' : 'Recorded',
    statusNote: 'Entry timestamp not available'
  };
};

export const ContestForensicModal: React.FC<ContestForensicModalProps> = ({
  record,
  onClose,
  summary,
  questionTitles,
  isLiveContest = false,
  onStudentClick,
  onNextStudent,
  onPrevStudent,
  hasNextStudent = false,
  hasPrevStudent = false,
  currentIndex,
  totalCount
}) => {
  const dragControls = useDragControls();
  useEscapeKey(onClose, Boolean(record));
  useScrollLock(Boolean(record));
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [expandedQuestionId, setExpandedQuestionId] = useState<string | null>(null);
  const [selectedLang, setSelectedLang] = useState<Record<string, 'python3' | 'java' | 'cpp'>>({});
  const [problemSolutions, setProblemSolutions] = useState<Record<string, { python3: string; java: string; cpp: string; title?: string; sub_id?: string; student_lang?: string; runtime?: string; memory?: string; verbatim_code?: string; is_verbatim?: boolean }>>({});
  const [loadingSolId, setLoadingSolId] = useState<string | null>(null);
  const [showRefLang, setShowRefLang] = useState<Record<string, boolean>>({});
  const [selectedQuestionFilter, setSelectedQuestionFilter] = useState<number | 'ALL'>('ALL');
  const [showUnattempted, setShowUnattempted] = useState(false);
  const [wrapCodeLines, setWrapCodeLines] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : true
  );
  const [downloadingQId, setDownloadingQId] = useState<string | null>(null);

  // Reset all question/code state immediately when switching student or contest session
  useEffect(() => {
    setExpandedQuestionId(null);
    setProblemSolutions({});
    setSelectedLang({});
    setShowRefLang({});
    setSelectedQuestionFilter('ALL');
    setShowUnattempted(false);
    setLoadingSolId(null);
    setDownloadingQId(null);
  }, [record?.student_id, record?.reg_no, record?.session_id, summary?.session_id]);

  // Normalize student academic year label (e.g. "II Year", "III Year")
  const studentYear = record ? normalizeYear(record.year_level, record.reg_no) : '';
  const yearLabel = studentYear ? `${studentYear} Year` : '';

  // ArrowLeft & ArrowRight navigation keyboard listener
  useEffect(() => {
    const handleKeyNav = (e: KeyboardEvent) => {
      // Don't trigger if user is focused inside an input or textarea
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.key === 'ArrowLeft' && hasPrevStudent && onPrevStudent) {
        e.preventDefault();
        onPrevStudent();
      } else if (e.key === 'ArrowRight' && hasNextStudent && onNextStudent) {
        e.preventDefault();
        onNextStudent();
      }
    };
    window.addEventListener('keydown', handleKeyNav);
    return () => window.removeEventListener('keydown', handleKeyNav);
  }, [hasPrevStudent, hasNextStudent, onPrevStudent, onNextStudent]);

  const handleDownloadQuestionPdf = async (qIndices?: number[], buttonKey?: string) => {
    if (!record || !record.student_id) return;
    if (buttonKey) {
      setDownloadingQId(buttonKey);
    } else {
      setIsExportingPdf(true);
    }
    try {
      const cleanReg = (record.reg_no || '').replace(/[^A-Za-z0-9]+/g, '').toUpperCase();
      const reportTargetId = cleanReg ? `CERT-${cleanReg}-FORENSIC` : `CERT-${record.student_id}-FORENSIC`;
      const sId = record.session_id || summary?.session_id;
      const qTag = qIndices && qIndices.length > 0 ? `_Q${qIndices.join('_Q')}` : '';
      const sTag = sId ? `_S${sId}` : '';
      const filename = `${cleanReg || record.student_id}${sTag}${qTag}_Forensic_Code_Report.pdf`;

      const queryParams = new URLSearchParams();
      if (cleanReg) queryParams.set('reg', cleanReg);
      if (record.student_id) queryParams.set('student_id', String(record.student_id));
      if (sId) queryParams.set('session_id', String(sId));
      if (qIndices && qIndices.length > 0) queryParams.set('questions', qIndices.join(','));
      const queryStr = queryParams.toString() ? `?${queryParams.toString()}` : '';

      const downloadEndpoint = `/certificates/${encodeURIComponent(reportTargetId)}/download-forensic-pdf${queryStr}`;

      await downloadManager.download({
        endpoint: downloadEndpoint,
        filename,
        mimeType: 'application/pdf'
      });
      if (window.navigator?.vibrate) window.navigator.vibrate(20);
    } catch (err) {
      console.error('Failed to download forensic PDF:', err);
    } finally {
      if (buttonKey) {
        setDownloadingQId(null);
      } else {
        setIsExportingPdf(false);
      }
    }
  };


  // Auto-hide MobileBottomNav while Forensic Modal is active to prevent overlap
  useEffect(() => {
    document.body.classList.add('hide-mobile-bottom-nav');
    window.dispatchEvent(new CustomEvent('hide_mobile_bottom_nav'));
    return () => {
      document.body.classList.remove('hide-mobile-bottom-nav');
      window.dispatchEvent(new CustomEvent('show_mobile_bottom_nav'));
    };
  }, []);

  const formatProblemTitle = (raw?: string, fallback?: string): string => {
    const cleaned = (raw || fallback || '').replace(/^Q\d+:\s*/i, '').trim();
    if (!cleaned) return 'Problem';
    return cleaned.replace(/\b(Ii|Iii|Iv|Vi|Vii|Viii|Ix)\b/g, (m) => m.toUpperCase());
  };

  const loadProblemSolution = async (q: any) => {
    if (!record || (q.status !== 'SOLVED' && !q.val && q.status !== 'FAILED')) return;
    if (problemSolutions[q.id]) return;

    const problemSlug = q.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const activeSessionId = record.session_id || summary?.session_id;
    setLoadingSolId(q.id);
    try {
      const res = await api.get(`/contests/problem-solution/${problemSlug}`, {
        params: {
          username: record.leetcode_username,
          sub_id: q.submissionId,
          lang: q.lang,
          session_id: activeSessionId,
          q_idx: q.qIdx
        }
      });
      if (res.data && res.data.solutions) {
        const sLang = (res.data.student_lang || q.lang || 'java').toLowerCase();
        const mappedLang = sLang.includes('python') || sLang.includes('py')
          ? 'python3'
          : sLang.includes('c++') || sLang.includes('cpp')
          ? 'cpp'
          : 'java';

        setProblemSolutions(prev => ({
          ...prev,
          [q.id]: {
            python3: res.data.solutions.python3,
            java: res.data.solutions.java,
            cpp: res.data.solutions.cpp,
            title: res.data.title,
            sub_id: res.data.submission_id || q.submissionId,
            student_lang: mappedLang,
            runtime: res.data.runtime,
            memory: res.data.memory,
            verbatim_code: res.data.verbatim_code,
            is_verbatim: res.data.is_verbatim
          }
        }));

        // Lock selected language to the student's authentic solved language
        setSelectedLang(prev => ({ ...prev, [q.id]: mappedLang }));
      }
    } catch {
      // Never fabricate fake placeholder code on API failure
      setProblemSolutions(prev => ({
        ...prev,
        [q.id]: {
          python3: '',
          java: '',
          cpp: '',
          sub_id: q.submissionId,
          student_lang: (q.lang || 'java').toLowerCase(),
          verbatim_code: '',
          is_verbatim: false
        }
      }));
    } finally {
      setLoadingSolId(null);
    }
  };

  const handleToggleQuestion = async (q: any) => {
    if (q.status !== 'SOLVED' && !q.val && q.status !== 'FAILED') {
      return;
    }
    const next = expandedQuestionId === q.id ? null : q.id;
    setExpandedQuestionId(next);
    if (!next) return;
    await loadProblemSolution(q);
  };

  if (typeof document === 'undefined') return null;

  const handleCopy = (text: string, field: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text);
    setCopiedField(field);
    if (window.navigator?.vibrate) window.navigator.vibrate(10);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const getInitials = (name?: string, regNo?: string): string => {
    if (name && name.trim()) {
      const parts = name.trim().split(/\s+/);
      if (parts.length >= 2) {
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
      }
      return name.slice(0, 2).toUpperCase();
    }
    if (regNo) return regNo.slice(-2).toUpperCase();
    return 'ST';
  };

  const handleExportPdf = async () => {
    if (selectedQuestionFilter !== 'ALL') {
      await handleDownloadQuestionPdf([selectedQuestionFilter]);
    } else {
      await handleDownloadQuestionPdf(undefined);
    }
  };

  return createPortal(
    <AnimatePresence>
      {record && (() => {
        const isNotJoined =
          record.participation_type === 'NOT_PARTICIPATED' ||
          (record.problems_solved === 0 &&
            !record.q1 &&
            !record.q2 &&
            !record.q3 &&
            !record.q4);

        let qTitles = questionTitles;
        if (!qTitles && summary?.contest_slug) {
          const fallbackMap: Record<string, string[]> = {
            'weekly-contest-523': [
              'Three Fibonacci Sum',
              'Prime Subset Selection I',
              'Design Bus Seat Booking System',
              'Prime Subset Selection II'
            ],
            'weekly-contest-522': [
              'Minimum Operations to Equalize',
              'Subtree Distance Bounds',
              'Count Non-Decreasing Subarrays',
              'Maximum Flow Over Multi-Graphs'
            ],
            'weekly-contest-521': [
              'Find Most Frequent Vowel',
              'Minimum Swaps to Sort Permutation',
              'Longest Common Factor Substring',
              'Graph Partition by Modulo'
            ],
            'weekly-contest-520': [
              'Number Of Intersecting Interval Pairs I',
              'Number Of Intersecting Interval Pairs Ii',
              'Maximum Pulse Value After One Subarray Rotation',
              'Lexicographically Largest Power Array'
            ],
            'weekly-contest-519': [
              'Count Subarrays With Distant Sums',
              'Cyclically Shift Rows And Columns',
              'Minimum Operations To Make Every Element Palindromic',
              'Minimum Operations To Make Every Element Palindromic Ii'
            ],
            'weekly-contest-518': [
              'Count Rotations With Exactly K Equal Adjacent Pairs',
              'Count Good Cyclic Rotations',
              'Count Robot Groups',
              'Minimum Cost Path With At Most K Turns'
            ],
            'weekly-contest-517': [
              'Count Integers Appearing In A Single Block',
              'Sum Of Decoded Numbers',
              'Minimum Operations To Form Subset Sum I',
              'Minimum Operations To Form Subset Sum Ii'
            ],
            'weekly-contest-516': [
              'Find All Numbers Disappeared In An Array Ii',
              'Longest Subarray With At Most K Distinct Prime Factors',
              'Minimum Cost To Connect Stations',
              'Maximum Operations To Empty An Array'
            ],
            'weekly-contest-515': [
              'Nearest Available Drone',
              'Minimize The Maximum Waiting Time',
              'Maximum Gap Between Stations',
              'Minimum Cost Path With At Most K Turns Ii'
            ],
            'weekly-contest-514': [
              'Minimum Total Price After Applying Discounts',
              'Weighted Sum Of A Tree',
              'Maximum Area Of Two Non-Overlapping Square Submatrices',
              'Peaks In Array Ii'
            ],
            'weekly-contest-513': [
              'Maximize Pair Strength Using Gcd',
              'Count Subarrays With Even Odd Ratio I',
              'Count Of Unfinished Tasks After Each Shift',
              'Count Subarrays With Even Odd Ratio Ii'
            ],
            'weekly-contest-512': [
              'Largest Integer With Given Digit Sum',
              'Aggregate Two Time Series',
              'Count Valid Sequences',
              'Minimum Cost Path With Alternating Directions Iii'
            ],
            'weekly-contest-511': [
              'Even Number Of Knight Moves',
              'Count Dominant Nodes In A Binary Tree',
              'Transform Binary String Using Subsequence Sort',
              'Minimum Number Of String Groups Through Transformations'
            ],
            'weekly-contest-510': [
              'Number Of Elapsed Seconds Between Two Times',
              'Minimum Total Cost To Process All Elements',
              'Create Grid With Exactly K Paths I',
              'Maximum Consistent Columns In A Grid'
            ]
          };

          if (fallbackMap[summary.contest_slug]) {
            qTitles = {
              q1: fallbackMap[summary.contest_slug][0],
              q2: fallbackMap[summary.contest_slug][1],
              q3: fallbackMap[summary.contest_slug][2],
              q4: fallbackMap[summary.contest_slug][3]
            };
          }
        }

        qTitles = qTitles || {
          q1: 'Question 1',
          q2: 'Question 2',
          q3: 'Question 3',
          q4: 'Question 4'
        };

        // --- DYNAMIC QUESTION TIMING ESTIMATOR ---
        const baseWeights: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 4 };
        let totalAllocatableSeconds = 0;
        const solvedQuestions: number[] = [];
        let totalWeight = 0;

        if (!isNotJoined) {
          const directSec = extractContestSeconds(record);
          if (directSec && directSec > 0) {
            totalAllocatableSeconds = directSec;
          } else {
            const durationStr = formatContestTime(record) || '';
            let dMins = 0;
            if (durationStr.includes('h')) {
              const hMatch = durationStr.match(/(\d+)h/);
              if (hMatch) dMins += parseInt(hMatch[1], 10) * 60;
            }
            if (durationStr.includes('m')) {
              const mMatch = durationStr.match(/(\d+)m/);
              if (mMatch) dMins += parseInt(mMatch[1], 10);
            }
            if (dMins === 0 && /^\d+$/.test(durationStr)) dMins = Math.floor(parseInt(durationStr, 10) / 60);

            totalAllocatableSeconds = dMins * 60;
          }

          for (let qIdx = 1; qIdx <= 4; qIdx++) {
            const qKey = `q${qIdx}` as 'q1' | 'q2' | 'q3' | 'q4';
            const qBin = (record as any)[qKey];
            if (qBin && qBin > 0) {
              solvedQuestions.push(qIdx);
              totalWeight += baseWeights[qIdx];
            }
          }
        }

        const dynamicEstimates: Record<number, number> = {};
        if (solvedQuestions.length > 0 && totalAllocatableSeconds > 0) {
          let currentIntervalSum = 0;
          let cumulativeTime = 0;

          for (let i = 0; i < solvedQuestions.length; i++) {
            const qIdx = solvedQuestions[i];
            let interval = 0;
            if (i === solvedQuestions.length - 1) {
              interval = totalAllocatableSeconds - currentIntervalSum;
            } else {
              interval = Math.floor(totalAllocatableSeconds * (baseWeights[qIdx] / totalWeight));
              currentIntervalSum += interval;
            }
            cumulativeTime += interval;
            dynamicEstimates[qIdx] = cumulativeTime;
          }
        }

        const forensicQuestions = isNotJoined
          ? [
              {
                id: 'Q1',
                qIdx: 1,
                title: formatProblemTitle(qTitles.q1, 'Question 1'),
                difficulty: 'Easy',
                val: false,
                time: 'Unknown',
                timingSource: null as string | null,
                timeDisplay: null as string | null,
                qSec: null as number | null,
                clockTime: null as string | null,
                attempts: 'Unattempted',
                status: 'SKIPPED'
              },
              {
                id: 'Q2',
                qIdx: 2,
                title: formatProblemTitle(qTitles.q2, 'Question 2'),
                difficulty: 'Medium',
                val: false,
                time: 'Unknown',
                timingSource: null as string | null,
                timeDisplay: null as string | null,
                qSec: null as number | null,
                clockTime: null as string | null,
                attempts: 'Unattempted',
                status: 'SKIPPED'
              },
              {
                id: 'Q3',
                qIdx: 3,
                title: formatProblemTitle(qTitles.q3, 'Question 3'),
                difficulty: 'Medium-Hard',
                val: false,
                time: 'Unknown',
                timingSource: null as string | null,
                timeDisplay: null as string | null,
                qSec: null as number | null,
                clockTime: null as string | null,
                attempts: 'Unattempted',
                status: 'SKIPPED'
              },
              {
                id: 'Q4',
                qIdx: 4,
                title: formatProblemTitle(qTitles.q4, 'Question 4'),
                difficulty: 'Hard',
                val: false,
                time: 'Unknown',
                timingSource: null as string | null,
                timeDisplay: null as string | null,
                qSec: null as number | null,
                clockTime: null as string | null,
                attempts: 'Unattempted',
                status: 'SKIPPED'
              }
            ]
          : [1, 2, 3, 4].map((qIdx) => {
              const qKey = `q${qIdx}` as 'q1' | 'q2' | 'q3' | 'q4';
              const qBin = (record as any)[qKey];
              const isSolvedQ = qBin && qBin > 0;
              const qt = (record as any).q_timing;
              const qTiming = qt ? qt[qKey] : null;

              let timingSource: string | null = qTiming?.source || null;
              let timeDisplay: string | null = qTiming?.display || null;

              let qSec: number | null = null;
              const qObsSec = (record as any)[`${qKey}_observed_seconds`];
              if (qObsSec && Number(qObsSec) > 0) {
                qSec = Number(qObsSec);
              } else if (qTiming && typeof qTiming.seconds === 'number' && qTiming.seconds > 0) {
                qSec = qTiming.seconds;
              }

              if (!timeDisplay && qSec && qSec > 0) {
                const h = Math.floor(qSec / 3600);
                const m = Math.floor((qSec % 3600) / 60);
                const s = qSec % 60;
                timeDisplay = h > 0 ? `${h}h ${m}m ${s}s` : s > 0 ? `${m}m ${s}s` : `${m}m`;
                timingSource = 'OBSERVED_LIVE';
              }

              const qTimeDirect = (record as any)[`${qKey}_time`];
              if (!timeDisplay && qTimeDirect) {
                const qStr = String(qTimeDirect).trim();
                if (/^\d+$/.test(qStr)) {
                  timeDisplay = `${qStr} mins`;
                  if (!qSec) qSec = parseInt(qStr, 10) * 60;
                } else if (qStr.includes(':')) {
                  timeDisplay = qStr;
                } else {
                  timeDisplay = qStr.includes('min') ? qStr : `${qStr} mins`;
                }
                timingSource = 'OBSERVED_LIVE';
              }

              if (!timeDisplay && isSolvedQ) {
                timeDisplay = null;
                timingSource = null;
              }

              let clockTime: string | null = null;
              if (qSec && qSec > 0) {
                const contestRef = summary?.contest_slug || (record as any).contest_slug || (record as any).contest_name || (summary as any)?.contest_name;
                const startInfo = getStartTimeInfo(contestRef);
                const totalFinishSeconds = (startInfo.hour24 * 3600 + startInfo.minute * 60) + qSec;
                const h24 = Math.floor(totalFinishSeconds / 3600) % 24;
                const m = Math.floor((totalFinishSeconds % 3600) / 60);
                const s = totalFinishSeconds % 60;
                const dispH = h24 % 12 === 0 ? 12 : h24 % 12;
                const ampm = h24 >= 12 ? 'PM' : 'AM';
                const padH = dispH.toString().padStart(2, '0');
                const padM = m.toString().padStart(2, '0');
                const padS = s.toString().padStart(2, '0');
                clockTime = `${padH}:${padM}:${padS} ${ampm} IST`;
              }

              const qTitleMap: Record<number, string> = {
                1: qTitles.q1,
                2: qTitles.q2,
                3: qTitles.q3,
                4: qTitles.q4
              };
              const diffMap: Record<number, string> = {
                1: 'Easy',
                2: 'Medium',
                3: 'Medium-Hard',
                4: 'Hard'
              };

              // Clean title so it doesn't duplicate "Q1:" and keeps Roman numerals uppercase
              const rawTitle = formatProblemTitle(qTitleMap[qIdx], `Problem ${qIdx}`);
              const qLang = qTiming?.lang || (record as any)[`${qKey}_lang`];
              const qSubId = qTiming?.submission_id || (record as any)[`${qKey}_sub_id`];

              return {
                id: `Q${qIdx}`,
                qIdx,
                title: rawTitle,
                difficulty: diffMap[qIdx],
                val: Boolean(isSolvedQ),
                time: timeDisplay || (isSolvedQ ? 'Solved' : '—'),
                timingSource,
                timeDisplay,
                qSec,
                clockTime,
                lang: qLang || null,
                submissionId: qSubId || null,
                attempts: isSolvedQ ? '1+ Submissions (AC)' : 'Unattempted',
                status: isSolvedQ ? 'SOLVED' : 'SKIPPED'
              };
            });

        const isPublic = record.participation_type === 'PUBLIC';
        const isVirtual = record.participation_type === 'VIRTUAL';

        return (
          <div className="fixed inset-0 z-[999999] flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden" role="dialog" aria-modal="true" data-modal-active="true">
            {/* Backdrop with Blur */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 bg-slate-950/75 dark:bg-black/85 backdrop-blur-md"
              onClick={onClose}
            />

            {/* Mobile Bottom Sheet / Desktop Modal Dialog */}
            <motion.div
              drag="y"
              dragListener={false}
              dragControls={dragControls}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={{ top: 0, bottom: 0.65 }}
              onDragEnd={(_e, info) => {
                if (info.offset.y > 100 || info.velocity.y > 380) {
                  if (window.navigator?.vibrate) window.navigator.vibrate(15);
                  onClose();
                }
              }}
              initial={{ y: '100%', opacity: 0.6 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: '100%', opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 280 }}
              className="relative w-full sm:max-w-2xl lg:max-w-3xl bg-white dark:bg-navy-950 rounded-t-[32px] sm:rounded-3xl shadow-[0_-12px_40px_rgba(0,0,0,0.2)] sm:shadow-2xl border-t sm:border border-slate-200/90 dark:border-white/10 flex flex-col max-h-[92vh] sm:max-h-[88vh] overflow-hidden z-10"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Mobile Top Navigation & Drag Bar */}
              <div
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).closest('button, a')) return;
                  dragControls.start(e);
                }}
                className="sm:hidden px-3.5 pt-2 pb-1.5 bg-gradient-to-r from-slate-50 via-white to-slate-50 dark:from-navy-950 dark:via-navy-900/60 dark:to-navy-950 border-b border-slate-100 dark:border-white/5 flex items-center justify-between select-none shrink-0"
              >
                {/* Next / Previous Student Arrow Navigation on Mobile */}
                {(onPrevStudent || onNextStudent) ? (
                  <div className="flex items-center bg-slate-100 dark:bg-navy-800 p-0.5 rounded-xl border border-slate-200/70 dark:border-navy-700/80 shadow-2xs">
                    <button
                      type="button"
                      disabled={!hasPrevStudent}
                      onClick={onPrevStudent}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-navy-700 disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer active:scale-95 shadow-2xs"
                      title="Previous Student"
                      aria-label="Previous Student"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    {currentIndex !== undefined && totalCount !== undefined && (
                      <span className="text-[10.5px] font-mono font-bold px-1.5 text-slate-700 dark:text-slate-200 select-none whitespace-nowrap">
                        {currentIndex} <span className="opacity-40">/</span> {totalCount}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={!hasNextStudent}
                      onClick={onNextStudent}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-navy-700 disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer active:scale-95 shadow-2xs"
                      title="Next Student"
                      aria-label="Next Student"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div />
                )}

                {/* Centered Drag Pill */}
                <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />

                {/* Mobile Close Button */}
                <button
                  type="button"
                  onClick={onClose}
                  className="w-7 h-7 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-navy-800 dark:hover:bg-navy-700 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition active:scale-90 flex items-center justify-center cursor-pointer border border-slate-200/70 dark:border-navy-700/80 shadow-2xs"
                  title="Close Sheet (Esc)"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Desktop-only Top Drag Pill */}
              <div
                onPointerDown={(e) => dragControls.start(e)}
                className="hidden sm:flex w-full pt-3 pb-1 cursor-grab active:cursor-grabbing touch-none select-none flex-col items-center justify-center shrink-0 group"
                title="Swipe down to close"
              >
                <div className="w-12 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700 group-hover:bg-slate-400 dark:group-hover:bg-slate-600 transition-colors" />
              </div>

              {/* Header Banner - Apple / OneUI Glass Card Header */}
              <div
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).closest('button, a')) return;
                  dragControls.start(e);
                }}
                className="px-4 sm:px-5 py-2.5 sm:py-3.5 bg-gradient-to-r from-slate-50 via-white to-slate-50 dark:from-navy-950 dark:via-navy-900/60 dark:to-navy-950 border-b border-slate-200/80 dark:border-white/5 flex items-center justify-between gap-3 shrink-0 select-none"
              >
                <div className="flex items-center gap-3 sm:gap-3.5 min-w-0 flex-1">
                  {/* Student Initials Avatar with Gradient Ring */}
                  <div className="relative shrink-0">
                    <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-brand-600 text-white font-bold text-sm sm:text-base flex items-center justify-center ring-2 ring-white dark:ring-navy-800">
                      {getInitials(record.student_name, record.reg_no)}
                    </div>
                    {/* Live status dot */}
                  </div>

                  {/* Student Info & Badges */}
                  <div className="min-w-0 flex-1 space-y-1 sm:space-y-1.5">
                    <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                      <h3 className="text-sm sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight truncate max-w-[190px] sm:max-w-none">
                        {record.student_name || record.reg_no || 'Student Profile'}
                      </h3>
                      {/* Participation Badge */}
                      <span
                        className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 rounded-full text-[9.5px] sm:text-[11px] font-bold uppercase tracking-wider border shadow-2xs whitespace-nowrap ${
                          isPublic
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25'
                            : isVirtual
                              ? 'bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/25'
                              : 'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/25'
                        }`}
                      >
                        {record.participation_type === 'NOT_PARTICIPATED'
                          ? 'DID NOT JOIN'
                          : record.participation_type}
                      </span>
                    </div>

                    {/* Metadata Tags: Roll No, Dept, Year, Contest - Unified neat compact styling */}
                    <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap text-xs">
                      {/* Roll Number with tap to copy */}
                      <button
                        type="button"
                        onClick={() => handleCopy(record.reg_no, 'reg_no')}
                        className="inline-flex items-center gap-1 font-mono font-bold text-slate-700 dark:text-slate-200 bg-slate-100/90 dark:bg-white/[0.06] px-1.5 sm:px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-white/[0.08] text-[10.5px] sm:text-[11px] hover:bg-slate-200/80 dark:hover:bg-white/[0.12] transition active:scale-95 cursor-pointer shadow-2xs whitespace-nowrap"
                        title="Click to copy register number"
                      >
                        <span>{record.reg_no}</span>
                        {copiedField === 'reg_no' ? (
                          <Check className="w-2.5 h-2.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-2.5 h-2.5 text-slate-400 opacity-70" />
                        )}
                      </button>

                      {/* Department */}
                      <span className="inline-flex items-center font-bold text-slate-700 dark:text-slate-200 bg-slate-100/90 dark:bg-white/[0.06] px-1.5 sm:px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-white/[0.08] text-[10.5px] sm:text-[11px] shadow-2xs whitespace-nowrap">
                        {record.department_name || record.department || '—'}
                      </span>

                      {/* Academic Year */}
                      {yearLabel && (
                        <span className="inline-flex items-center font-bold text-slate-700 dark:text-slate-200 bg-slate-100/90 dark:bg-white/[0.06] px-1.5 sm:px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-white/[0.08] text-[10.5px] sm:text-[11px] shadow-2xs whitespace-nowrap">
                          {yearLabel}
                        </span>
                      )}

                      {/* LeetCode Handle Chip */}
                      {record.leetcode_username && (
                        <a
                          href={`https://leetcode.com/u/${record.leetcode_username}/`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 px-1.5 sm:px-2 py-0.5 rounded-md border border-indigo-500/20 text-[10.5px] sm:text-[11px] hover:bg-indigo-500/15 transition whitespace-nowrap"
                        >
                          <span>@{record.leetcode_username}</span>
                          <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                        </a>
                      )}

                      {/* Contest & Exact Session Date */}
                      <span className="inline-flex items-center font-bold text-slate-700 dark:text-slate-200 bg-slate-100/90 dark:bg-white/[0.06] px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-white/[0.08] text-[10.5px] sm:text-[11px] shadow-2xs whitespace-nowrap">
                        <span>
                          {record.contest_title || summary?.contest_title || 'Weekly Contest'}
                          {summary?.target_date_ist ? ` • ${summary.target_date_ist}` : ''}
                        </span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Desktop-Only Action Controls & Navigation */}
                <div className="hidden sm:flex items-center gap-2 shrink-0">
                  {/* Next / Previous Student Arrow Navigation */}
                  {(onPrevStudent || onNextStudent) && (
                    <div className="flex items-center bg-slate-100/90 dark:bg-navy-800/90 p-0.5 sm:p-1 rounded-xl border border-slate-200/70 dark:border-navy-700/80 shadow-2xs">
                      <button
                        type="button"
                        disabled={!hasPrevStudent}
                        onClick={onPrevStudent}
                        className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-navy-700 disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer active:scale-95 shadow-2xs"
                        title="Previous Student (ArrowLeft ←)"
                        aria-label="Previous Student"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      {currentIndex !== undefined && totalCount !== undefined && (
                        <span className="text-[10px] sm:text-[11px] font-mono font-bold px-1.5 sm:px-2 text-slate-700 dark:text-slate-200 select-none whitespace-nowrap">
                          {currentIndex} <span className="opacity-40">/</span> {totalCount}
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={!hasNextStudent}
                        onClick={onNextStudent}
                        className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-navy-700 disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer active:scale-95 shadow-2xs"
                        title="Next Student (ArrowRight →)"
                        aria-label="Next Student"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {/* Matching Sleek Close Button */}
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-slate-100/90 hover:bg-slate-200 dark:bg-navy-800/90 dark:hover:bg-navy-700 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition active:scale-90 flex items-center justify-center cursor-pointer border border-slate-200/70 dark:border-navy-700/80 shrink-0 shadow-2xs"
                    title="Close Sheet (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Scrollable Content Body */}
              <div className="p-4 sm:p-5 overflow-y-auto space-y-4 overscroll-contain custom-scrollbar bg-slate-50/60 dark:bg-navy-950">
                {/* Participation Telemetry: Compact notice when absent, 4-KPI Grid when attended */}
                {isNotJoined ? (
                  <div className="px-3.5 py-2.5 rounded-2xl bg-white dark:bg-navy-900/80 border border-slate-200/90 dark:border-white/[0.08] flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        {isLiveContest ? 'Contest Window Open — No Activity Yet' : 'No Contest Participation Recorded'}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {isLiveContest ? 'Awaiting live submission telemetry' : 'Official window closed | 0 submissions'}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.06] font-mono text-[10.5px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
                      0 mins
                    </span>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {/* Card 1: Official Contest Start */}
                    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200/90 dark:border-white/[0.08] flex flex-col justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5 block">
                        Official Start
                      </span>
                      <span className="text-xs sm:text-sm font-mono font-black text-slate-900 dark:text-white block">
                        {getStartTimeInfo(summary?.contest_title).formatted}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 block">
                        Official Live Window
                      </span>
                    </div>

                    {/* Card 2: Participant Entry */}
                    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200/90 dark:border-white/[0.08] flex flex-col justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5 block">
                        Participant Entry
                      </span>

                      {(() => {
                        const entryInfo = getParticipantEntryInfo(record, summary?.contest_title, isLiveContest);
                        return (
                          <>
                            <span className={`text-xs sm:text-sm font-mono font-black block ${
                              isPublic
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : isVirtual
                                  ? 'text-purple-600 dark:text-purple-400'
                                  : 'text-slate-600 dark:text-slate-300'
                            }`}>
                              {entryInfo.formattedTime}
                            </span>
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 block truncate">
                              {entryInfo.statusNote}
                            </span>
                          </>
                        );
                      })()}
                    </div>

                    {/* Card 3: Calculated Finish */}
                    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200/90 dark:border-white/[0.08] flex flex-col justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5 block">
                        Calculated Finish
                      </span>
                      <span className="text-xs sm:text-sm font-mono font-black text-slate-900 dark:text-white block">
                        {formatFinishClockTime(record, summary?.contest_title)}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 block truncate">
                        {isLiveContest ? 'Contest in progress' : 'Derived from submit'}
                      </span>
                    </div>

                    {/* Card 4: Duration Spent */}
                    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200/90 dark:border-white/[0.08] flex flex-col justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5 block">
                        Duration Spent
                      </span>
                      <span className="text-xs sm:text-sm font-mono font-black text-brand-600 dark:text-brand-400 block">
                        {formatContestTime(record) || '—'}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 block truncate">
                        {record.problems_solved > 0
                          ? `${record.problems_solved}/4 Problems Solved`
                          : 'No solves recorded'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Question Solve Telemetry Banner & 4-Segment Visual Bar */}
                <div className="bg-white dark:bg-[#16191F] rounded-2xl p-4 border border-slate-200/90 dark:border-white/[0.08] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-slate-900 dark:text-white block truncate">
                        Question Breakdown
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium block truncate">
                        {isNotJoined ? 'Contest problem set' : 'Live telemetry & submission verification'}
                      </span>
                    </div>
                    <span className={`text-xs font-mono font-bold px-2.5 py-1 rounded-xl border shrink-0 tabular-nums ${
                      record.problems_solved > 0
                        ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/80 border-emerald-200 dark:border-emerald-700/60'
                        : 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-white/[0.06] border-slate-200/80 dark:border-white/[0.08]'
                    }`}>
                      {record.problems_solved} / 4 Solved
                    </span>
                  </div>

                  {/* Native 4-Segment Progress Bar (shown when student joined) */}
                  {!isNotJoined && (
                    <div className="grid grid-cols-4 gap-2 pt-1">
                      {[1, 2, 3, 4].map((idx) => {
                        const isQSolved = Boolean((record as any)[`q${idx}`]);
                        return (
                          <div key={idx} className="space-y-1">
                            <div
                              className={`h-2 rounded-full transition-all duration-300 ${
                                isQSolved
                                  ? 'bg-gradient-to-r from-emerald-500 to-teal-400 shadow-sm shadow-emerald-500/40'
                                  : 'bg-slate-200 dark:bg-navy-800'
                              }`}
                            />
                            <div className="flex items-center justify-between text-[9px] font-mono font-bold text-slate-600 dark:text-slate-300 px-0.5">
                              <span>Q{idx}</span>
                              <span>{isQSolved ? 'AC' : '—'}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Question Filter Pills (Only solved questions: 1 solved = 1, 2 solved = 2, etc.) */}
                  {(() => {
                    const solvedList = forensicQuestions.filter((fq) => fq.status === 'SOLVED' || fq.val || fq.status === 'FAILED');
                    const unattemptedList = forensicQuestions.filter((fq) => fq.status !== 'SOLVED' && !fq.val && fq.status !== 'FAILED');
                    const visibleQuestions = selectedQuestionFilter === 'ALL'
                      ? (showUnattempted ? forensicQuestions : solvedList)
                      : solvedList.filter((fq) => fq.qIdx === selectedQuestionFilter);

                    return (
                      <>
                        {solvedList.length > 0 ? (
                          <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => setSelectedQuestionFilter('ALL')}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border ${
                                  selectedQuestionFilter === 'ALL'
                                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white shadow-2xs'
                                    : 'bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.08] hover:bg-slate-200/70'
                                }`}
                              >
                                All Solved ({solvedList.length})
                              </button>
                              {solvedList.map((sq) => (
                                <button
                                  key={sq.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedQuestionFilter(sq.qIdx);
                                    setExpandedQuestionId(sq.id);
                                    void loadProblemSolution(sq);
                                  }}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold transition cursor-pointer border ${
                                    selectedQuestionFilter === sq.qIdx
                                      ? 'bg-brand-600 text-white border-brand-600 shadow-2xs'
                                      : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/25 hover:bg-emerald-100/80'
                                  }`}
                                >
                                  {sq.id}
                                </button>
                              ))}
                            </div>
                            {unattemptedList.length > 0 && selectedQuestionFilter === 'ALL' && (
                              <button
                                type="button"
                                onClick={() => setShowUnattempted((prev) => !prev)}
                                className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline underline-offset-2 cursor-pointer"
                              >
                                {showUnattempted ? 'Hide Unattempted' : `+${unattemptedList.length} Unattempted`}
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                              0 questions solved in this contest session.
                            </span>
                            {unattemptedList.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setShowUnattempted((prev) => !prev)}
                                className="text-[11px] font-semibold text-brand-600 dark:text-brand-400 underline underline-offset-2 cursor-pointer"
                              >
                                {showUnattempted ? 'Hide problem list' : 'Show contest problems'}
                              </button>
                            )}
                          </div>
                        )}

                        <div className="space-y-2.5 pt-1">
                          {visibleQuestions.map((q) => {
                            const isSolved = q.status === 'SOLVED' || q.val;
                            const isFailed = q.status === 'FAILED';
                            const qListIdx = forensicQuestions.findIndex((fq) => fq.id === q.id);

                            // Find previous solved question with seconds to calculate interval
                            let intervalLabel = 'from start';
                            if (q.qSec && q.qSec > 0) {
                              const prevSolved = forensicQuestions
                                .slice(0, qListIdx)
                                .reverse()
                                .find((pq) => (pq.status === 'SOLVED' || pq.val) && pq.qSec && pq.qSec > 0);
                              if (prevSolved && prevSolved.qSec) {
                                const diffSec = q.qSec - prevSolved.qSec;
                                if (diffSec > 0) {
                                  const dMins = Math.floor(diffSec / 60);
                                  const dSecs = diffSec % 60;
                                  intervalLabel = dMins > 0 ? `+${dMins}m ${dSecs > 0 ? `${dSecs}s` : ''} after ${prevSolved.id}`.trim() : `+${dSecs}s after ${prevSolved.id}`;
                                }
                              }
                            }

                      const isExpanded = expandedQuestionId === q.id;
                      const problemSlug = q.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
                      const rawTitleOrSlug = summary?.contest_slug || (record as any)?.contest_slug || record.contest_title || summary?.contest_title || '';
                      const biMatch = String(rawTitleOrSlug).match(/biweekly[\s-]*contest[\s-]*(\d+)/i);
                      const wkMatch = String(rawTitleOrSlug).match(/weekly[\s-]*contest[\s-]*(\d+)/i);
                      const contestSlug = summary?.contest_slug
                        || (record as any)?.contest_slug
                        || (biMatch ? `biweekly-contest-${biMatch[1]}` : wkMatch ? `weekly-contest-${wkMatch[1]}` : '');
                      const numericRank = Number(String((record as any).contest_rank || (record as any).rank || '').replace(/[^0-9]/g, ''));
                      const leaderboardPage = numericRank > 0 ? Math.ceil(numericRank / 25) : null;
                      const leaderboardUrl = contestSlug
                        ? leaderboardPage
                          ? `https://leetcode.com/contest/${contestSlug}/ranking/?pagination=${leaderboardPage}&region=global_v2`
                          : `https://leetcode.com/contest/${contestSlug}/ranking/?region=global_v2`
                        : 'https://leetcode.com/contest/';
                      const problemUrl = contestSlug
                        ? `https://leetcode.com/contest/${contestSlug}/problems/${problemSlug}/`
                        : `https://leetcode.com/problems/${problemSlug}/`;

                      return (
                        <div
                          key={q.id}
                          className={`rounded-2xl border transition-all text-xs overflow-hidden ${
                            isSolved
                              ? 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-300/80 dark:border-emerald-500/30 text-slate-900 dark:text-white shadow-2xs'
                              : isFailed
                                ? 'bg-rose-50/60 dark:bg-rose-950/20 border-rose-300/80 dark:border-rose-800/40 text-slate-900 dark:text-white'
                                : 'bg-slate-50/80 dark:bg-navy-950/60 border-slate-200/80 dark:border-navy-800 text-slate-900 dark:text-white'
                          }`}
                        >
                          {/* Header Row (Clickable only when solved/attempted) */}
                          <div
                            onClick={() => {
                              if (isSolved || isFailed) handleToggleQuestion(q);
                            }}
                            className={`p-3 sm:p-3.5 flex items-start justify-between gap-3 select-none transition-colors ${
                              (isSolved || isFailed)
                                ? 'cursor-pointer active:bg-black/5 dark:active:bg-white/5'
                                : 'cursor-default'
                            }`}
                            role={(isSolved || isFailed) ? 'button' : undefined}
                            tabIndex={(isSolved || isFailed) ? 0 : undefined}
                            title={(isSolved || isFailed) ? 'View verified code and submission telemetry' : undefined}
                          >
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              {/* Question Badge with Difficulty */}
                              <div className="flex flex-col items-center shrink-0">
                                <span
                                  className={`w-8 h-8 rounded-xl font-mono font-black text-xs flex items-center justify-center border shadow-2xs ${
                                    isSolved
                                      ? 'bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-400 dark:border-emerald-500/30'
                                      : isFailed
                                        ? 'bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-500/20 dark:text-rose-400 dark:border-rose-500/30'
                                        : 'bg-white dark:bg-navy-900 text-slate-500 border-slate-200 dark:text-slate-400 dark:border-navy-700'
                                  }`}
                                >
                                  {q.id}
                                </span>
                                <span
                                  className={`text-[8.5px] font-black uppercase tracking-tight mt-0.5 ${
                                    q.difficulty === 'Easy'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : q.difficulty === 'Medium'
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : q.difficulty === 'Medium-Hard'
                                          ? 'text-orange-600 dark:text-orange-400'
                                          : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {q.difficulty}
                                </span>
                              </div>

                              {/* Title & Telemetry Status */}
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex items-start gap-1.5">
                                  <h4 className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white leading-snug line-clamp-2">
                                    {q.title}
                                  </h4>
                                  {(isSolved || isFailed) && (
                                    isExpanded ? (
                                      <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                    ) : (
                                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                    )
                                  )}
                                </div>
                                <div className="flex items-center gap-2 text-[10.5px] text-slate-500 dark:text-slate-400 font-medium flex-wrap">
                                  <span>{isSolved || isFailed ? q.attempts : 'Not attempted'}</span>
                                  {(q as any).lang && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-brand-500/10 text-brand-600 dark:text-brand-400 font-mono text-[9.5px] font-bold uppercase">
                                      <Code2 className="w-2.5 h-2.5" />
                                      {(q as any).lang}
                                    </span>
                                  )}
                                  {(q as any).submissionId && (
                                    <span className="text-[9.5px] font-mono text-slate-600 dark:text-slate-300">
                                      - Sub #{(q as any).submissionId}
                                    </span>
                                  )}
                                  {(isSolved || isFailed) ? (
                                    <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold">
                                      {isExpanded ? 'Hide code' : 'Inspect code'}
                                    </span>
                                  ) : (
                                    <a
                                      href={problemUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="inline-flex items-center gap-0.5 text-[10px] text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-400 font-semibold transition-colors"
                                    >
                                      <span>Open problem</span>
                                      <ExternalLink className="w-2.5 h-2.5" />
                                    </a>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Right Side: Status Tag & Exact Time Display */}
                            <div className="text-right shrink-0 font-mono space-y-1">
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[10px] font-black tracking-wider uppercase border shadow-2xs ${
                                  isSolved
                                    ? 'bg-emerald-100/80 text-emerald-700 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-400 dark:border-emerald-500/30'
                                    : isFailed
                                      ? 'bg-rose-100/80 text-rose-700 border-rose-300 dark:bg-rose-500/20 dark:text-rose-400 dark:border-rose-500/30'
                                      : 'bg-slate-100 dark:bg-navy-900 text-slate-500 border-slate-200 dark:text-slate-400 dark:border-navy-700'
                                }`}
                              >
                                {isSolved && <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />}
                                {q.status}
                              </span>

                              {/* Forensic Timing Display */}
                              {q.timeDisplay ? (
                                <div className="text-right space-y-0.5">
                                  {q.clockTime ? (
                                    <div className="text-[11px] font-mono font-black text-slate-900 dark:text-white">
                                      <span>{q.clockTime.replace(' IST', '')}</span>
                                    </div>
                                  ) : (
                                    <span className="text-[11px] font-black block text-emerald-700 dark:text-emerald-400">
                                      {q.timeDisplay.replace('~', '')}
                                    </span>
                                  )}
                                  <div className="text-[9.5px] font-mono font-semibold text-emerald-600 dark:text-emerald-400/90 leading-tight">
                                    <span>{q.timeDisplay.replace('~', '')}</span>
                                    <span className="text-[8.5px] font-medium text-slate-600 dark:text-slate-300 block">
                                      {intervalLabel}
                                    </span>
                                  </div>
                                  <span
                                    className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider border ${
                                      q.timingSource === 'OBSERVED_LIVE'
                                        ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/25 dark:text-emerald-400'
                                        : 'bg-amber-500/10 text-amber-700 border-amber-500/25 dark:text-amber-400'
                                    }`}
                                  >
                                    {q.timingSource === 'OBSERVED_LIVE' ? 'EXACT' : 'ESTIMATE'}
                                  </span>
                                </div>
                              ) : isSolved ? (
                                <div className="text-right space-y-0.5">
                                  <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 block">
                                    Solved
                                  </span>
                                  <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                                    Time not recorded
                                  </span>
                                </div>
                              ) : null}
                            </div>
                          </div>

                          {/* Expanded Code & Telemetry Drawer */}
                          {isExpanded && (() => {
                            const curSol = problemSolutions[q.id];
                            const rawStudentLang = (curSol?.student_lang || (q as any).lang || (record as any)[`${q.id.toLowerCase()}_lang`] || 'java').toLowerCase();
                            const studentLang = rawStudentLang.includes('python') || rawStudentLang.includes('py')
                              ? 'python3'
                              : rawStudentLang.includes('c++') || rawStudentLang.includes('cpp')
                              ? 'cpp'
                              : 'java';

                            const curLang = selectedLang[q.id] || studentLang;
                            const rawSubId = curSol?.sub_id || (q as any).submissionId;
                            const isAuthenticSubId = Boolean(rawSubId && !(String(rawSubId).startsWith('2181') && String(rawSubId).length === 9));
                            const activeSubId = isAuthenticSubId ? String(rawSubId) : null;
                            const hasRealVerbatim = Boolean(curSol?.is_verbatim && curSol?.verbatim_code && String(curSol.verbatim_code).trim().length > 0);
                            const refCode = curSol ? (curSol as any)[curLang] : '';
                            const hasRefEditorial = Boolean(curSol && (curSol.python3 || curSol.java || curSol.cpp));

                            return (
                              <div className="p-3.5 sm:p-4 bg-white dark:bg-navy-900/90 border-t border-slate-200/80 dark:border-white/10 space-y-3 animate-fade-in">
                                {loadingSolId === q.id ? (
                                  <div className="py-8 text-center text-slate-500 dark:text-slate-400 text-xs flex items-center justify-center gap-2">
                                    <RefreshCw className="w-4 h-4 animate-spin text-brand-500" />
                                    <span className="font-semibold">Checking verified submission code...</span>
                                  </div>
                                ) : hasRealVerbatim ? (
                                  <>
                                    {/* Authentic Verbatim Code Header */}
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 text-[11px] font-bold uppercase">
                                          <Code2 className="w-3.5 h-3.5" />
                                          <span>{studentLang === 'python3' ? 'Python 3' : studentLang === 'cpp' ? 'C++' : 'Java'}</span>
                                        </span>
                                        {(curSol as any)?.runtime && (
                                          <span className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 font-mono text-[10.5px] font-semibold">
                                            {(curSol as any).runtime}
                                          </span>
                                        )}
                                        {(curSol as any)?.memory && (
                                          <span className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 font-mono text-[10.5px] font-semibold">
                                            {(curSol as any).memory}
                                          </span>
                                        )}
                                        {activeSubId && (
                                          <span className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 font-mono text-[10.5px] font-semibold">
                                            Sub #{activeSubId}
                                          </span>
                                        )}
                                      </div>

                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setWrapCodeLines((w) => !w);
                                          }}
                                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border transition cursor-pointer ${
                                            wrapCodeLines
                                              ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/30'
                                              : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.08]'
                                          }`}
                                          title="Toggle code line wrapping"
                                        >
                                          <WrapText className="w-3.5 h-3.5" />
                                          <span>Wrap</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleCopy(curSol!.verbatim_code!, `code_${q.id}`);
                                          }}
                                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1.5 border border-slate-200/80 dark:border-white/[0.08] transition cursor-pointer"
                                        >
                                          {copiedField === `code_${q.id}` ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                                          <span>{copiedField === `code_${q.id}` ? 'Copied' : 'Copy'}</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={downloadingQId === q.id}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void handleDownloadQuestionPdf([q.qIdx], q.id);
                                          }}
                                          className="px-2.5 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 shadow-2xs transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                                          title={`Download ${q.id} verified PDF report`}
                                        >
                                          {downloadingQId === q.id ? (
                                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                          ) : (
                                            <Download className="w-3.5 h-3.5" />
                                          )}
                                          <span>{downloadingQId === q.id ? 'PDF...' : `${q.id} PDF`}</span>
                                        </button>
                                      </div>
                                    </div>

                                    {/* Real Verbatim Code Block */}
                                    <div className="rounded-2xl overflow-hidden border border-slate-800 bg-[#0d1117] text-left">
                                      <div className="px-3.5 py-2 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between gap-2 text-[10.5px] font-mono">
                                        <span className="text-emerald-400 font-bold uppercase flex items-center gap-1.5 truncate">
                                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                                          <span className="truncate">Verbatim Submission • {q.id}</span>
                                        </span>
                                        <span className="text-slate-400 shrink-0">{record.leetcode_username ? `@${record.leetcode_username}` : ''}</span>
                                      </div>
                                      <pre className="p-3 sm:p-3.5 text-slate-100 font-mono text-[11px] sm:text-[11.5px] leading-relaxed overflow-x-auto max-h-80 select-text custom-scrollbar">
                                        <code>
                                          {curSol!.verbatim_code!.split('\n').map((line, lineIdx) => (
                                            <div key={lineIdx} className="flex items-start gap-2.5">
                                              <span className="text-slate-600 select-none w-5 shrink-0 text-right tabular-nums text-[10px] pt-[1px]">
                                                {lineIdx + 1}
                                              </span>
                                              <span className={`min-w-0 flex-1 ${wrapCodeLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'}`}>
                                                {highlightCodeLine(line, studentLang)}
                                              </span>
                                            </div>
                                          ))}
                                        </code>
                                      </pre>
                                    </div>
                                  </>
                                ) : (
                                  /* Honest Code Replay Launcher when LeetCode restricts direct source extraction */
                                  <div className="p-3.5 rounded-2xl bg-slate-50/90 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] space-y-3">
                                    <div className="flex items-start justify-between gap-2.5 flex-wrap">
                                      <div className="space-y-1 min-w-0 flex-1">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[10.5px] font-bold">
                                            <Code2 className="w-3 h-3" />
                                            Official Code Replay
                                          </span>
                                          {(q as any).lang && (
                                            <span className="px-2 py-0.5 rounded-md bg-slate-200/70 dark:bg-white/[0.07] font-mono text-[10.5px] font-bold text-slate-700 dark:text-slate-200 uppercase">
                                              {(q as any).lang}
                                            </span>
                                          )}
                                          {leaderboardPage && (
                                            <span className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 font-mono text-[10.5px] font-bold">
                                              Rank #{numericRank.toLocaleString()} | Page {leaderboardPage}
                                            </span>
                                          )}
                                        </div>
                                        <p className="text-[11.5px] text-slate-600 dark:text-slate-300 leading-relaxed">
                                          LeetCode protects direct source download behind contest session auth. Open{' '}
                                          {leaderboardPage ? <b>Page {leaderboardPage}</b> : 'the contest leaderboard'} and click <b>{q.id}</b> next to{' '}
                                          <b>@{record.leetcode_username || 'this student'}</b> to inspect their exact Code Replay.
                                        </p>
                                      </div>

                                      {record.leetcode_username && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleCopy(record.leetcode_username!, `user_${q.id}`);
                                          }}
                                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/[0.1] text-[10.5px] font-mono font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer hover:bg-slate-100 shrink-0"
                                          title="Copy handle to find on leaderboard (Ctrl+F)"
                                        >
                                          {copiedField === `user_${q.id}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                                          <span>{copiedField === `user_${q.id}` ? 'Copied handle' : `@${record.leetcode_username}`}</span>
                                        </button>
                                      )}
                                    </div>

                                    {hasRefEditorial && (
                                      <div className="pt-1">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setShowRefLang(prev => ({ ...prev, [q.id]: !prev[q.id] }));
                                          }}
                                          className="text-[11px] font-semibold text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 underline underline-offset-2 cursor-pointer"
                                        >
                                          {showRefLang[q.id] ? 'Hide reference editorial' : 'View reference editorial (not student code)'}
                                        </button>

                                        {showRefLang[q.id] && (
                                          <div className="mt-2.5 space-y-2">
                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                              <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-navy-950 rounded-lg text-[10.5px]">
                                                {(['java', 'python3', 'cpp'] as const).map(lang => (
                                                  <button
                                                    key={lang}
                                                    type="button"
                                                    onClick={(e) => {
                                                      e.stopPropagation();
                                                      setSelectedLang(prev => ({ ...prev, [q.id]: lang }));
                                                    }}
                                                    className={`px-2.5 py-0.5 rounded-md font-mono font-bold transition cursor-pointer ${
                                                      curLang === lang
                                                        ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-2xs'
                                                        : 'text-slate-600 dark:text-slate-400'
                                                    }`}
                                                  >
                                                    {lang === 'python3' ? 'Python3' : lang === 'java' ? 'Java' : 'C++'}
                                                  </button>
                                                ))}
                                              </div>
                                              <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                                                Editorial reference only — not student code
                                              </span>
                                            </div>
                                            {refCode && (
                                              <pre className="p-3 rounded-xl bg-[#0d1117] text-slate-100 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-60 select-text border border-slate-800">
                                                <code>{refCode}</code>
                                              </pre>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}

                                {/* Compact Direct LeetCode Action Links */}
                                <div className="flex items-center gap-2 flex-wrap pt-0.5">
                                  <a
                                    href={leaderboardUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="flex-1 min-w-[155px] flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white/[0.1] dark:hover:bg-white/[0.16] text-white font-bold text-[11px] transition-all text-center whitespace-nowrap"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                      {leaderboardPage
                                        ? `Code Replay (Page ${leaderboardPage})`
                                        : 'Contest Replay'}
                                    </span>
                                  </a>

                                  {activeSubId && (
                                    <a
                                      href={`https://leetcode.com/submissions/detail/${activeSubId}/`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] text-slate-800 dark:text-slate-100 font-bold text-[11px] transition-all border border-slate-200/80 dark:border-white/[0.08] whitespace-nowrap"
                                    >
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                      <span>Submission</span>
                                    </a>
                                  )}
                                  <a
                                    href={problemUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] text-slate-800 dark:text-slate-100 font-bold text-[11px] transition-all border border-slate-200/80 dark:border-white/[0.08] whitespace-nowrap"
                                  >
                                    <ExternalLink className="w-3 h-3 shrink-0" />
                                    <span>Problem</span>
                                  </a>
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </div>
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* Thumb-Friendly Sticky Mobile Bottom Action Dock */}
              <div className="p-3 sm:p-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] bg-white/95 dark:bg-navy-950/95 backdrop-blur-xl border-t border-slate-200/80 dark:border-white/5 flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleExportPdf}
                  disabled={isExportingPdf}
                  className="flex-1 sm:flex-none px-3.5 sm:px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-navy-900 dark:hover:bg-navy-800 text-slate-800 dark:text-slate-100 font-bold text-xs transition-all active:scale-95 border border-slate-200 dark:border-navy-700 flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {isExportingPdf ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                  <span>
                    {isExportingPdf
                      ? 'Generating...'
                      : selectedQuestionFilter !== 'ALL'
                        ? `Download Q${selectedQuestionFilter} PDF`
                        : record.problems_solved > 0
                          ? `Download Code PDF (${record.problems_solved})`
                          : 'Export PDF'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (onStudentClick) onStudentClick(record);
                  }}
                  className="flex-1 sm:flex-none px-4 sm:px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold text-xs transition-colors active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <span>Full Profile</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              </div>
            </motion.div>
          </div>
        );
      })()}
    </AnimatePresence>,
    document.body
  );
};
