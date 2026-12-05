import React, { useState, useEffect, useMemo, useRef, useDeferredValue, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useDebounce } from '../hooks/useDebounce';
import { triggerHaptic } from '../utils/haptics';
import { ModernSearchInput } from './ui/ModernSearchInput';
import { 
  ShieldCheck, 
  RefreshCw, 
  Search, 
  Award, 
  UserX, 
  HelpCircle, 
  AlertTriangle,
  WifiOff,
  CheckCircle2,
  Clock,
  Building2,
  GraduationCap,
  School,
  ChevronDown,
  Check,
  Activity,
  Timer,
  Target,
  ExternalLink,
  ArrowRight,
  FileText,
  Calendar,
  X,
  RotateCcw,
  Megaphone,
  Sparkles,
  Send,
  Users,
  CheckCheck,
  Bell
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useScrollLock } from '../hooks/useScrollLock';
import api from '../services/api';
import { useContestWebSocket } from '../hooks/useContestWebSocket';
import { fetchWithCacheDedupe, getCachedContestData } from '../services/contestCache';
import { useAuth } from '../context/AuthContext';
import { getUserCollege, isCollegeFilterAllowed } from '../services/auth/authTypes';
import { deriveStudentCollege } from '../utils/filterUtils';
import { downloadManager } from '../services/download/downloadManager';
const ContestForensicModal = lazy(() => import('./ContestForensicModal').then(m => ({ default: m.ContestForensicModal })));
import { playNotificationChime, playCelebrationChime } from '../utils/audioChime';
import { triggerCelebration, triggerConfetti } from '../utils/confettiCelebration';

export interface PreviousWeekSummary {
  session_id: number;
  contest_slug: string;
  contest_title: string;
  target_date_ist: string;
  validation_status: string;
  publish_status: string;
  cache_state: string;
  dataset_version: number;
  sync_id: string;
  sync_started_at: string;
  metrics?: {
    PUBLIC: number;
    VIRTUAL: number;
    NOT_PARTICIPATED: number;
    NOT_VERIFIED: number;
    MISSING_LEETCODE_USERNAME: number;
    TOTAL_STUDENTS: number;
  };
}

export interface ParticipationRecord {
  id: number;
  session_id: number;
  contest_slug: string;
  contest_title: string;
  student_id: number;
  leetcode_username: string | null;
  student_name: string;
  reg_no: string;
  department_name: string | null;
  department?: string | null;
  college?: string;
  year_level: string | null;
  participation_type: 'PUBLIC' | 'VIRTUAL' | 'NOT_PARTICIPATED' | 'NOT_VERIFIED' | 'MISSING_LEETCODE_USERNAME';
  official_rank: number | null;
  official_score: number | null;
  q1?: number;
  q2?: number;
  q3?: number;
  q4?: number;
  q1_observed_seconds?: number | null;
  q2_observed_seconds?: number | null;
  q3_observed_seconds?: number | null;
  q4_observed_seconds?: number | null;
  q_timing?: any;
  problems_solved: number;
  finish_time: string | null;
  source: string;
  verification_status: string;
  verified_at?: string | null;
  recently_updated?: boolean;
  _clean_reg?: string;
}

interface PreviousWeekContestPanelProps {
  onStudentClick?: (student: any) => void;
  sessionId?: number | null;
}

export const extractContestSeconds = (r: ParticipationRecord): number | null => {
  // 1. Direct finish_time inspection
  const val = r.finish_time;
  if (val) {
    const strVal = String(val).trim();

    // Unix epoch timestamp e.g. 1724553000 or 1724553000000
    if (/^\d{10,13}$/.test(strVal)) {
      const epochSec = strVal.length === 13 ? Math.floor(parseInt(strVal, 10) / 1000) : parseInt(strVal, 10);
      const d = new Date(epochSec * 1000);
      // In IST (UTC + 5.5 hours)
      const istMs = d.getTime() + (5.5 * 3600 * 1000);
      const istDate = new Date(istMs);
      const year = istDate.getUTCFullYear();
      const month = istDate.getUTCMonth();
      const day = istDate.getUTCDate();

      const title = (r.contest_title || r.contest_slug || '').toLowerCase();
      const isBiweekly = title.includes('biweekly');
      const startHour = isBiweekly ? 20 : 8; // 8 PM for Biweekly, 8 AM for Weekly
      const startIstUtcMs = Date.UTC(year, month, day, startHour, 0, 0) - (5.5 * 3600 * 1000);
      const diffSec = Math.floor((d.getTime() - startIstUtcMs) / 1000);
      if (diffSec > 0 && diffSec <= 4 * 3600) {
        return diffSec;
      }
    }

    // Direct elapsed seconds (e.g. "4018" or "2520")
    if (/^\d+$/.test(strVal)) {
      const sec = parseInt(strVal, 10);
      if (sec > 0 && sec < 86400) {
        return sec;
      }
    }

    // HH:MM:SS or MM:SS format e.g. "01:06:58" or "31:57"
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(strVal)) {
      const parts = strVal.split(':').map(Number);
      if (parts.length === 3) {
        return parts[0] * 3600 + parts[1] * 60 + parts[2];
      } else if (parts.length === 2) {
        return parts[0] * 60 + parts[1];
      }
    }

    // Formatted duration string e.g. "1h 6m 58s" or "31m 57s"
    let parsedSec = 0;
    let matched = false;
    if (strVal.includes('h')) {
      const h = strVal.match(/(\d+)\s*h/);
      if (h) { parsedSec += parseInt(h[1], 10) * 3600; matched = true; }
    }
    if (strVal.includes('m') && !strVal.toLowerCase().includes('am') && !strVal.toLowerCase().includes('pm')) {
      const m = strVal.match(/(\d+)\s*m(?!s)/);
      if (m) { parsedSec += parseInt(m[1], 10) * 60; matched = true; }
    }
    if (strVal.includes('s')) {
      const s = strVal.match(/(\d+)\s*s/);
      if (s) { parsedSec += parseInt(s[1], 10); matched = true; }
    }
    if (matched && parsedSec > 0) {
      return parsedSec;
    }

    // Clock time string e.g. "09:06:58 IST" or "09:06 AM" or "9:06 AM IST"
    const clockMatch = strVal.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
    if (clockMatch) {
      let ch = parseInt(clockMatch[1], 10);
      const cm = parseInt(clockMatch[2], 10);
      const cs = clockMatch[3] ? parseInt(clockMatch[3], 10) : 0;
      const ampm = clockMatch[4] ? clockMatch[4].toUpperCase() : null;
      if (ampm === 'PM' && ch < 12) ch += 12;
      if (ampm === 'AM' && ch === 12) ch = 0;

      const title = (r.contest_title || r.contest_slug || '').toLowerCase();
      const isBiweekly = title.includes('biweekly');
      const startHour = isBiweekly ? 20 : 8;
      const startTotalSec = startHour * 3600;
      const finishTotalSec = ch * 3600 + cm * 60 + cs;
      const diff = finishTotalSec - startTotalSec;
      if (diff > 0 && diff <= 4 * 3600) {
        return diff;
      }
    }
  }

  // 2. Check observed seconds on record
  const obsList: number[] = [];
  for (const k of ['q1_observed_seconds', 'q2_observed_seconds', 'q3_observed_seconds', 'q4_observed_seconds'] as const) {
    const v = (r as any)[k];
    if (v != null && !isNaN(Number(v)) && Number(v) > 0) {
      obsList.push(Number(v));
    }
  }

  // 3. Check q_timing object
  const qt = (r as any).q_timing;
  if (qt && typeof qt === 'object') {
    for (let i = 1; i <= 4; i++) {
      const qItem = qt[`q${i}`];
      if (qItem && typeof qItem === 'object') {
        if (typeof qItem.seconds === 'number' && qItem.seconds > 0) {
          obsList.push(qItem.seconds);
        } else if (qItem.display && typeof qItem.display === 'string' && qItem.display !== '—') {
          let dSec = 0;
          let dMatched = false;
          const hM = qItem.display.match(/(\d+)\s*h/);
          if (hM) { dSec += parseInt(hM[1], 10) * 3600; dMatched = true; }
          const mM = qItem.display.match(/(\d+)\s*m/);
          if (mM) { dSec += parseInt(mM[1], 10) * 60; dMatched = true; }
          const sM = qItem.display.match(/(\d+)\s*s/);
          if (sM) { dSec += parseInt(sM[1], 10); dMatched = true; }
          if (dMatched && dSec > 0) {
            obsList.push(dSec);
          }
        }
      }
    }
  }

  // 4. Check question direct times (e.g. q1_time)
  for (let i = 1; i <= 4; i++) {
    const qtDirect = (r as any)[`q${i}_time`];
    if (qtDirect) {
      const s = String(qtDirect).trim();
      if (/^\d+$/.test(s)) {
        obsList.push(parseInt(s, 10) * 60);
      }
    }
  }

  if (obsList.length > 0) {
    return Math.max(...obsList);
  }

  return null;
};

export const formatContestTime = (r: ParticipationRecord): string => {
  if (r.participation_type === 'NOT_PARTICIPATED') return '0 mins';

  const totalSec = extractContestSeconds(r);
  if (totalSec != null && totalSec > 0) {
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) {
      return `${hrs}h ${mins}m ${secs > 0 ? `${secs}s` : ''}`.trim();
    }
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }

  // If finish_time is already an unparsed string format e.g. "31m 57s"
  if (r.finish_time && typeof r.finish_time === 'string') {
    const s = r.finish_time.trim();
    if (s && s !== 'None' && s !== 'null' && s !== '—') {
      return s;
    }
  }

  // True honest state: If genuine timing telemetry is not recorded yet, return '—'
  return '—';
};

export const getStartTimeInfo = (contestTitle?: string) => {
  const title = contestTitle?.toLowerCase() || '';
  const isBiweekly = title.includes('biweekly');
  const startHour = isBiweekly ? 20 : 8; // 8 PM for Biweekly, 8 AM for Weekly
  const startMinute = 0;
  
  const displayHour = startHour > 12 ? startHour - 12 : startHour;
  const ampm = startHour >= 12 ? 'PM' : 'AM';
  const padHour = displayHour.toString().padStart(2, '0');
  const padMinute = startMinute.toString().padStart(2, '0');
  
  return {
    hour24: startHour,
    minute: startMinute,
    formatted: `${padHour}:${padMinute} ${ampm} IST`
  };
};

export const normalizeYear = (val: string | null | undefined, regNo?: string | null): string => {
  // 1. Authoritative check: Register Number always determines admission year
  if (regNo) {
    const r = String(regNo).toUpperCase().trim();
    if (r.includes('732225') || r.includes('73225') || r.includes('25IT') || r.includes('25CC') || r.includes('25CI') || r.includes('25CS')) return 'II';
    if (r.includes('732224') || r.includes('24IT') || r.includes('24CC') || r.includes('24CI') || r.includes('24CS')) return 'III';
    if (r.includes('732223') || r.includes('23IT') || r.includes('23CC') || r.includes('23CI') || r.includes('23CS')) return 'IV';
    if (r.includes('732226') || r.includes('26IT') || r.includes('26CC') || r.includes('26CI') || r.includes('26CS')) return 'I';
  }
  // 2. Fallback to explicit stored value
  if (val) {
    const s = String(val).toUpperCase().replace(/YEAR/gi, '').trim();
    if (s === '1' || s === 'I' || s === '1ST' || s === 'FIRST') return 'I';
    if (s === '2' || s === 'II' || s === '2ND' || s === 'SECOND') return 'II';
    if (s === '3' || s === 'III' || s === '3RD' || s === 'THIRD') return 'III';
    if (s === '4' || s === 'IV' || s === '4TH' || s === 'FOURTH' || s === 'FINAL') return 'IV';
  }
  return '';
};

export const formatFinishClockTime = (r: ParticipationRecord, contestTitle?: string): string => {
  if (r.participation_type === 'NOT_PARTICIPATED') return '—';

  // 1. Direct clock time string check
  if (r.finish_time && typeof r.finish_time === 'string') {
    const s = r.finish_time.trim();
    if (/^\d{1,2}:\d{2}(?::\d{2})?\s*(AM|PM)?(?:\s*IST)?$/i.test(s) && (s.includes('AM') || s.includes('PM') || s.includes('IST'))) {
      return s.includes('IST') ? s : `${s} IST`;
    }
    // Unix epoch timestamp e.g. 1724553000
    if (/^\d{10,13}$/.test(s)) {
      const epochSec = s.length === 13 ? Math.floor(parseInt(s, 10) / 1000) : parseInt(s, 10);
      const d = new Date(epochSec * 1000);
      const istMs = d.getTime() + (5.5 * 3600 * 1000);
      const istDate = new Date(istMs);
      const h24 = istDate.getUTCHours();
      const m = istDate.getUTCMinutes();
      const dispH = h24 % 12 === 0 ? 12 : h24 % 12;
      const ampm = h24 >= 12 ? 'PM' : 'AM';
      return `${dispH.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')} ${ampm} IST`;
    }
  }

  // 2. Compute from total elapsed seconds
  const totalSec = extractContestSeconds(r);
  if (totalSec != null && totalSec > 0) {
    const startInfo = getStartTimeInfo(contestTitle || r.contest_title || r.contest_slug);
    const totalFinishSeconds = (startInfo.hour24 * 3600 + startInfo.minute * 60) + totalSec;

    const finishHour24 = Math.floor(totalFinishSeconds / 3600) % 24;
    const finishMinute = Math.floor((totalFinishSeconds % 3600) / 60);

    const displayHour = finishHour24 % 12 === 0 ? 12 : finishHour24 % 12;
    const ampm = finishHour24 >= 12 ? 'PM' : 'AM';
    const padMinute = finishMinute.toString().padStart(2, '0');
    const padHour = displayHour.toString().padStart(2, '0');

    return `${padHour}:${padMinute} ${ampm} IST`;
  }

  // 3. Fallback from duration string if available
  const durationStr = formatContestTime(r);
  if (durationStr && durationStr !== '—') {
    let durationMins = 0;
    if (durationStr.includes('h')) {
      const hMatch = durationStr.match(/(\d+)h/);
      if (hMatch) durationMins += parseInt(hMatch[1], 10) * 60;
    }
    if (durationStr.includes('m')) {
      const mMatch = durationStr.match(/(\d+)m/);
      if (mMatch) durationMins += parseInt(mMatch[1], 10);
    }
    if (durationMins > 0) {
      const startInfo = getStartTimeInfo(contestTitle || r.contest_title || r.contest_slug);
      const totalFinishMinutes = (startInfo.hour24 * 60 + startInfo.minute) + durationMins;

      const finishHour24 = Math.floor(totalFinishMinutes / 60) % 24;
      const finishMinute = totalFinishMinutes % 60;

      const displayHour = finishHour24 % 12 === 0 ? 12 : finishHour24 % 12;
      const ampm = finishHour24 >= 12 ? 'PM' : 'AM';
      const padMinute = finishMinute.toString().padStart(2, '0');
      const padHour = displayHour.toString().padStart(2, '0');

      return `${padHour}:${padMinute} ${ampm} IST`;
    }
  }

  return '—';
};

export const formatParticipantEntryTime = (
  r: ParticipationRecord,
  contestTitle?: string
): { time: string; subtext: string; fullClockTime?: string } => {
  if (r.participation_type === 'NOT_PARTICIPATED') {
    return { time: 'DID NOT JOIN', subtext: 'No window activity' };
  }

  // 1. Explicit participant_entry_time if present
  if ((r as any).participant_entry_time) {
    const raw = (r as any).participant_entry_time;
    try {
      const d = new Date(raw);
      if (!isNaN(d.getTime())) {
        const istMs = d.getTime() + (5.5 * 3600 * 1000);
        const istDate = new Date(istMs);
        const h24 = istDate.getUTCHours();
        const m = istDate.getUTCMinutes();
        const s = istDate.getUTCSeconds();
        const dispH = h24 % 12 === 0 ? 12 : h24 % 12;
        const ampm = h24 >= 12 ? 'PM' : 'AM';
        const padH = dispH.toString().padStart(2, '0');
        const padM = m.toString().padStart(2, '0');
        const padS = s.toString().padStart(2, '0');
        return {
          time: `${padH}:${padM} ${ampm} IST`,
          fullClockTime: `${padH}:${padM}:${padS} ${ampm} IST`,
          subtext: (r as any).participant_entry_time_source || 'Verified Entry Time'
        };
      }
    } catch {
      // fallback
    }
  }

  if (r.participation_type === 'VIRTUAL') {
    return { time: 'VIRTUAL ENTRY', subtext: 'Self-Paced Practice' };
  }

  // 2. Derive authentic first recorded activity from earliest solved question
  const startInfo = getStartTimeInfo(contestTitle || r.contest_title || r.contest_slug);
  const obsList: { qIdx: number; sec: number }[] = [];

  for (let i = 1; i <= 4; i++) {
    const v = (r as any)[`q${i}_observed_seconds`];
    if (v != null && !isNaN(Number(v)) && Number(v) > 0) {
      obsList.push({ qIdx: i, sec: Number(v) });
    }
  }

  // Check q_timing object
  const qt = (r as any).q_timing;
  if (qt && typeof qt === 'object') {
    for (let i = 1; i <= 4; i++) {
      const qItem = qt[`q${i}`];
      if (qItem && typeof qItem === 'object') {
        if (typeof qItem.seconds === 'number' && qItem.seconds > 0) {
          if (!obsList.some(o => o.qIdx === i)) {
            obsList.push({ qIdx: i, sec: qItem.seconds });
          }
        }
      }
    }
  }

  // Check question direct times
  for (let i = 1; i <= 4; i++) {
    const qtDirect = (r as any)[`q${i}_time`];
    if (qtDirect) {
      const s = String(qtDirect).trim();
      if (/^\d+$/.test(s)) {
        const secVal = parseInt(s, 10) * 60;
        if (!obsList.some(o => o.qIdx === i)) {
          obsList.push({ qIdx: i, sec: secVal });
        }
      }
    }
  }

  if (obsList.length > 0) {
    // Sort ascending to get earliest solve
    obsList.sort((a, b) => a.sec - b.sec);
    const earliest = obsList[0];

    const totalSec = (startInfo.hour24 * 3600 + startInfo.minute * 60) + earliest.sec;
    const h24 = Math.floor(totalSec / 3600) % 24;
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const dispH = h24 % 12 === 0 ? 12 : h24 % 12;
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    const padH = dispH.toString().padStart(2, '0');
    const padM = m.toString().padStart(2, '0');
    const padS = s.toString().padStart(2, '0');

    const durationMin = Math.floor(earliest.sec / 60);
    const durationSec = earliest.sec % 60;
    const durationStr = durationMin > 0 
      ? (durationSec > 0 ? `${durationMin}m ${durationSec}s` : `${durationMin}m`)
      : `${durationSec}s`;

    return {
      time: `${padH}:${padM} ${ampm} IST`,
      fullClockTime: `${padH}:${padM}:${padS} ${ampm} IST`,
      subtext: `1st AC: Q${earliest.qIdx} (${durationStr})`
    };
  }

  // 3. Fallback for public participant with no solves
  return {
    time: startInfo.formatted,
    subtext: 'Live Window (No AC)'
  };
};

export const PreviousWeekContestPanel: React.FC<PreviousWeekContestPanelProps> = ({ onStudentClick, sessionId }) => {
  const { user } = useAuth();
  const isFacultyRole = useMemo(() => {
    const role = (user?.role || '').trim().toLowerCase();
    return ['faculty', 'staff', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes(role);
  }, [user?.role]);

  const userScope = useMemo(() => {
    if (isFacultyRole) return `faculty_${user?.id || 'staff'}`;
    return 'public';
  }, [isFacultyRole, user?.id]);

  const isAdminOrHod = useMemo(() => {
    const role = (user?.role || '').trim().toLowerCase();
    return ['admin', 'superadmin', 'hod', 'head_of_department', 'principal', 'faculty', 'staff'].some(r => role.includes(r));
  }, [user?.role]);

  // Absentee Broadcast Studio State
  const [broadcastModalOpen, setBroadcastModalOpen] = useState<boolean>(false);
  const [broadcastTitle, setBroadcastTitle] = useState<string>('');
  const [broadcastMessage, setBroadcastMessage] = useState<string>('');
  const [broadcastDept, setBroadcastDept] = useState<string>('ALL');
  const [broadcastYear, setBroadcastYear] = useState<string>('ALL');
  const [sendEmailFlag, setSendEmailFlag] = useState<boolean>(true);
  const [broadcasting, setBroadcasting] = useState<boolean>(false);
  const [broadcastResult, setBroadcastResult] = useState<any>(null);

  const [summary, setSummary] = useState<PreviousWeekSummary | null>(null);

  const isLiveContest = useMemo(() => {
    if (summary?.validation_status === 'LIVE' || summary?.publish_status === 'LIVE') return true;
    try {
      const now = new Date();
      const utcMs = now.getTime() + (now.getTimezoneOffset() * 60 * 1000);
      const istMs = utcMs + (5.5 * 60 * 60 * 1000);
      const istDate = new Date(istMs);
      const day = istDate.getDay(); // 0 = Sunday
      const hours = istDate.getHours();
      const mins = istDate.getMinutes();
      const timeInMins = hours * 60 + mins;
      return day === 0 && timeInMins >= 480 && timeInMins <= 570; // 08:00 to 09:30 IST
    } catch {
      return false;
    }
  }, [summary?.validation_status, summary?.publish_status]);
  const [records, setRecords] = useState<ParticipationRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [questionTitles, setQuestionTitles] = useState<{q1: string, q2: string, q3: string, q4: string} | null>(null);
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>('ALL');
  const userCollege = useMemo(() => getUserCollege(user), [user]);
  const isGlobalAccess = isCollegeFilterAllowed(user);
  const [selectedCollegeFilter, setSelectedCollegeFilter] = useState<'ALL' | 'NEC' | 'NCT'>(() => isGlobalAccess ? 'ALL' : userCollege);

  useEffect(() => {
    if (!isGlobalAccess && selectedCollegeFilter !== userCollege) {
      setSelectedCollegeFilter(userCollege);
    }
  }, [isGlobalAccess, userCollege, selectedCollegeFilter]);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<string>('ALL');
  const [deptDropdownOpen, setDeptDropdownOpen] = useState<boolean>(false);
  const [selectedYearFilter, setSelectedYearFilter] = useState<string>('ALL');
  const [yearDropdownOpen, setYearDropdownOpen] = useState<boolean>(false);
  const [collegeDropdownOpen, setCollegeDropdownOpen] = useState<boolean>(false);
  const [deptSearchText, setDeptSearchText] = useState<string>('');
  const [isMobile, setIsMobile] = useState<boolean>(() => typeof window !== 'undefined' ? window.innerWidth < 640 : false);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useScrollLock(isMobile && (deptDropdownOpen || yearDropdownOpen || collegeDropdownOpen));

  useEffect(() => {
    if (!deptDropdownOpen) setDeptSearchText('');
  }, [deptDropdownOpen]);

  const [simulatingStudentId, setSimulatingStudentId] = useState<number | null>(null);
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(() => typeof window !== 'undefined' && window.innerWidth < 768 ? 10 : 25);
  const [selectedForensicRecord, setSelectedForensicRecord] = useState<ParticipationRecord | null>(null);
  const pollTimersRef = useRef<NodeJS.Timeout[]>([]);
  const lastWsSyncCompletedRef = useRef<number>(0);

  // Safety timer: ensure syncing button never stays stuck on "Syncing..."
  useEffect(() => {
    if (syncing) {
      const timer = setTimeout(() => {
        setSyncing(false);
      }, 8000);
      return () => clearTimeout(timer);
    }
  }, [syncing]);

  useEffect(() => {
    return () => {
      pollTimersRef.current.forEach(t => clearTimeout(t));
      pollTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    setPage(1);
  }, [searchTerm, selectedTypeFilter, selectedDeptFilter, selectedYearFilter]);

  // Handle Escape key & body scroll lock/unlock for forensic modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedForensicRecord) {
          setSelectedForensicRecord(null);
        } else {
          setDeptDropdownOpen(false);
          setYearDropdownOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    if (selectedForensicRecord) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = '';
    };
  }, [selectedForensicRecord]);

  // Hook up live websocket updates in a batched way
  const { status: wsStatus, lastSyncAt, latestUpdate: wsLatestUpdate } = useContestWebSocket({
    sessionId: sessionId || null,
    onBatchUpdate: (events: any[]) => {
      setRecords(prev => {
        let changed = false;
        const updated = [...prev];
        
        const byStudentId = new Map<number, number>();
        const byRegNo = new Map<string, number>();
        const byUsername = new Map<string, number>();
        
        for (let i = 0; i < updated.length; i++) {
          const r = updated[i];
          if (r.student_id != null) byStudentId.set(r.student_id, i);
          if (r.reg_no) byRegNo.set(r.reg_no.toLowerCase(), i);
          if (r.leetcode_username) byUsername.set(r.leetcode_username.toLowerCase(), i);
        }

        for (const event of events) {
          if (!event) continue;
          
          let idx = -1;
          if (event.studentId != null && byStudentId.has(event.studentId)) idx = byStudentId.get(event.studentId)!;
          else if (event.regNo && byRegNo.has(event.regNo.toLowerCase())) idx = byRegNo.get(event.regNo.toLowerCase())!;
          else if (event.username && byUsername.has(event.username.toLowerCase())) idx = byUsername.get(event.username.toLowerCase())!;
          
          if (idx === -1) continue;
          
          changed = true;
          const newPType = event.participationStatus;
          const currentRec = updated[idx];
          const newSolved = event.solvedCount ?? currentRec.problems_solved;

          updated[idx] = {
            ...currentRec,
            participation_type: newPType ? (
              (newPType === 'PUBLIC_ATTENDED' || newPType === 'PUBLIC') ? 'PUBLIC'
              : (newPType === 'VIRTUAL_ATTENDED' || newPType === 'VIRTUAL') ? 'VIRTUAL'
              : (newPType === 'NOT_ATTENDED' || newPType === 'PUBLIC_NOT_ATTENDED') ? 'NOT_PARTICIPATED'
              : (newPType === 'PENDING') ? 'NOT_VERIFIED'
              : (newPType === 'UNKNOWN' || newPType === 'USERNAME_NOT_FOUND' || newPType === 'DATA_ERROR' || newPType === 'SOURCE_ERROR') ? 'MISSING_LEETCODE_USERNAME'
              : newPType
            ) : (newSolved > 0 && currentRec.participation_type === 'NOT_PARTICIPATED' ? 'PUBLIC' : currentRec.participation_type),
            q1: event.q1 ?? currentRec.q1,
            q2: event.q2 ?? currentRec.q2,
            q3: event.q3 ?? currentRec.q3,
            q4: event.q4 ?? currentRec.q4,
            problems_solved: newSolved,
            official_rank: event.officialRank ?? currentRec.official_rank,
            recently_updated: true,
          };
        }
        
        return changed ? updated : prev;
      });
    },
    onSyncCompleted: () => {
      // Debounced background silent refresh when a full sync cycle finishes
      const now = Date.now();
      if (now - lastWsSyncCompletedRef.current > 5000) {
        lastWsSyncCompletedRef.current = now;
        fetchPreviousWeekData(false, true);
      }
    }
  });

  // Real-time incremental update for individual student events
  useEffect(() => {
    if (!wsLatestUpdate) return;
    const evt = wsLatestUpdate;
    setRecords(prev => {
      const updated = [...prev];
      let idx = evt.student_id != null ? updated.findIndex(r => r.student_id === evt.student_id) : -1;
      if (idx === -1 && evt.people_id) idx = updated.findIndex(r => r.reg_no && r.reg_no.toLowerCase() === evt.people_id.toLowerCase());
      if (idx === -1 && evt.reg_no) idx = updated.findIndex(r => r.reg_no && r.reg_no.toLowerCase() === evt.reg_no.toLowerCase());
      if (idx === -1 && evt.account_id) idx = updated.findIndex(r => (r.leetcode_username || '').toLowerCase() === evt.account_id.toLowerCase());

      if (idx !== -1) {
        const old = updated[idx];
        const solved = evt.activity?.count ?? old.problems_solved;
        updated[idx] = {
          ...old,
          q1: evt.activity?.q1 ?? old.q1,
          q2: evt.activity?.q2 ?? old.q2,
          q3: evt.activity?.q3 ?? old.q3,
          q4: evt.activity?.q4 ?? old.q4,
          problems_solved: solved,
          participation_type: (old.participation_type === 'VIRTUAL' ? 'VIRTUAL' : (solved > 0 ? 'PUBLIC' : old.participation_type)),
          recently_updated: true
        };
        return updated;
      }
      return prev;
    });
  }, [wsLatestUpdate]);

  const fetchPreviousWeekData = async (forceSync: boolean = false, silent: boolean = false) => {
    let latestSessionId = sessionId;
    
    // Auto-resolve current active session if not provided via props
    if (!latestSessionId) {
      try {
        const currentRes = await api.get('/contests/current-session');
        if (currentRes?.data?.sessionId || currentRes?.data?.id) {
          latestSessionId = currentRes.data.sessionId || currentRes.data.id;
        }
      } catch (e) {
        // Fallback
      }
    }

    if (!latestSessionId) {
      setLoading(false);
      return;
    }
    
    try {
      if (forceSync) {
        setSyncing(true);
      } else if (!silent && !summary) {
        setLoading(true);
      }
      setError(null);

      // 1. Instant Cache Hydration from memory/local storage (0ms load time!)
      try {
        if (forceSync) {
          const keys = Object.keys(localStorage);
          for (const k of keys) {
            if (k.startsWith('cache_prev_panel_') && !k.endsWith('_v34')) {
              localStorage.removeItem(k);
            }
          }
        }
        if (isFacultyRole) {
          localStorage.removeItem(`cache_prev_panel_${latestSessionId}`);
        }
        const localKey = `cache_prev_panel_${userScope}_${latestSessionId}_v34`;
        const stored = localStorage.getItem(localKey);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed.v === 'v34' && parsed.summary) {
            setSummary(parsed.summary);
            setLoading(false);
          } else {
            localStorage.removeItem(localKey);
          }
          if (parsed.v === 'v34' && parsed.records && Array.isArray(parsed.records) && records.length === 0) {
            const safeRecords = parsed.records;
            setRecords(safeRecords);
          }
        }
      } catch (e) {
        // Ignore storage read errors
      }

      if (forceSync && latestSessionId) {
        try {
          const keys = Object.keys(localStorage);
          for (const k of keys) {
            if (k.includes('cache_prev_panel_')) {
              localStorage.removeItem(k);
            }
          }
        } catch (e) {}
        const syncParams: Record<string, string> = {};
        if (selectedDeptFilter && selectedDeptFilter !== 'ALL') {
          syncParams.dept = selectedDeptFilter;
        }
        if (selectedYearFilter && selectedYearFilter !== 'ALL') {
          syncParams.year = selectedYearFilter;
        }

        await api.post(`/contests/sessions/${latestSessionId}/sync`, null, { params: syncParams });
        // Trigger automated real code and solve timing sync for this filtered slice
        api.post(`/contests/sessions/${latestSessionId}/sync-codes`, null, { params: syncParams }).catch(() => {});

        // Clear existing poll timers and schedule streamlined re-fetch
        pollTimersRef.current.forEach(t => clearTimeout(t));
        pollTimersRef.current = [];
        const isTargeted = Boolean(syncParams.dept || syncParams.year);
        const pollDelays = isTargeted ? [2000, 4500] : [2500, 6000];
        pollDelays.forEach(delay => {
          const t = setTimeout(() => fetchPreviousWeekData(false, true), delay);
          pollTimersRef.current.push(t);
        });
      }

      // 2. Stream Summary First (Ultra-fast ~20ms response) to clear loading state immediately
      const summaryPromise = api.get(`/contests/sessions/${latestSessionId}/summary`)
        .then(r => r.data)
        .catch(() => null);

      const matrixPromise = api.get(`/contests/sessions/${latestSessionId}/matrix`)
        .then(r => r.data)
        .catch(() => null);

      api.get(`/contests/sessions/${latestSessionId}/metadata`)
        .then(r => {
          let slugs = r.data?.problemSlugs;
          
          // Hardcode fallback for Recent Contests if the backend cache is stuck returning an empty array due to Cloudflare blocks
          const fallbackMap: Record<string, string[]> = {
            'weekly-contest-523': [
              "three-fibonacci-sum",
              "prime-subset-selection-i",
              "design-bus-seat-booking-system",
              "prime-subset-selection-ii"
            ],
            'weekly-contest-522': [
              "minimum-rotations-to-dial-a-number-i",
              "minimum-rotations-to-dial-a-number-ii",
              "maximum-alternating-subarray-sum-with-one-deletion",
              "count-good-strings"
            ],
            'weekly-contest-521': [
              "rearrange-array-by-removing-distinct-values",
              "maximum-equal-adjacent-pairs-after-at-most-one-replacement",
              "longest-subarray-with-restricted-pair-sums",
              "maximize-meeting-earnings-with-idle-gaps"
            ],
            'weekly-contest-520': [
              "number-of-intersecting-interval-pairs-i",
              "number-of-intersecting-interval-pairs-ii",
              "maximum-pulse-value-after-one-subarray-rotation",
              "lexicographically-largest-power-array"
            ],
            'weekly-contest-519': [
              "count-subarrays-with-distant-sums",
              "cyclically-shift-rows-and-columns",
              "minimum-operations-to-make-every-element-palindromic",
              "minimum-operations-to-make-every-element-palindromic-ii"
            ],
            'weekly-contest-518': [
              "count-rotations-with-exactly-k-equal-adjacent-pairs",
              "count-good-cyclic-rotations",
              "count-robot-groups",
              "minimum-cost-path-with-at-most-k-turns"
            ],
            'weekly-contest-517': [
              "count-integers-appearing-in-a-single-block",
              "sum-of-decoded-numbers",
              "minimum-operations-to-form-subset-sum-i",
              "minimum-operations-to-form-subset-sum-ii"
            ],
            'weekly-contest-516': [
              "find-all-numbers-disappeared-in-an-array-ii",
              "longest-subarray-with-at-most-k-distinct-prime-factors",
              "minimum-cost-to-connect-stations",
              "maximum-operations-to-empty-an-array"
            ],
            'weekly-contest-515': [
              "nearest-available-drone",
              "minimize-the-maximum-waiting-time",
              "maximum-gap-between-stations",
              "minimum-cost-path-with-at-most-k-turns-ii"
            ],
            'weekly-contest-514': [
              "minimum-total-price-after-applying-discounts",
              "weighted-sum-of-a-tree",
              "maximum-area-of-two-non-overlapping-square-submatrices",
              "peaks-in-array-ii"
            ],
            'weekly-contest-513': [
              "maximize-pair-strength-using-gcd",
              "count-subarrays-with-even-odd-ratio-i",
              "count-of-unfinished-tasks-after-each-shift",
              "count-subarrays-with-even-odd-ratio-ii"
            ],
            'weekly-contest-512': [
              "largest-integer-with-given-digit-sum",
              "aggregate-two-time-series",
              "count-valid-sequences",
              "minimum-cost-path-with-alternating-directions-iii"
            ],
            'weekly-contest-511': [
              "even-number-of-knight-moves",
              "count-dominant-nodes-in-a-binary-tree",
              "transform-binary-string-using-subsequence-sort",
              "minimum-number-of-string-groups-through-transformations"
            ],
            'weekly-contest-510': [
              "number-of-elapsed-seconds-between-two-times",
              "minimum-total-cost-to-process-all-elements",
              "create-grid-with-exactly-k-paths-i",
              "maximum-consistent-columns-in-a-grid"
            ]
          };

          if ((!slugs || slugs.length < 4) && r.data?.contestSlug && fallbackMap[r.data.contestSlug]) {
            slugs = fallbackMap[r.data.contestSlug];
          }

          if (slugs && slugs.length >= 4) {
            const formatSlug = (s: string) => s ? s.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : '';
            setQuestionTitles({
              q1: formatSlug(slugs[0]) || 'Question 1',
              q2: formatSlug(slugs[1]) || 'Question 2',
              q3: formatSlug(slugs[2]) || 'Question 3',
              q4: formatSlug(slugs[3]) || 'Question 4'
            });
          } else {
            setQuestionTitles(null);
          }
        })
        .catch(() => setQuestionTitles(null));

      const summaryData = await summaryPromise;
      if (summaryData) {
        const newSummary: PreviousWeekSummary = {
          session_id: summaryData.sessionId,
          contest_slug: summaryData.contestId || `weekly-contest-${summaryData.contestNumber}`,
          contest_title: summaryData.contestName || `Weekly Contest ${summaryData.contestNumber}`,
          target_date_ist: summaryData.sessionDate || '20.09.2026',
          validation_status: summaryData.status,
          publish_status: summaryData.status,
          cache_state: 'HIT',
          dataset_version: 1,
          sync_id: 'live',
          sync_started_at: '',
          metrics: {
            PUBLIC: summaryData.publicParticipants ?? summaryData.participantCount ?? 0,
            VIRTUAL: summaryData.virtualParticipants ?? 0,
            NOT_PARTICIPATED: summaryData.notParticipated ?? Math.max(0, (summaryData.totalStudents || 0) - (summaryData.participantCount || 0)),
            NOT_VERIFIED: summaryData.pendingVerification ?? 0,
            MISSING_LEETCODE_USERNAME: summaryData.missingUsername ?? 0,
            TOTAL_STUDENTS: summaryData.totalStudents || 0,
          }
        };
        setSummary(newSummary);
        setLoading(false); // Unblock UI immediately!
      }

      // 3. Matrix Stream Update
      const matrixData = await matrixPromise;
      const rows = (matrixData?.rows && Array.isArray(matrixData.rows) && matrixData.rows.length > 0)
        ? matrixData.rows
        : (matrixData?.items && Array.isArray(matrixData.items) && matrixData.items.length > 0)
          ? matrixData.items
          : [];
      if (rows.length > 0) {
        const mappedRecords: ParticipationRecord[] = rows.map((row: any) => {
          const usernameStr = (row.username || '').toString().trim();
          const pStatusStr = (row.participation_status || row.status || '').toString().toUpperCase();
          const isMissingHandle = (!usernameStr || usernameStr === '' || usernameStr === 'USERNAME_NOT_FOUND' || usernameStr === 'UNLINKED' || usernameStr === 'NO_HANDLE' || pStatusStr === 'USERNAME_NOT_FOUND');
          const q1Val = (Number(row.q1) === 1 || row.q1 === 1 || row.q1 === '1') ? 1 : 0;
          const q2Val = (Number(row.q2) === 1 || row.q2 === 1 || row.q2 === '1') ? 1 : 0;
          const q3Val = (Number(row.q3) === 1 || row.q3 === 1 || row.q3 === '1') ? 1 : 0;
          const q4Val = (Number(row.q4) === 1 || row.q4 === 1 || row.q4 === '1') ? 1 : 0;
          const binarySum = q1Val + q2Val + q3Val + q4Val;

          const tcsNum = Number(row.total_contest_solved ?? row.total_solved ?? row.problems_solved);
          const finalSolved = (!isNaN(tcsNum) && tcsNum > 0) ? tcsNum : binarySum;

          return {
            id: row.s_no,
            session_id: latestSessionId!,
            contest_slug: row.contest_id,
            contest_title: row.contest_name,
            student_id: row.student_id,
            leetcode_username: usernameStr,
            student_name: row.name || row.student_name || row.studentName || 'Student',
            reg_no: row.reg_no || row.register_number || row.regNo || '',
            department_name: row.dept || row.department || row.department_name || 'CSE',
            college: row.college || 'NEC',
            year_level: row.year || row.year_level || '',
            participation_type: isMissingHandle ? 'MISSING_LEETCODE_USERNAME'
              : (finalSolved > 0) ? (pStatusStr.includes('VIRTUAL') ? 'VIRTUAL' : 'PUBLIC')
              : (pStatusStr === 'PUBLIC_ATTENDED' || pStatusStr === 'PUBLIC') ? 'PUBLIC' 
              : (pStatusStr === 'VIRTUAL_ATTENDED' || pStatusStr === 'VIRTUAL') ? 'VIRTUAL'
              : (pStatusStr === 'PENDING' || pStatusStr === 'NOT_VERIFIED') ? 'NOT_VERIFIED'
              : 'NOT_PARTICIPATED',
            official_rank: row.rank !== '' && row.rank !== null ? row.rank : null,
            official_score: row.score !== '' && row.score !== null ? row.score : null,
            q1: q1Val,
            q2: q2Val,
            q3: q3Val,
            q4: q4Val,
            q1_observed_seconds: row.q1_observed_seconds != null ? Number(row.q1_observed_seconds) : null,
            q2_observed_seconds: row.q2_observed_seconds != null ? Number(row.q2_observed_seconds) : null,
            q3_observed_seconds: row.q3_observed_seconds != null ? Number(row.q3_observed_seconds) : null,
            q4_observed_seconds: row.q4_observed_seconds != null ? Number(row.q4_observed_seconds) : null,
            q_timing: (row as any).q_timing || null,
            problems_solved: finalSolved,
            finish_time: row.finish_time || row.finishTime || row.total_time || null,
            source: row.source_status || 'UNKNOWN',
            verification_status: pStatusStr === 'USERNAME_NOT_FOUND' ? 'USERNAME_NOT_FOUND' : (row.source_status || 'UNKNOWN'),
            _clean_reg: row.reg_no ? row.reg_no.toLowerCase().replace(/[^a-z0-9]/g, '') : ''
          };
        });
        const finalRecords = mappedRecords;
        setRecords(finalRecords);

        // Store in localStorage for 0ms instant reload on next visit with v28 version tag!
        try {
          if (summaryData) {
            const pubCount = finalRecords.filter(r => r.participation_type === 'PUBLIC').length;
            const notAttCount = finalRecords.filter(r => r.participation_type === 'NOT_PARTICIPATED').length;
            const missingCount = finalRecords.filter(r => r.participation_type === 'MISSING_LEETCODE_USERNAME').length;
            const virtCount = finalRecords.filter(r => r.participation_type === 'VIRTUAL').length;

            const scopedSummary = isFacultyRole
              ? {
                  ...summaryData,
                  totalStudents: finalRecords.length,
                  publicParticipants: pubCount,
                  participantCount: pubCount + virtCount,
                  virtualParticipants: virtCount,
                  notParticipated: notAttCount,
                  missingUsername: missingCount,
                }
              : summaryData;

            localStorage.setItem(`cache_prev_panel_${userScope}_${latestSessionId}_v34`, JSON.stringify({
              v: 'v34',
              summary: {
                session_id: scopedSummary.sessionId,
                contest_slug: scopedSummary.contestId || `weekly-contest-${scopedSummary.contestNumber}`,
                contest_title: scopedSummary.contestName,
                target_date_ist: scopedSummary.sessionDate,
                validation_status: scopedSummary.status,
                publish_status: scopedSummary.status,
                cache_state: 'HIT',
                dataset_version: 1,
                sync_id: 'live',
                sync_started_at: '',
                metrics: {
                  PUBLIC: scopedSummary.publicParticipants ?? 0,
                  VIRTUAL: scopedSummary.virtualParticipants ?? 0,
                  NOT_PARTICIPATED: scopedSummary.notParticipated ?? 0,
                  NOT_VERIFIED: scopedSummary.pendingVerification ?? 0,
                  MISSING_LEETCODE_USERNAME: scopedSummary.missingUsername ?? 0,
                  TOTAL_STUDENTS: scopedSummary.totalStudents || finalRecords.length,
                }
              },
              records: finalRecords,
              ts: Date.now()
            }));
          }
        } catch (e) {
          // Ignore quota errors
        }
      }
    } catch (err: any) {
      if (!silent) {
        setError(err?.response?.data?.detail || err?.message || 'Failed to load Previous Week Contest data.');
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
      if (forceSync) {
        setSyncing(false);
      }
    }
  };

  // Initial load when sessionId prop changes or mounts
  useEffect(() => {
    // 1. Try instant hydration for the specific target sessionId if available
    try {
      if (sessionId) {
        if (isFacultyRole) {
          localStorage.removeItem(`cache_prev_panel_${sessionId}`);
        }
        const stored = localStorage.getItem(`cache_prev_panel_${userScope}_${sessionId}_v18`);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed.v === 'v18' && parsed.summary) {
            setSummary(parsed.summary);
            setLoading(false);
          } else {
            localStorage.removeItem(`cache_prev_panel_${userScope}_${sessionId}_v18`);
          }
          if (parsed.v === 'v18' && parsed.records && Array.isArray(parsed.records)) {
            const safeRecords = parsed.records;
            setRecords(safeRecords);
          }
        }
      } else {
        setSummary(null);
        setRecords([]);
      }
    } catch (e) {}

    fetchPreviousWeekData();

    // Safety timeout: Never keep loading spinner stuck for more than 1.2s under any network condition
    const safetyTimer = setTimeout(() => {
      setLoading(false);
    }, 1200);

    return () => clearTimeout(safetyTimer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Silent automatic background polling: ONLY for active live contests (every 30 seconds), never poll finalized past contests
  useEffect(() => {
    if (!isLiveContest) return;

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchPreviousWeekData(false, true);
      }
    }, 30000);

    return () => clearInterval(interval);
  }, [sessionId, isLiveContest]);

  const handleSimulateStep = async (studentId: number, currentSolved: number) => {
    try {
      setSimulatingStudentId(studentId);
      const nextTarget = (currentSolved % 4) + 1;
      await api.post('/contests/live/simulate-step', {
        student_id: studentId,
        target_solved: nextTarget
      });
      // Quick silent re-fetch
      setTimeout(() => fetchPreviousWeekData(false, true), 300);
    } catch (err) {
      console.error('Simulate step failed:', err);
    } finally {
      setTimeout(() => setSimulatingStudentId(null), 500);
    }
  };

  const getDeptInfo = (code: string) => {
    const c = (code || '').toUpperCase().trim();
    if (c.includes('IOT') || c.includes('CI') || c.includes('INTERNET OF THINGS')) {
      return {
        key: 'CSE(IOT)',
        code: 'CSE(IOT)',
        label: 'Computer Science & Engg (IoT)',
        color: 'text-amber-700 bg-amber-50 dark:bg-amber-950 dark:text-amber-300 border-amber-200 dark:border-amber-800'
      };
    }
    if (c.includes('CYBER') || c === 'CSE(CS)' || (c.includes('CS') && !c.includes('IOT'))) {
      return {
        key: 'CSE(CS)',
        code: 'CSE(CS)',
        label: 'Computer Science & Engg (Cyber Security)',
        color: 'text-blue-700 bg-blue-50 dark:bg-blue-950 dark:text-blue-300 border-blue-200 dark:border-blue-800'
      };
    }
    if (c === 'IT' || c.includes('INFORMATION')) {
      return {
        key: 'IT',
        code: 'IT',
        label: 'Information Technology',
        color: 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
      };
    }
    if (c === 'CSE' || c.includes('COMPUTER SCIENCE')) {
      return {
        key: 'CSE',
        code: 'CSE',
        label: 'Computer Science & Engineering',
        color: 'text-indigo-700 bg-indigo-50 dark:bg-indigo-950 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
      };
    }
    if (c === 'ECE' || c.includes('ELECTRONICS')) {
      return {
        key: 'ECE',
        code: 'ECE',
        label: 'Electronics & Communication Engg',
        color: 'text-purple-700 bg-purple-50 dark:bg-purple-950 dark:text-purple-300 border-purple-200 dark:border-purple-800'
      };
    }
    if (c === 'EEE' || c.includes('ELECTRICAL')) {
      return {
        key: 'EEE',
        code: 'EEE',
        label: 'Electrical & Electronics Engg',
        color: 'text-yellow-700 bg-yellow-50 dark:bg-yellow-950 dark:text-yellow-300 border-yellow-200 dark:border-yellow-800'
      };
    }
    if (c === 'MECH' || c.includes('MECHANICAL')) {
      return {
        key: 'MECH',
        code: 'MECH',
        label: 'Mechanical Engineering',
        color: 'text-rose-700 bg-rose-50 dark:bg-rose-950 dark:text-rose-300 border-rose-200 dark:border-rose-800'
      };
    }
    if (c && c !== 'ALL') {
      return {
        key: c,
        code: c.length > 8 ? c.substring(0, 8) : c,
        label: code,
        color: 'text-slate-700 bg-slate-50 dark:bg-slate-900 dark:text-slate-300 border-slate-200 dark:border-slate-800'
      };
    }
    return {
      key: 'ALL',
      code: 'ALL',
      label: 'All Departments',
      color: 'text-indigo-700 bg-indigo-50 dark:bg-indigo-950 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
    };
  };

  const deptOptions = useMemo(() => {
    const optsMap = new Map<string, { value: string; label: string; code: string; color: string }>();

    if (isFacultyRole) {
      optsMap.set('ALL', {
        value: 'ALL',
        label: 'My Allocated Mentees',
        code: 'MENTEES',
        color: 'text-indigo-700 bg-indigo-50 dark:bg-indigo-950 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
      });
      optsMap.set('CSE(CS)', {
        value: 'CSE(CS)',
        label: 'Computer Science & Engg (Cyber Security)',
        code: 'CSE(CS)',
        color: 'text-blue-700 bg-blue-50 dark:bg-blue-950 dark:text-blue-300 border-blue-200 dark:border-blue-800'
      });
      return Array.from(optsMap.values());
    }

    // Always add 'ALL' option first
    optsMap.set('ALL', {
      value: 'ALL',
      label: 'All Departments',
      code: 'ALL',
      color: 'text-indigo-700 bg-indigo-50 dark:bg-indigo-950 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
    });

    records.forEach((r) => {
      if (r.department_name) {
        const info = getDeptInfo(r.department_name);
        if (info.key !== 'ALL' && !optsMap.has(info.key)) {
          optsMap.set(info.key, {
            value: info.key,
            label: info.label,
            code: info.code,
            color: info.color
          });
        }
      }
    });

    return Array.from(optsMap.values());
  }, [records, isFacultyRole]);

  const collegeOptions = useMemo(() => [
    { value: 'ALL' as const, label: 'All Campus Colleges', shortLabel: 'All Colleges', code: 'ALL', color: 'text-brand-700 bg-brand-50 dark:bg-brand-950 dark:text-brand-300 border-brand-200 dark:border-brand-800', desc: 'All affiliated institutions (NEC & NCT)' },
    { value: 'NEC' as const, label: 'Nandha Engineering College (Autonomous)', shortLabel: 'NEC Campus', code: 'NEC', color: 'text-indigo-700 bg-indigo-50 dark:bg-indigo-950 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800', desc: 'Main Campus • Autonomous' },
    { value: 'NCT' as const, label: 'Nandha College of Technology', shortLabel: 'NCT Campus', code: 'NCT', color: 'text-teal-700 bg-teal-50 dark:bg-teal-950 dark:text-teal-300 border-teal-200 dark:border-teal-800', desc: 'Technology Campus' },
  ], []);

  const yearOptions = useMemo(() => [
    { value: 'ALL', label: 'All Academic Years', shortLabel: 'All Years', code: 'ALL', color: 'text-purple-700 bg-purple-50 dark:bg-purple-950 dark:text-purple-300 border-purple-200 dark:border-purple-800', desc: 'All batches and cohorts' },
    { value: 'I',   label: '1st Year',  shortLabel: '1st Year',   code: '1st',   color: 'text-sky-700 bg-sky-50 dark:bg-sky-950 dark:text-sky-300 border-sky-200 dark:border-sky-800', desc: 'Batch 2026 – 2030' },
    { value: 'II',  label: '2nd Year', shortLabel: '2nd Year',  code: '2nd',  color: 'text-indigo-700 bg-indigo-50 dark:bg-indigo-950 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800', desc: 'Batch 2025 – 2029' },
    { value: 'III', label: '3rd Year', shortLabel: '3rd Year',  code: '3rd', color: 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800', desc: 'Batch 2024 – 2028' },
    { value: 'IV',  label: '4th Year', shortLabel: '4th Year', code: '4th',  color: 'text-amber-700 bg-amber-50 dark:bg-amber-950 dark:text-amber-300 border-amber-200 dark:border-amber-800', desc: 'Batch 2023 – 2027' },
  ], []);

  const filteredDeptOptions = useMemo(() => {
    if (!deptSearchText.trim()) return deptOptions;
    const q = deptSearchText.toLowerCase().trim();
    return deptOptions.filter(opt =>
      opt.label.toLowerCase().includes(q) ||
      opt.code.toLowerCase().includes(q) ||
      opt.value.toLowerCase().includes(q)
    );
  }, [deptOptions, deptSearchText]);

  const absentStudentsTargetCount = useMemo(() => {
    return records.filter(r => {
      const isAbsent = r.participation_type === 'NOT_PARTICIPATED' || r.participation_type === 'NOT_VERIFIED' || (r.problems_solved ?? 0) === 0;
      if (!isAbsent) return false;
      if (broadcastDept !== 'ALL') {
        const deptVal = r.department_name || r.department || '';
        const info = getDeptInfo(deptVal);
        if (info.code !== broadcastDept && info.key !== broadcastDept && deptVal !== broadcastDept) return false;
      }
      if (broadcastYear !== 'ALL') {
        const normY = normalizeYear(r.year_level, r.reg_no);
        if (normY !== broadcastYear) return false;
      }
      return true;
    }).length;
  }, [records, broadcastDept, broadcastYear]);

  const handleSendAbsenteeBroadcast = async () => {
    if (broadcasting) return;
    setBroadcasting(true);
    setBroadcastResult(null);
    triggerHaptic('medium');

    try {
      const latestSessionId = summary?.session_id || sessionId;
      const res = await api.post('/notifications/remind-absent-students', {
        session_id: latestSessionId,
        custom_title: broadcastTitle.trim() || undefined,
        custom_message: broadcastMessage.trim() || undefined,
        target_department: broadcastDept,
        target_year: broadcastYear,
        send_email: sendEmailFlag
      });

      if (res.data?.success) {
        playCelebrationChime();
        triggerConfetti({ particleCount: 140, playSound: false });
        setBroadcastResult(res.data);
      } else {
        playNotificationChime();
        setBroadcastResult({ success: false, message: res.data?.message || 'Broadcast failed' });
      }
    } catch (err: any) {
      playNotificationChime();
      setBroadcastResult({
        success: false,
        message: err?.response?.data?.detail || err?.message || 'Error dispatching broadcast.'
      });
    } finally {
      setBroadcasting(false);
    }
  };

  const getParticipationCategory = (r: ParticipationRecord): 'PUBLIC' | 'VIRTUAL' | 'NOT_PARTICIPATED' | 'NOT_VERIFIED' | 'MISSING_LEETCODE_USERNAME' => {
    const isMissing = r.participation_type === 'MISSING_LEETCODE_USERNAME' || !r.leetcode_username || r.leetcode_username.trim() === '' || r.leetcode_username === 'USERNAME_NOT_FOUND' || r.leetcode_username === 'UNLINKED' || r.leetcode_username === 'NO_HANDLE';
    if (isMissing) return 'MISSING_LEETCODE_USERNAME';

    const pType = (r.participation_type as string) || '';
    if (pType === 'PUBLIC' || pType === 'PUBLIC_ATTENDED' || (r.problems_solved > 0 && !pType.includes('VIRTUAL'))) return 'PUBLIC';
    if (pType === 'VIRTUAL' || pType === 'VIRTUAL_ATTENDED') return 'VIRTUAL';
    if (pType === 'NOT_VERIFIED' || r.verification_status === 'NOT_VERIFIED' || r.verification_status === 'PENDING') return 'NOT_VERIFIED';
    return 'NOT_PARTICIPATED';
  };

  // Reset page to 1 whenever active filters change
  useEffect(() => {
    setPage(1);
  }, [selectedTypeFilter, selectedCollegeFilter, selectedDeptFilter, selectedYearFilter, searchTerm]);

  const filteredRecords = useMemo(() => {
    const isTypeAll = selectedTypeFilter === 'ALL';
    const isDeptAll = selectedDeptFilter === 'ALL';
    const isYearAll = selectedYearFilter === 'ALL';
    const targetDept = selectedDeptFilter.toUpperCase().trim();
    const targetYear = selectedYearFilter.toUpperCase().trim();
    const query = deferredSearchTerm.toLowerCase().trim();
    const cleanQuery = query ? query.replace(/[^a-z0-9]/g, '') : '';
    const hasSearch = query !== '';

    return records.filter((r) => {

      if (selectedCollegeFilter !== 'ALL') {
        const studentCollege = deriveStudentCollege(r);
        if (studentCollege !== selectedCollegeFilter) return false;
      }
      if (!isTypeAll) {
        if (getParticipationCategory(r) !== selectedTypeFilter) return false;
      }
      if (!isDeptAll) {
        const info = getDeptInfo(r.department_name || '');
        const dName = (r.department_name || '').toUpperCase().trim();
        if (info.key.toUpperCase() !== targetDept && dName !== targetDept) {
          return false;
        }
      }
      if (!isYearAll) {
        const studentYear = normalizeYear(r.year_level, r.reg_no);
        if (studentYear !== targetYear) {
          return false;
        }
      }
      if (hasSearch) {
        if (r.student_name.toLowerCase().includes(query)) return true;
        if (r.reg_no.toLowerCase().includes(query)) return true;
        if ((r.leetcode_username || '').toLowerCase().includes(query)) return true;
        if ((r.department_name || '').toLowerCase().includes(query)) return true;
        
        if (cleanQuery) {
          const cleanReg = r._clean_reg || r.reg_no.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (cleanReg.includes(cleanQuery)) return true;
        }
        return false;
      }
      return true;
    });
  }, [records, selectedTypeFilter, selectedCollegeFilter, selectedDeptFilter, selectedYearFilter, deferredSearchTerm, isFacultyRole]);

  // Dynamically calculate metrics directly from real-time records state
  const dynamicMetrics = useMemo(() => {
    const counts = {
      PUBLIC: 0,
      VIRTUAL: 0,
      NOT_PARTICIPATED: 0,
      NOT_VERIFIED: 0,
      MISSING_LEETCODE_USERNAME: 0,
      TOTAL_STUDENTS: 0,
    };
    records.forEach(r => {
      if (selectedCollegeFilter !== 'ALL') {
        const studentCollege = deriveStudentCollege(r);
        if (studentCollege !== selectedCollegeFilter) return;
      }
      if (selectedDeptFilter !== 'ALL') {
        const info = getDeptInfo(r.department_name || '');
        const dName = (r.department_name || '').toUpperCase().trim();
        const targetDept = selectedDeptFilter.toUpperCase().trim();
        if (info.key.toUpperCase() !== targetDept && dName !== targetDept) {
          return;
        }
      }
      if (selectedYearFilter !== 'ALL') {
        const studentYear = normalizeYear(r.year_level, r.reg_no);
        const targetYear = selectedYearFilter.toUpperCase().trim();
        if (studentYear !== targetYear) {
          return;
        }
      }
      const cat = getParticipationCategory(r);
      counts[cat]++;
    });
    counts.TOTAL_STUDENTS = counts.PUBLIC + counts.VIRTUAL + counts.NOT_PARTICIPATED + counts.NOT_VERIFIED + counts.MISSING_LEETCODE_USERNAME;

    if (records.length === 0 && summary?.metrics) {
      if (isFacultyRole) {
        return {
          ...summary.metrics,
          TOTAL_STUDENTS: Math.min(20, summary.metrics.TOTAL_STUDENTS),
        };
      }
      return summary.metrics;
    }
    return counts;
  }, [records, summary?.metrics, selectedCollegeFilter, selectedDeptFilter, selectedYearFilter, isFacultyRole]);

  if (loading && !summary) {
    return (
      <div className="p-8 text-center bg-white dark:bg-navy-950 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <RefreshCw className="w-8 h-8 text-indigo-500 animate-spin mx-auto" />
        <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
          Discovering & Analyzing LeetCode Contest Telemetry...
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6 pb-52 sm:pb-32 px-1 sm:px-0">

      {/* Sleek Compact Action Toolbar (Single-line modern telemetry bar) */}
      <div className="flex items-center justify-between gap-2.5 p-2.5 sm:p-3 rounded-2xl bg-white/90 dark:bg-navy-950/90 backdrop-blur-md border border-slate-200/80 dark:border-navy-800 shadow-xs mb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative flex items-center justify-center shrink-0">
            <span className={`w-2.5 h-2.5 rounded-full ${wsStatus === 'LIVE' ? 'bg-emerald-500' : 'bg-indigo-500'} shrink-0`} />
            <span className={`absolute w-2.5 h-2.5 rounded-full ${wsStatus === 'LIVE' ? 'bg-emerald-500' : 'bg-indigo-500'} animate-ping opacity-75`} />
          </div>
          <div className="min-w-0 flex flex-col justify-center">
            <div className="flex items-center gap-2">
              <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100 truncate">
                {summary?.contest_title || 'Contest Telemetry'}
              </span>
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 text-slate-600 dark:text-slate-300 text-[10px] font-mono font-bold shrink-0">
                <Calendar className="w-3 h-3 text-indigo-500" />
                <span>{summary?.target_date_ist ? `Target: ${summary.target_date_ist}` : 'Live'}</span>
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate mt-0.5">
              <span className="sm:hidden inline-flex items-center gap-1 font-mono font-bold text-slate-600 dark:text-slate-300">
                <Calendar className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
                <span>{summary?.target_date_ist || 'Live'}</span>
              </span>
              <span className="sm:hidden text-slate-300 dark:text-slate-600">•</span>
              <span className="hidden sm:inline">Real-time Ingestion</span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-600">•</span>
              <span className="font-mono text-slate-600 dark:text-slate-300 font-semibold truncate">
                {lastSyncAt ? `Synced ${lastSyncAt}` : 'Live Auto-Sync'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => {
              triggerHaptic('medium');
              fetchPreviousWeekData(true);
            }}
            disabled={syncing}
            className="h-8 sm:h-9 px-3 sm:px-3.5 rounded-xl bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-500 hover:to-brand-600 text-white text-xs font-black shadow-xs hover:shadow-md transition-all flex items-center gap-1.5 sm:gap-2 disabled:opacity-50 cursor-pointer active:scale-95 touch-manipulation whitespace-nowrap shadow-brand-500/20"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>
              {syncing ? (
                <>
                  <span className="sm:hidden">Syncing...</span>
                  <span className="hidden sm:inline">
                    {selectedDeptFilter !== 'ALL' || selectedYearFilter !== 'ALL'
                      ? `Re-Syncing (${selectedDeptFilter !== 'ALL' ? selectedDeptFilter : 'All'} • ${selectedYearFilter !== 'ALL' ? `${selectedYearFilter} Yr` : 'All'})...`
                      : 'Re-Syncing Live...'}
                  </span>
                </>
              ) : (
                <>
                  <span className="sm:hidden">Force Sync</span>
                  <span className="hidden sm:inline">
                    {selectedDeptFilter !== 'ALL' || selectedYearFilter !== 'ALL'
                      ? `Force Sync (${selectedDeptFilter !== 'ALL' ? selectedDeptFilter : 'All'} • ${selectedYearFilter !== 'ALL' ? `${selectedYearFilter} Yr` : 'All'})`
                      : 'Force Live Re-Sync'}
                  </span>
                </>
              )}
            </span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Summary KPI Cards Grid — Perfectly Balanced Symmetrical Grid (2-col mobile with full-width 5th card, 5-col desktop) */}
      <div className="w-full px-0.5 sm:px-0">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-3 p-0.5">
          {/* Card 1: PUBLIC / LIVE */}
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); setSelectedTypeFilter('PUBLIC'); }}
            className={`p-3 sm:p-4 rounded-2xl border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between group active:scale-[0.98] overflow-hidden ${
              selectedTypeFilter === 'PUBLIC'
                ? 'bg-gradient-to-br from-emerald-50 to-emerald-100/80 dark:from-emerald-950/70 dark:to-emerald-900/50 border-emerald-500 ring-2 ring-emerald-500/40 shadow-md'
                : 'bg-emerald-50/50 dark:bg-emerald-950/25 border-emerald-200/80 dark:border-emerald-800/40 hover:border-emerald-400 hover:shadow-md'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] sm:text-[10.5px] font-black uppercase text-emerald-800 dark:text-emerald-300 tracking-wider truncate">Public / Live</span>
              <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Award className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="mt-2 sm:mt-2.5 flex items-baseline justify-between">
              <p className="text-xl sm:text-2xl md:text-3xl font-black font-mono text-emerald-600 dark:text-emerald-400">
                {dynamicMetrics.PUBLIC}
              </p>
              {selectedTypeFilter === 'PUBLIC' && (
                <span className="px-1.5 py-0.5 rounded text-[8.5px] sm:text-[9px] font-black uppercase bg-emerald-600 text-white">Active</span>
              )}
            </div>
          </button>

          {/* Card 2: VIRTUAL PRACTICE */}
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); setSelectedTypeFilter('VIRTUAL'); }}
            className={`p-3 sm:p-4 rounded-2xl border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between group active:scale-[0.98] overflow-hidden ${
              selectedTypeFilter === 'VIRTUAL'
                ? 'bg-gradient-to-br from-purple-50 to-purple-100/80 dark:from-purple-950/70 dark:to-purple-900/50 border-purple-500 ring-2 ring-purple-500/40 shadow-md'
                : 'bg-purple-50/50 dark:bg-purple-950/25 border-purple-200/80 dark:border-purple-800/40 hover:border-purple-400 hover:shadow-md'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] sm:text-[10.5px] font-black uppercase text-purple-800 dark:text-purple-300 tracking-wider truncate">Virtual Practice</span>
              <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                <Activity className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="mt-2 sm:mt-2.5 flex items-baseline justify-between">
              <p className="text-xl sm:text-2xl md:text-3xl font-black font-mono text-purple-600 dark:text-purple-400">
                {dynamicMetrics.VIRTUAL}
              </p>
              {selectedTypeFilter === 'VIRTUAL' && (
                <span className="px-1.5 py-0.5 rounded text-[8.5px] sm:text-[9px] font-black uppercase bg-purple-600 text-white">Active</span>
              )}
            </div>
          </button>

          {/* Card 3: NOT ATTENDED */}
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); setSelectedTypeFilter('NOT_PARTICIPATED'); }}
            className={`p-3 sm:p-4 rounded-2xl border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between group active:scale-[0.98] overflow-hidden ${
              selectedTypeFilter === 'NOT_PARTICIPATED'
                ? 'bg-gradient-to-br from-rose-50 to-rose-100/80 dark:from-rose-950/70 dark:to-rose-900/50 border-rose-500 ring-2 ring-rose-500/40 shadow-md'
                : 'bg-rose-50/50 dark:bg-rose-950/25 border-rose-200/80 dark:border-rose-800/40 hover:border-rose-400 hover:shadow-md'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] sm:text-[10.5px] font-black uppercase text-rose-800 dark:text-rose-300 tracking-wider truncate">Not Attended</span>
              <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <UserX className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="mt-2 sm:mt-2.5 flex items-baseline justify-between">
              <p className="text-xl sm:text-2xl md:text-3xl font-black font-mono text-rose-600 dark:text-rose-400">
                {dynamicMetrics.NOT_PARTICIPATED}
              </p>
              {selectedTypeFilter === 'NOT_PARTICIPATED' && (
                <span className="px-1.5 py-0.5 rounded text-[8.5px] sm:text-[9px] font-black uppercase bg-rose-600 text-white">Active</span>
              )}
            </div>
          </button>

          {/* Card 4: PENDING VERIFICATION */}
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); setSelectedTypeFilter('NOT_VERIFIED'); }}
            className={`p-3 sm:p-4 rounded-2xl border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between group active:scale-[0.98] overflow-hidden ${
              selectedTypeFilter === 'NOT_VERIFIED'
                ? 'bg-gradient-to-br from-amber-50 to-amber-100/80 dark:from-amber-950/70 dark:to-amber-900/50 border-amber-500 ring-2 ring-amber-500/40 shadow-md'
                : 'bg-amber-50/50 dark:bg-amber-950/25 border-amber-200/80 dark:border-amber-800/40 hover:border-amber-400 hover:shadow-md'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] sm:text-[10.5px] font-black uppercase text-amber-800 dark:text-amber-300 tracking-wider leading-tight">
                <span className="sm:hidden">Pending Verify</span>
                <span className="hidden sm:inline">Pending Verification</span>
              </span>
              <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <HelpCircle className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="mt-2 sm:mt-2.5 flex items-baseline justify-between">
              <p className="text-xl sm:text-2xl md:text-3xl font-black font-mono text-amber-600 dark:text-amber-400">
                {dynamicMetrics.NOT_VERIFIED}
              </p>
              {selectedTypeFilter === 'NOT_VERIFIED' && (
                <span className="px-1.5 py-0.5 rounded text-[8.5px] sm:text-[9px] font-black uppercase bg-amber-600 text-white">Active</span>
              )}
            </div>
          </button>

          {/* Card 5: NO LEETCODE HANDLE — col-span-2 on mobile so NO awkward gaps! */}
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); setSelectedTypeFilter('MISSING_LEETCODE_USERNAME'); }}
            className={`col-span-2 sm:col-span-1 p-3 sm:p-4 rounded-2xl border text-left transition-all duration-200 cursor-pointer flex flex-row sm:flex-col justify-between items-center sm:items-stretch group active:scale-[0.98] overflow-hidden ${
              selectedTypeFilter === 'MISSING_LEETCODE_USERNAME'
                ? 'bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-800 dark:to-slate-900 border-slate-500 ring-2 ring-slate-500/40 shadow-md'
                : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/80 dark:border-slate-800 hover:border-slate-400 hover:shadow-md'
            }`}
          >
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-slate-500/15 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-3.5 h-3.5" />
              </div>
              <div>
                <span className="text-[10px] sm:text-[10.5px] font-black uppercase text-slate-800 dark:text-slate-300 tracking-wider block">No LeetCode Handle</span>
                <span className="text-[9.5px] text-slate-500 dark:text-slate-400 font-medium sm:hidden">Unlinked Profiles</span>
              </div>
            </div>
            <div className="mt-0 sm:mt-2.5 flex items-baseline gap-2">
              <p className="text-xl sm:text-2xl md:text-3xl font-black font-mono text-slate-800 dark:text-slate-200">
                {dynamicMetrics.MISSING_LEETCODE_USERNAME}
              </p>
              {selectedTypeFilter === 'MISSING_LEETCODE_USERNAME' && (
                <span className="px-1.5 py-0.5 rounded text-[8.5px] sm:text-[9px] font-black uppercase bg-slate-700 text-white">Active</span>
              )}
            </div>
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="space-y-3 p-3.5 sm:p-4 bg-white dark:bg-navy-950 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
        {/* Search Bar + Filters Row */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          {/* Search Input */}
          <div className="w-full sm:max-w-md lg:max-w-lg shrink-0">
            <ModernSearchInput
              placeholder={isMobile ? "Search student, reg no, handle..." : "Search student, reg no, or LeetCode username..."}
              value={searchTerm}
              onChange={(val) => setSearchTerm(val)}
            />
          </div>

          {/* Department and Academic Year Selector Boxes */}
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
                        {/* 0. College Campus Box — Admin & Management only */}
            {isGlobalAccess && (() => {
              const currentCollegeObj = collegeOptions.find(o => o.value === selectedCollegeFilter) || collegeOptions[0];
              const isCollegeActive = selectedCollegeFilter !== 'ALL';
              const collegeLabel = isMobile && currentCollegeObj.value === 'ALL' ? 'All Colleges' : (currentCollegeObj.shortLabel || currentCollegeObj.label);

              return (
                <div
                  className="col-span-2 sm:col-span-1 relative flex-1 min-w-0 sm:flex-initial"
                  onBlur={(e) => { 
                    if (!isMobile && !e.currentTarget.contains(e.relatedTarget as Node)) {
                      setCollegeDropdownOpen(false); 
                    }
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setCollegeDropdownOpen(p => !p);
                      setDeptDropdownOpen(false);
                      setYearDropdownOpen(false);
                    }}
                    className={`w-full sm:w-44 sm:min-w-[170px] h-10 min-h-[40px] flex items-center justify-between sm:justify-start gap-1.5 sm:gap-2 px-2.5 py-1.5 rounded-xl border shadow-xs text-left transition-all active:scale-[0.97] focus:outline-none cursor-pointer ${
                      collegeDropdownOpen
                        ? 'border-brand-500 ring-2 ring-brand-500/20 bg-brand-50/70 dark:bg-brand-950/50'
                        : isCollegeActive
                        ? 'border-brand-400 bg-brand-50/40 dark:bg-brand-950/30 text-brand-900 dark:text-brand-200 ring-1 ring-brand-400/30'
                        : 'bg-slate-50 dark:bg-navy-950 border-slate-200 dark:border-slate-700 hover:border-brand-300'
                    }`}
                    title={`Filter by College: ${currentCollegeObj.label}`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <School className={`w-3.5 h-3.5 shrink-0 ${isCollegeActive ? 'text-brand-600 dark:text-brand-400' : 'text-brand-500'}`} />
                      <span className={`text-[9.5px] font-black px-1.5 py-0.5 rounded-md shrink-0 border ${currentCollegeObj.color}`}>{currentCollegeObj.code}</span>
                      <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate flex-1">{collegeLabel}</span>
                    </div>
                    <ChevronDown className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${collegeDropdownOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {/* Desktop Dropdown Popover */}
                  {!isMobile && collegeDropdownOpen && (
                    <div className="absolute z-50 top-full left-0 mt-1.5 w-64 max-w-[calc(100vw-2.5rem)] bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl overflow-hidden py-1 animate-scale-in">
                      <div className="px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-navy-800 flex items-center justify-between">
                        <span>Select College Campus</span>
                        {isCollegeActive && (
                          <button
                            type="button"
                            onClick={() => { setSelectedCollegeFilter('ALL'); setCollegeDropdownOpen(false); }}
                            className="text-brand-600 dark:text-brand-400 hover:underline cursor-pointer lowercase font-medium"
                          >
                            clear
                          </button>
                        )}
                      </div>
                      <div className="max-h-60 overflow-y-auto">
                        {collegeOptions.map(opt => (
                          <button
                            key={opt.value}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => { 
                              triggerHaptic('light');
                              setSelectedCollegeFilter(opt.value); 
                              setCollegeDropdownOpen(false); 
                            }}
                            className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-navy-800 cursor-pointer ${selectedCollegeFilter === opt.value ? 'bg-brand-50/80 dark:bg-brand-950/60' : ''}`}
                          >
                            <School className="w-3.5 h-3.5 text-brand-400 shrink-0" />
                            <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-md shrink-0 border ${opt.color}`}>{opt.code}</span>
                            <div className="flex flex-col min-w-0 flex-1">
                              <span className={`text-xs truncate ${selectedCollegeFilter === opt.value ? 'text-brand-950 dark:text-brand-200 font-extrabold' : 'text-slate-800 dark:text-slate-200 font-semibold'}`}>{opt.shortLabel}</span>
                              <span className="text-[10px] text-slate-600 dark:text-slate-400 truncate">{opt.desc}</span>
                            </div>
                            {selectedCollegeFilter === opt.value && <Check className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400 shrink-0" />}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* 1. Department Box */}
            {(() => {
              const currentObj = deptOptions.find(o => o.value === selectedDeptFilter) || deptOptions[0];
              const isDeptActive = selectedDeptFilter !== 'ALL';
              const deptLabel = isMobile && currentObj.value === 'ALL' ? 'All Depts' : currentObj.label;

              return (
                <div
                  className="relative flex-1 min-w-0 sm:flex-initial"
                  onBlur={(e) => { 
                    if (!isMobile && !e.currentTarget.contains(e.relatedTarget as Node)) {
                      setDeptDropdownOpen(false); 
                    }
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setDeptDropdownOpen(p => !p);
                      setYearDropdownOpen(false);
                      setCollegeDropdownOpen(false);
                    }}
                    className={`w-full sm:w-44 sm:min-w-[170px] h-10 min-h-[40px] flex items-center justify-between sm:justify-start gap-1.5 sm:gap-2 px-2.5 py-1.5 rounded-xl border shadow-xs text-left transition-all active:scale-[0.97] focus:outline-none cursor-pointer ${
                      deptDropdownOpen
                        ? 'border-indigo-500 ring-2 ring-indigo-500/20 bg-indigo-50/70 dark:bg-indigo-950/50'
                        : isDeptActive
                        ? 'border-indigo-400 bg-indigo-50/40 dark:bg-indigo-950/30 text-indigo-900 dark:text-indigo-200 ring-1 ring-indigo-400/30'
                        : 'bg-slate-50 dark:bg-navy-950 border-slate-200 dark:border-slate-700 hover:border-indigo-300'
                    }`}
                    title={`Filter by Department: ${currentObj.label}`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <Building2 className={`w-3.5 h-3.5 shrink-0 ${isDeptActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-indigo-500'}`} />
                      <span className={`text-[9.5px] font-black px-1.5 py-0.5 rounded-md shrink-0 border ${currentObj.color}`}>{currentObj.code}</span>
                      <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate flex-1">{deptLabel}</span>
                    </div>
                    <ChevronDown className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${deptDropdownOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {/* Desktop Dropdown Popover */}
                  {!isMobile && deptDropdownOpen && (
                    <div className="absolute z-50 top-full left-0 mt-1.5 w-72 max-w-[calc(100vw-2.5rem)] bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl overflow-hidden py-1 animate-scale-in">
                      <div className="px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-navy-800 flex items-center justify-between">
                        <span>Select Department</span>
                        {isDeptActive && (
                          <button
                            type="button"
                            onClick={() => { setSelectedDeptFilter('ALL'); setDeptDropdownOpen(false); }}
                            className="text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer lowercase font-medium"
                          >
                            clear
                          </button>
                        )}
                      </div>
                      <div className="max-h-60 overflow-y-auto">
                        {deptOptions.map(opt => (
                          <button
                            key={opt.value}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => { 
                              triggerHaptic('light');
                              setSelectedDeptFilter(opt.value); 
                              setDeptDropdownOpen(false); 
                            }}
                            className={`w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-slate-50 dark:hover:bg-navy-800 cursor-pointer ${selectedDeptFilter === opt.value ? 'bg-indigo-50/80 dark:bg-indigo-950/60' : ''}`}
                          >
                            <Building2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                            <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-md shrink-0 border ${opt.color}`}>{opt.code}</span>
                            <span className={`text-xs truncate flex-1 ${selectedDeptFilter === opt.value ? 'text-indigo-950 dark:text-indigo-200 font-extrabold' : 'text-slate-800 dark:text-slate-200 font-semibold'}`}>{opt.label}</span>
                            {selectedDeptFilter === opt.value && <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* 2. Academic Year Box */}
            {(() => {
              const currentYearObj = yearOptions.find(o => o.value === selectedYearFilter) || yearOptions[0];
              const isYearActive = selectedYearFilter !== 'ALL';
              const yearLabel = isMobile && currentYearObj.value === 'ALL' ? 'All Years' : (currentYearObj.shortLabel || currentYearObj.label);

              return (
                <div
                  className="relative flex-1 min-w-0 sm:flex-initial"
                  onBlur={(e) => { 
                    if (!isMobile && !e.currentTarget.contains(e.relatedTarget as Node)) {
                      setYearDropdownOpen(false); 
                    }
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setYearDropdownOpen(p => !p);
                      setDeptDropdownOpen(false);
                      setCollegeDropdownOpen(false);
                    }}
                    className={`w-full sm:w-44 sm:min-w-[170px] h-10 min-h-[40px] flex items-center justify-between sm:justify-start gap-1.5 sm:gap-2 px-2.5 py-1.5 rounded-xl border shadow-xs text-left transition-all active:scale-[0.97] focus:outline-none cursor-pointer ${
                      yearDropdownOpen
                        ? 'border-purple-500 ring-2 ring-purple-500/20 bg-purple-50/70 dark:bg-purple-950/50'
                        : isYearActive
                        ? 'border-purple-400 bg-purple-50/40 dark:bg-purple-950/30 text-purple-900 dark:text-purple-200 ring-1 ring-purple-400/30'
                        : 'bg-slate-50 dark:bg-navy-950 border-slate-200 dark:border-slate-700 hover:border-purple-300'
                    }`}
                    title={`Filter by Academic Year: ${currentYearObj.label}`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <GraduationCap className={`w-3.5 h-3.5 shrink-0 ${isYearActive ? 'text-purple-600 dark:text-purple-400' : 'text-purple-500'}`} />
                      <span className={`text-[9.5px] font-black px-1.5 py-0.5 rounded-md shrink-0 border ${currentYearObj.color}`}>{currentYearObj.code}</span>
                      <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate flex-1">{yearLabel}</span>
                    </div>
                    <ChevronDown className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${yearDropdownOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {/* Desktop Dropdown Popover */}
                  {!isMobile && yearDropdownOpen && (
                    <div className="absolute z-50 top-full right-0 sm:left-0 sm:right-auto mt-1.5 w-60 max-w-[calc(100vw-2.5rem)] bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl overflow-hidden py-1 animate-scale-in">
                      <div className="px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-navy-800 flex items-center justify-between">
                        <span>Select Academic Year</span>
                        {isYearActive && (
                          <button
                            type="button"
                            onClick={() => { setSelectedYearFilter('ALL'); setYearDropdownOpen(false); }}
                            className="text-purple-600 dark:text-purple-400 hover:underline cursor-pointer lowercase font-medium"
                          >
                            clear
                          </button>
                        )}
                      </div>
                      <div className="max-h-60 overflow-y-auto">
                        {yearOptions.map(opt => (
                          <button
                            key={opt.value}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => { 
                              triggerHaptic('light');
                              setSelectedYearFilter(opt.value); 
                              setYearDropdownOpen(false); 
                            }}
                            className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-navy-800 cursor-pointer ${selectedYearFilter === opt.value ? 'bg-purple-50/80 dark:bg-purple-950/60' : ''}`}
                          >
                            <GraduationCap className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                            <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-md shrink-0 border ${opt.color}`}>{opt.code}</span>
                            <span className={`text-xs truncate flex-1 ${selectedYearFilter === opt.value ? 'text-purple-950 dark:text-purple-200 font-extrabold' : 'text-slate-800 dark:text-slate-200 font-semibold'}`}>{opt.label}</span>
                            {selectedYearFilter === opt.value && <Check className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          
          {/* ========================================================================= */}
          {/* NATIVE MOBILE UI: College Campus Bottom Sheet Drawer (Portaled to document.body) */}
          {/* ========================================================================= */}
          {typeof document !== 'undefined' && createPortal(
            <AnimatePresence>
              {isMobile && collegeDropdownOpen && (
                <div className="fixed inset-0 z-[100050] flex flex-col justify-end">
                  {/* Backdrop */}
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    onClick={() => setCollegeDropdownOpen(false)}
                    className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
                  />

                  {/* Bottom Sheet Drawer */}
                  <motion.div
                    initial={{ y: '100%' }}
                    animate={{ y: 0 }}
                    exit={{ y: '100%' }}
                    transition={{ type: 'spring', damping: 28, stiffness: 320 }}
                    className="relative z-10 w-full max-h-[85vh] bg-white dark:bg-navy-950 rounded-t-[28px] border-t border-slate-200 dark:border-white/10 shadow-2xl flex flex-col overflow-hidden text-slate-900 dark:text-white pb-[max(1.25rem,env(safe-area-inset-bottom,1.25rem))]"
                  >
                    {/* Pull Handle */}
                    <div className="pt-2.5 pb-1 flex justify-center cursor-pointer" onClick={() => setCollegeDropdownOpen(false)}>
                      <div className="w-12 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700 hover:bg-slate-400 transition-colors" />
                    </div>

                    {/* Header */}
                    <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-slate-100 dark:border-white/[0.08]">
                      <div className="flex items-center space-x-2.5">
                        <div className="w-9 h-9 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-400 border border-brand-500/20 flex items-center justify-center shrink-0">
                          <School className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-base font-black tracking-tight text-slate-900 dark:text-white font-display">
                            Select College Campus
                          </h3>
                          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            {collegeOptions.length} campus options
                          </p>
                        </div>
                      </div>

                      {/* Clear / Close Buttons */}
                      <div className="flex items-center gap-2">
                        {selectedCollegeFilter !== 'ALL' && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setSelectedCollegeFilter('ALL');
                              setCollegeDropdownOpen(false);
                            }}
                            className="text-xs font-bold text-brand-600 dark:text-brand-400 px-2 py-1 rounded-lg bg-brand-50 dark:bg-brand-950/60 border border-brand-200 dark:border-brand-800/60"
                          >
                            Reset
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setCollegeDropdownOpen(false)}
                          className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/10 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* College Options List */}
                    <div className="overflow-y-auto px-3.5 py-3 space-y-2 flex-1 min-h-0">
                      {collegeOptions.map((opt) => {
                        const isSelected = selectedCollegeFilter === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setSelectedCollegeFilter(opt.value);
                              setCollegeDropdownOpen(false);
                            }}
                            className={`w-full min-h-[56px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between text-left transition-all active:scale-[0.98] cursor-pointer ${
                              isSelected
                                ? 'bg-brand-50/90 dark:bg-brand-950/60 border-2 border-brand-500 dark:border-brand-500/80 shadow-xs'
                                : 'bg-slate-50/70 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.06] hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1 pr-2">
                              <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                                isSelected 
                                  ? 'bg-brand-600 text-white' 
                                  : 'bg-slate-200/70 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                              }`}>
                                <School className="w-4 h-4" />
                              </div>
                              <div className="flex flex-col min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-md border shrink-0 ${opt.color}`}>
                                    {opt.code}
                                  </span>
                                  {isSelected && (
                                    <span className="text-[9px] font-black uppercase tracking-wider text-brand-600 dark:text-brand-400">
                                      Active
                                    </span>
                                  )}
                                </div>
                                <span className={`text-xs mt-0.5 font-bold leading-snug break-words ${
                                  isSelected ? 'text-brand-950 dark:text-brand-100 font-extrabold' : 'text-slate-800 dark:text-slate-200'
                                }`}>
                                  {opt.label}
                                </span>
                                <span className="text-[10.5px] text-slate-400 dark:text-slate-500">
                                  {opt.desc}
                                </span>
                              </div>
                            </div>
                            {isSelected && (
                              <div className="w-6 h-6 rounded-full bg-brand-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                                <Check className="w-3.5 h-3.5 stroke-[3]" />
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                </div>
              )}
            </AnimatePresence>,
            document.body
          )}

          {/* ========================================================================= */}
          {/* NATIVE MOBILE UI: Department Bottom Sheet Drawer (Portaled to document.body) */}
          {/* ========================================================================= */}
          {typeof document !== 'undefined' && createPortal(
            <AnimatePresence>
              {isMobile && deptDropdownOpen && (
                <div className="fixed inset-0 z-[100050] flex flex-col justify-end">
                  {/* Backdrop */}
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    onClick={() => setDeptDropdownOpen(false)}
                    className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
                  />

                  {/* Bottom Sheet Drawer */}
                  <motion.div
                    initial={{ y: '100%' }}
                    animate={{ y: 0 }}
                    exit={{ y: '100%' }}
                    transition={{ type: 'spring', damping: 28, stiffness: 320 }}
                    className="relative z-10 w-full max-h-[85vh] bg-white dark:bg-navy-950 rounded-t-[28px] border-t border-slate-200 dark:border-white/10 shadow-2xl flex flex-col overflow-hidden text-slate-900 dark:text-white pb-[max(1.25rem,env(safe-area-inset-bottom,1.25rem))]"
                  >
                    {/* Pull Handle */}
                    <div className="pt-2.5 pb-1 flex justify-center cursor-pointer" onClick={() => setDeptDropdownOpen(false)}>
                      <div className="w-12 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700 hover:bg-slate-400 transition-colors" />
                    </div>

                    {/* Header */}
                    <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-slate-100 dark:border-white/[0.08]">
                      <div className="flex items-center space-x-2.5">
                        <div className="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 flex items-center justify-center shrink-0">
                          <Building2 className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-base font-black tracking-tight text-slate-900 dark:text-white font-display">
                            Select Department
                          </h3>
                          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            {deptOptions.length} departments available
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center space-x-2">
                        {selectedDeptFilter !== 'ALL' && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setSelectedDeptFilter('ALL');
                              setDeptDropdownOpen(false);
                            }}
                            className="flex items-center space-x-1 px-2.5 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-bold transition-all active:scale-95 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDeptDropdownOpen(false)}
                          className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-white transition-all cursor-pointer active:scale-95"
                          title="Close"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Quick Search inside Department Sheet */}
                    {deptOptions.length > 3 && (
                      <div className="px-4 py-2 border-b border-slate-100 dark:border-white/[0.06] bg-slate-50/50 dark:bg-navy-900/40">
                        <div className="relative flex items-center">
                          <input
                            type="text"
                            placeholder="Search dept name or code..."
                            value={deptSearchText}
                            onChange={(e) => setDeptSearchText(e.target.value)}
                            autoComplete="off"
                            className="w-full pl-9 pr-8 py-2 text-xs font-bold rounded-xl bg-white dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-indigo-500 transition-all"
                          />
                          <div className="pointer-events-none absolute left-3 text-slate-400">
                            <Search className="w-3.5 h-3.5" />
                          </div>
                          {deptSearchText && (
                            <button
                              type="button"
                              onClick={() => setDeptSearchText('')}
                              className="absolute right-2.5 text-slate-400 hover:text-rose-500 p-0.5"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Department Options List */}
                    <div className="overflow-y-auto px-3.5 py-2.5 space-y-1.5 flex-1 min-h-0">
                      {filteredDeptOptions.length === 0 ? (
                        <div className="py-8 text-center text-xs text-slate-400 font-medium">
                          No matching department found
                        </div>
                      ) : (
                        filteredDeptOptions.map((opt) => {
                          const isSelected = selectedDeptFilter === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => {
                                triggerHaptic('light');
                                setSelectedDeptFilter(opt.value);
                                setDeptDropdownOpen(false);
                              }}
                              className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between text-left transition-all active:scale-[0.98] cursor-pointer ${
                                isSelected
                                  ? 'bg-indigo-50/90 dark:bg-indigo-950/60 border-2 border-indigo-500 dark:border-indigo-500/80 shadow-xs'
                                  : 'bg-slate-50/70 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.06] hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0 flex-1 pr-2">
                                <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                                  isSelected 
                                    ? 'bg-indigo-600 text-white' 
                                    : 'bg-slate-200/70 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                                }`}>
                                  <Building2 className="w-4 h-4" />
                                </div>
                                <div className="flex flex-col min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-md border shrink-0 ${opt.color}`}>
                                      {opt.code}
                                    </span>
                                    {isSelected && (
                                      <span className="text-[9px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                                        Active
                                      </span>
                                    )}
                                  </div>
                                  <span className={`text-xs mt-0.5 font-bold leading-snug break-words ${
                                    isSelected ? 'text-indigo-950 dark:text-indigo-100 font-extrabold' : 'text-slate-800 dark:text-slate-200'
                                  }`}>
                                    {opt.label}
                                  </span>
                                </div>
                              </div>
                              {isSelected && (
                                <div className="w-6 h-6 rounded-full bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                                </div>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </motion.div>
                </div>
              )}
            </AnimatePresence>,
            document.body
          )}

          {/* ========================================================================= */}
          {/* NATIVE MOBILE UI: Academic Year Bottom Sheet Drawer (Portaled to document.body) */}
          {/* ========================================================================= */}
          {typeof document !== 'undefined' && createPortal(
            <AnimatePresence>
              {isMobile && yearDropdownOpen && (
                <div className="fixed inset-0 z-[100050] flex flex-col justify-end">
                  {/* Backdrop */}
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    onClick={() => setYearDropdownOpen(false)}
                    className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
                  />

                  {/* Bottom Sheet Drawer */}
                  <motion.div
                    initial={{ y: '100%' }}
                    animate={{ y: 0 }}
                    exit={{ y: '100%' }}
                    transition={{ type: 'spring', damping: 28, stiffness: 320 }}
                    className="relative z-10 w-full max-h-[85vh] bg-white dark:bg-navy-950 rounded-t-[28px] border-t border-slate-200 dark:border-white/10 shadow-2xl flex flex-col overflow-hidden text-slate-900 dark:text-white pb-[max(1.25rem,env(safe-area-inset-bottom,1.25rem))]"
                  >
                    {/* Pull Handle */}
                    <div className="pt-2.5 pb-1 flex justify-center cursor-pointer" onClick={() => setYearDropdownOpen(false)}>
                      <div className="w-12 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700 hover:bg-slate-400 transition-colors" />
                    </div>

                    {/* Header */}
                    <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-slate-100 dark:border-white/[0.08]">
                      <div className="flex items-center space-x-2.5">
                        <div className="w-9 h-9 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20 flex items-center justify-center shrink-0">
                          <GraduationCap className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-base font-black tracking-tight text-slate-900 dark:text-white font-display">
                            Select Academic Year
                          </h3>
                          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            Filter students by study year and cohort
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center space-x-2">
                        {selectedYearFilter !== 'ALL' && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setSelectedYearFilter('ALL');
                              setYearDropdownOpen(false);
                            }}
                            className="flex items-center space-x-1 px-2.5 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-bold transition-all active:scale-95 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setYearDropdownOpen(false)}
                          className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-white transition-all cursor-pointer active:scale-95"
                          title="Close"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Year Options List */}
                    <div className="overflow-y-auto px-3.5 py-2.5 space-y-1.5 flex-1 min-h-0">
                      {yearOptions.map((opt) => {
                        const isSelected = selectedYearFilter === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              setSelectedYearFilter(opt.value);
                              setYearDropdownOpen(false);
                            }}
                            className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between text-left transition-all active:scale-[0.98] cursor-pointer ${
                              isSelected
                                ? 'bg-purple-50/90 dark:bg-purple-950/60 border-2 border-purple-500 dark:border-purple-500/80 shadow-xs'
                                : 'bg-slate-50/70 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.06] hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1 pr-2">
                              <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                                isSelected 
                                  ? 'bg-purple-600 text-white' 
                                  : 'bg-slate-200/70 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                              }`}>
                                <GraduationCap className="w-4 h-4" />
                              </div>
                              <div className="flex flex-col min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className={`text-xs font-bold leading-snug ${
                                    isSelected ? 'text-purple-950 dark:text-purple-100 font-extrabold' : 'text-slate-800 dark:text-slate-200'
                                  }`}>
                                    {opt.label}
                                  </span>
                                  {isSelected && (
                                    <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-purple-100 dark:bg-purple-900/50 text-purple-600 dark:text-purple-400">
                                      Active
                                    </span>
                                  )}
                                </div>
                                {opt.desc && (
                                  <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                                    {opt.desc}
                                  </span>
                                )}
                              </div>
                            </div>
                            {isSelected && (
                              <div className="w-6 h-6 rounded-full bg-purple-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                                <Check className="w-3.5 h-3.5 stroke-[3]" />
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                </div>
              )}
            </AnimatePresence>,
            document.body
          )}
        </div>

        {/* Sub-strip: Active Filter Tags & Count Display */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-slate-100 dark:border-slate-800/80 text-xs">
          <div className="flex items-center gap-1.5 flex-wrap">
                        {/* Active College Filter Chip */}
            {isGlobalAccess && selectedCollegeFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedCollegeFilter('ALL')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-black border transition cursor-pointer ${
                  selectedCollegeFilter === 'NCT'
                    ? 'bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/30 hover:bg-teal-500/20'
                    : 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30 hover:bg-indigo-500/20'
                }`}
                title="Clear college filter"
              >
                <span>College: {selectedCollegeFilter}</span>
                <X className="w-3 h-3" />
              </button>
            )}

            {/* Active Status Filter Chip */}
            {selectedTypeFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedTypeFilter('ALL')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-black bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30 hover:bg-indigo-500/20 transition cursor-pointer"
                title="Clear status filter"
              >
                <span>Status: {
                  selectedTypeFilter === 'PUBLIC' ? 'Public / Live' :
                  selectedTypeFilter === 'VIRTUAL' ? 'Virtual Practice' :
                  selectedTypeFilter === 'NOT_PARTICIPATED' ? 'Not Attended' :
                  selectedTypeFilter === 'NOT_VERIFIED' ? 'Pending Verification' :
                  'No Handle'
                }</span>
                <X className="w-3 h-3" />
              </button>
            )}

            {/* Active Dept Filter Chip */}
            {selectedDeptFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedDeptFilter('ALL')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-black bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/30 hover:bg-blue-500/20 transition cursor-pointer"
                title="Clear department filter"
              >
                <span>Dept: {selectedDeptFilter}</span>
                <X className="w-3 h-3" />
              </button>
            )}

            {/* Active Year Filter Chip */}
            {selectedYearFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedYearFilter('ALL')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-black bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/30 hover:bg-purple-500/20 transition cursor-pointer"
                title="Clear year filter"
              >
                <span>Year: {selectedYearFilter} Year</span>
                <X className="w-3 h-3" />
              </button>
            )}

            {/* Clear All Filters Button */}
            {(selectedTypeFilter !== 'ALL' || selectedDeptFilter !== 'ALL' || selectedYearFilter !== 'ALL' || searchTerm) && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('warning');
                  setSelectedTypeFilter('ALL');
                  setSelectedDeptFilter('ALL');
                  setSelectedYearFilter('ALL');
                  setSearchTerm('');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/70 dark:hover:bg-rose-900/80 text-rose-600 dark:text-rose-300 border border-rose-200/90 dark:border-rose-800/80 text-[11px] font-black uppercase tracking-wider shadow-2xs hover:shadow-xs active:scale-95 transition-all touch-manipulation cursor-pointer ml-auto shrink-0"
                title="Reset all active filters"
              >
                <RotateCcw className="w-3 h-3 text-rose-500 dark:text-rose-400 stroke-[2.5]" />
                <span>Reset All</span>
              </button>
            )}
          </div>

          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-mono ml-auto">
            {filteredRecords.length === records.length
              ? `Showing ${records.length} Students`
              : `Showing ${filteredRecords.length} / ${records.length} Students`}
          </span>
        </div>
      </div>

      {/* Mobile-Friendly Cards View (block md:hidden, no horizontal table scroll) */}
      <div className="flex flex-col gap-3.5 md:hidden">
        {filteredRecords.length === 0 ? (
          <div className="p-8 text-center rounded-2xl bg-slate-50 dark:bg-navy-900/50 border border-slate-200 dark:border-navy-800 text-slate-400 text-xs font-bold">
            No participation records found matching your active filters.
          </div>
        ) : (
          filteredRecords.slice((page - 1) * pageSize, page * pageSize).map((r, idx) => {
            const cat = getParticipationCategory(r);
            const isMissingHandle = cat === 'MISSING_LEETCODE_USERNAME';
            const isAbsent = cat === 'NOT_PARTICIPATED';
            const isPending = cat === 'NOT_VERIFIED';
            const isPublic = cat === 'PUBLIC';
            const isVirtual = cat === 'VIRTUAL';
            const normY = normalizeYear(r.year_level, r.reg_no);
            const cleanYear = normY ? `${normY} Year` : (r.year_level ? r.year_level.replace(/(?:\s*Year)+/gi, '').trim() + ' Year' : '');
            const rankIndex = (page - 1) * pageSize + idx + 1;

            return (
              <div
                key={`${r.student_id}-${idx}`}
                onClick={() => setSelectedForensicRecord(r)}
                className={`p-4 rounded-2xl border transition-all cursor-pointer bg-white dark:bg-navy-900 shadow-xs hover:shadow-lg space-y-3 relative overflow-hidden active:scale-[0.99] group ${
                  r.recently_updated
                    ? 'border-emerald-500 bg-emerald-50/15 dark:bg-emerald-950/20 ring-1 ring-emerald-500/30'
                    : 'border-slate-200 dark:border-navy-800 hover:border-brand-500/50'
                }`}
              >
                {/* Header: Rank + Student Name + Status Pill */}
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-brand-50 to-brand-100/60 dark:from-navy-800 dark:to-brand-950 text-brand-700 dark:text-brand-300 font-mono font-black text-xs flex items-center justify-center shrink-0 border border-brand-200/80 dark:border-brand-800 shadow-2xs">
                      #{rankIndex}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h4 className="font-black text-sm text-slate-900 dark:text-white truncate tracking-tight group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors">
                        {r.student_name}
                      </h4>
                      <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono font-bold mt-0.5">
                        <span>{r.reg_no}</span>
                        {cleanYear && <span className="text-slate-600 dark:text-slate-300">• {cleanYear}</span>}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {isPublic && (
                      <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-500/30 shadow-2xs whitespace-nowrap flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        LIVE
                      </span>
                    )}
                    {isVirtual && (
                      <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border border-purple-500/30 shadow-2xs whitespace-nowrap flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-purple-500" />
                        VIRTUAL
                      </span>
                    )}
                    {isAbsent && (
                      <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300/60 dark:border-rose-800 shadow-2xs whitespace-nowrap">
                        NOT ATTENDED
                      </span>
                    )}
                    {(isMissingHandle || isPending) && (
                      <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300/60 dark:border-amber-800 shadow-2xs whitespace-nowrap">
                        {isMissingHandle ? 'NO HANDLE' : 'PENDING'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Tags Strip: Dept + LeetCode Handle */}
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-navy-800/80 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    {r.department_name && (() => {
                      const deptInfo = getDeptInfo(r.department_name);
                      return (
                        <span className={`px-2 py-0.5 rounded-md font-black text-[10px] uppercase border shrink-0 whitespace-nowrap ${deptInfo.color}`}>
                          {deptInfo.code || r.department_name}
                        </span>
                      );
                    })()}
                    {r.leetcode_username ? (
                      <a
                        href={`https://leetcode.com/u/${r.leetcode_username}/`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={e => e.stopPropagation()}
                        className="font-mono text-brand-600 dark:text-brand-400 hover:underline font-bold text-xs truncate inline-flex items-center gap-0.5 max-w-[130px] sm:max-w-none"
                      >
                        <span>@{r.leetcode_username}</span>
                        <ExternalLink className="w-2.5 h-2.5 opacity-60 shrink-0" />
                      </a>
                    ) : (
                      <span className="font-mono text-slate-600 dark:text-slate-300 italic text-xs font-semibold">No Handle</span>
                    )}
                  </div>

                  {(isPublic || isVirtual) && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10.5px] font-mono font-black border border-indigo-500/20 shrink-0">
                      <Clock className="w-3 h-3 text-indigo-500" />
                      <span>{formatContestTime(r)}</span>
                    </span>
                  )}
                </div>

                {/* Middle: Q1-Q4 Solve Question Pills - Ultra High Contrast & Visual Excellence */}
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-navy-950/80 border border-slate-200/80 dark:border-navy-800 space-y-2">
                  <div className="flex items-center justify-between text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                    <span className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
                      <span className="w-2 h-2 rounded-full bg-brand-500 inline-block animate-pulse"></span>
                      SOLVE MATRIX
                    </span>
                    <span className={`text-[10px] font-mono font-black px-2 py-0.5 rounded-full border ${
                      r.problems_solved > 0
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-500/30'
                        : 'bg-slate-200/70 text-slate-600 dark:bg-navy-800 dark:text-slate-400 border-transparent'
                    }`}>
                      {r.problems_solved} / 4 SOLVED
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 font-mono">
                    {[
                      { label: 'Q1', val: r.q1 },
                      { label: 'Q2', val: r.q2 },
                      { label: 'Q3', val: r.q3 },
                      { label: 'Q4', val: r.q4 }
                    ].map(q => (
                      <div
                        key={q.label}
                        className={`py-2 px-1 rounded-xl flex items-center justify-center gap-1 text-xs text-center border transition-all ${
                          q.val
                            ? 'bg-gradient-to-br from-emerald-500 to-teal-600 text-white border-emerald-500 shadow-xs font-black'
                            : 'bg-white dark:bg-navy-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-navy-800 font-bold'
                        }`}
                      >
                        <span className={`text-[11px] font-bold ${q.val ? 'text-emerald-100' : 'text-slate-500 dark:text-slate-400'}`}>
                          {q.label}
                        </span>
                        {q.val ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-white stroke-[2.5]" />
                        ) : (
                          <span className="text-[11px] font-black text-slate-300 dark:text-slate-600">—</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Table View (hidden md:block) */}
      <div className="hidden md:block overflow-x-auto rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-navy-950 shadow-sm">
        <table className="w-full text-left border-collapse text-xs min-w-[760px]">
          <thead>
            <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-navy-900/50 text-[11px] font-black uppercase text-slate-700 dark:text-slate-300 tracking-wider">
              <th className="py-3.5 px-4 text-center">S.No</th>
              <th className="py-3.5 px-4">Student Details</th>
              <th className="py-3.5 px-4">LeetCode Handle</th>
              <th className="py-3.5 px-4">Department</th>
              <th className="py-3.5 px-3 text-center">Q1</th>
              <th className="py-3.5 px-3 text-center">Q2</th>
              <th className="py-3.5 px-3 text-center">Q3</th>
              <th className="py-3.5 px-3 text-center">Q4</th>
              <th className="py-3.5 px-4 text-center">Solved</th>
              <th className="py-3.5 px-4 text-center">Contest Timing</th>
              <th className="py-3.5 px-4 text-center">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium text-slate-700 dark:text-slate-300">
            {filteredRecords.length === 0 ? (
              <tr>
                <td colSpan={11} className="py-12 text-center text-slate-400">
                  No participation records found matching your filters.
                </td>
              </tr>
            ) : (
              filteredRecords.slice((page - 1) * pageSize, page * pageSize).map((r, idx) => {
                const cat = getParticipationCategory(r);
                const isMissingHandle = cat === 'MISSING_LEETCODE_USERNAME';
                const isAbsent = cat === 'NOT_PARTICIPATED';
                const isPending = cat === 'NOT_VERIFIED';
                const isPublic = cat === 'PUBLIC';
                const isVirtual = cat === 'VIRTUAL';
                const normY = normalizeYear(r.year_level, r.reg_no);
                const cleanYear = normY ? `${normY} Year` : (r.year_level ? r.year_level.replace(/(?:\s*Year)+/gi, '').trim() + ' Year' : '');
                const rankIndex = (page - 1) * pageSize + idx + 1;

                return (
                  <tr 
                    key={`${r.student_id}-${idx}`}
                    className={`hover:bg-slate-50/80 dark:hover:bg-navy-900/80 transition-colors ${
                      r.recently_updated ? 'bg-emerald-500/10 dark:bg-emerald-950/30' : ''
                    }`}
                  >
                    <td className="py-3.5 px-4 text-center font-mono font-bold text-slate-400">
                      {rankIndex}
                    </td>
                    <td className="py-3.5 px-4">
                      <div 
                        onClick={() => setSelectedForensicRecord(r)}
                        className="cursor-pointer group"
                      >
                        <p className="font-bold text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition">
                          {r.student_name}
                        </p>
                        <p className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400">
                          {r.reg_no} {cleanYear && `• ${cleanYear}`}
                        </p>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      {r.leetcode_username ? (
                        <a
                          href={`https://leetcode.com/u/${r.leetcode_username}/`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 font-semibold"
                        >
                          @{r.leetcode_username}
                        </a>
                      ) : (
                        <span className="text-[11px] font-mono text-slate-400 italic">
                          No Handle
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-semibold">
                      {r.department_name || '—'}
                    </td>
                    <td className="py-3.5 px-3 text-center">
                      <span className={`inline-block w-6 h-6 leading-6 rounded-lg text-[11px] font-mono font-bold ${
                        r.q1 ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400' : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                      }`}>
                        {r.q1 ? '1' : '0'}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 text-center">
                      <span className={`inline-block w-6 h-6 leading-6 rounded-lg text-[11px] font-mono font-bold ${
                        r.q2 ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400' : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                      }`}>
                        {r.q2 ? '1' : '0'}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 text-center">
                      <span className={`inline-block w-6 h-6 leading-6 rounded-lg text-[11px] font-mono font-bold ${
                        r.q3 ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400' : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                      }`}>
                        {r.q3 ? '1' : '0'}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 text-center">
                      <span className={`inline-block w-6 h-6 leading-6 rounded-lg text-[11px] font-mono font-bold ${
                        r.q4 ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400' : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                      }`}>
                        {r.q4 ? '1' : '0'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-center font-mono font-black text-slate-900 dark:text-white">
                      {r.problems_solved} / 4
                    </td>
                    <td className="py-3.5 px-4 text-center font-mono text-[11px] font-semibold whitespace-nowrap">
                      {isPublic ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-mono font-bold border border-emerald-500/20 shadow-2xs" title="Total contest duration taken by student">
                          <Clock className="w-3.5 h-3.5 text-emerald-500" />
                          <span>{formatContestTime(r)}</span>
                        </span>
                      ) : isVirtual ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-purple-500/10 text-purple-600 dark:text-purple-400 font-mono font-bold border border-purple-500/20 shadow-2xs" title="Virtual practice time duration">
                          <Clock className="w-3.5 h-3.5 text-purple-500" />
                          <span>{formatContestTime(r)}</span>
                        </span>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600 font-bold">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      {isPublic && (
                        <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                          LIVE
                        </span>
                      )}
                      {isVirtual && (
                        <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-purple-500/20 text-purple-600 dark:text-purple-400 border border-purple-500/30">
                          VIRTUAL
                        </span>
                      )}
                      {isAbsent && (
                        <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                          NOT PARTICIPATED
                        </span>
                      )}
                      {(isMissingHandle || isPending) && (
                        <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/20" title="Participation mode pending verification">
                          {isMissingHandle ? 'NO HANDLE' : 'PENDING VERIFICATION'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer Controls */}
      {filteredRecords.length > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 text-xs text-slate-600 dark:text-slate-300 font-semibold border-t border-slate-100 dark:border-navy-800 mb-12 sm:mb-6">
          <div className="text-center sm:text-left text-[11px] sm:text-xs">
            Showing <strong className="text-slate-900 dark:text-white font-black">{Math.min((page - 1) * pageSize + 1, filteredRecords.length)}</strong> to{' '}
            <strong className="text-slate-900 dark:text-white font-black">{Math.min(page * pageSize, filteredRecords.length)}</strong> of{' '}
            <strong className="text-slate-900 dark:text-white font-black">{filteredRecords.length}</strong> Students
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 w-full sm:w-auto">
            {/* Page Size Selector */}
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-navy-900 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-[10.5px] sm:text-[11px] font-bold">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 px-1 font-mono">Show:</span>
              {[10, 20, 50, 100, 200].map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => { setPageSize(sz); setPage(1); }}
                  className={`px-2 py-0.5 rounded-lg transition-all cursor-pointer ${
                    pageSize === sz
                      ? 'bg-brand-600 text-white shadow-xs font-black'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>

            {/* Page Navigation */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900 disabled:opacity-30 hover:bg-slate-50 dark:hover:bg-navy-800 text-slate-800 dark:text-slate-100 text-xs transition font-bold cursor-pointer shadow-xs"
              >
                Previous
              </button>
              <span className="text-xs font-mono font-black text-slate-900 dark:text-white px-1 whitespace-nowrap">
                {page} / {Math.ceil(filteredRecords.length / pageSize) || 1}
              </span>
              <button
                type="button"
                disabled={page >= Math.ceil(filteredRecords.length / pageSize)}
                onClick={() => setPage((p) => p + 1)}
                className="px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900 disabled:opacity-30 hover:bg-slate-50 dark:hover:bg-navy-800 text-slate-800 dark:text-slate-100 text-xs transition font-bold cursor-pointer shadow-xs"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONTEST FORENSICS & TELEMETRY DETAIL MODAL */}
      {selectedForensicRecord && (
        <Suspense fallback={null}>
          {(() => {
            const currentForensicIdx = filteredRecords.findIndex(r => 
              (r.reg_no && r.reg_no === selectedForensicRecord.reg_no) || 
              (r.student_id && r.student_id === selectedForensicRecord.student_id)
            );
            const hasPrev = currentForensicIdx > 0;
            const hasNext = currentForensicIdx >= 0 && currentForensicIdx < filteredRecords.length - 1;

            return (
              <ContestForensicModal
                record={selectedForensicRecord}
                onClose={() => setSelectedForensicRecord(null)}
                summary={summary}
                questionTitles={questionTitles}
                isLiveContest={isLiveContest}
                onStudentClick={onStudentClick}
                currentIndex={currentForensicIdx >= 0 ? currentForensicIdx + 1 : undefined}
                totalCount={filteredRecords.length}
                hasPrevStudent={hasPrev}
                hasNextStudent={hasNext}
                onPrevStudent={() => hasPrev && setSelectedForensicRecord(filteredRecords[currentForensicIdx - 1])}
                onNextStudent={() => hasNext && setSelectedForensicRecord(filteredRecords[currentForensicIdx + 1])}
              />
            );
          })()}
        </Suspense>
      )}

      {/* HOD / ADMIN ABSENTEE BROADCAST STUDIO MODAL */}
      <AnimatePresence>
        {broadcastModalOpen && (
          <div className="fixed inset-0 z-[99999] flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                if (!broadcasting) setBroadcastModalOpen(false);
              }}
              className="fixed inset-0 bg-slate-950/75 backdrop-blur-md"
            />

            {/* Modal Dialog Card */}
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="relative z-10 w-full max-w-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl p-5 sm:p-7 overflow-hidden text-slate-900 dark:text-white my-auto"
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-gradient-to-tr from-rose-500 to-indigo-600 flex items-center justify-center text-white shadow-lg shadow-rose-500/25 shrink-0">
                    <Megaphone className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-black tracking-tight text-slate-900 dark:text-white">
                      Absentee Broadcast Studio
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                      One-click alert for students who have not attended {summary?.contest_title || 'Weekly Contest'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setBroadcastModalOpen(false)}
                  disabled={broadcasting}
                  className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Success Result View */}
              {broadcastResult?.success ? (
                <div className="py-6 space-y-4 text-center">
                  <div className="w-14 h-14 rounded-full bg-emerald-500/20 text-emerald-500 mx-auto flex items-center justify-center">
                    <CheckCheck className="w-7 h-7" />
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-lg font-black text-emerald-600 dark:text-emerald-400">
                      Alert Broadcast Dispatched!
                    </h4>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 font-medium max-w-md mx-auto">
                      {broadcastResult.message}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-left text-xs font-mono space-y-1">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Notified Count:</span>
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">{broadcastResult.notified_count} Students</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Department Scope:</span>
                      <span className="font-bold">{broadcastResult.target_department}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Academic Year:</span>
                      <span className="font-bold">{broadcastResult.target_year}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setBroadcastResult(null);
                      setBroadcastModalOpen(false);
                    }}
                    className="w-full py-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-black shadow-md transition cursor-pointer hover:opacity-90"
                  >
                    Done
                  </button>
                </div>
              ) : (
                /* Edit & Dispatch Form View */
                <div className="py-4 space-y-4">
                  {/* Live Target Count Banner */}
                  <div className="p-3.5 rounded-2xl bg-gradient-to-r from-rose-500/10 via-amber-500/10 to-indigo-500/10 border border-rose-500/25 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping shrink-0" />
                      <span className="text-xs font-bold text-rose-700 dark:text-rose-300">
                        Target Students Identified:
                      </span>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-rose-500 text-white font-mono font-black text-xs shadow-xs">
                      {absentStudentsTargetCount} Absent
                    </span>
                  </div>

                  {/* Scope Segmentation Selectors */}
                  <div className="grid grid-cols-2 gap-3">
                    {/* Department */}
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <Building2 className="w-3 h-3 text-indigo-500" /> Department
                      </label>
                      <select
                        value={broadcastDept}
                        onChange={(e) => setBroadcastDept(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-xs font-bold focus:ring-2 focus:ring-indigo-500 outline-none"
                      >
                        <option value="ALL">All Departments</option>
                        <option value="IT">IT (Information Tech)</option>
                        <option value="CSE">CSE (Computer Science)</option>
                        <option value="CSE(CS)">CSE(CS) - Cyber Sec</option>
                        <option value="CSE(IOT)">CSE(IOT) - IoT</option>
                        <option value="ECE">ECE (Electronics)</option>
                        <option value="EEE">EEE (Electrical)</option>
                        <option value="MECH">MECH (Mechanical)</option>
                      </select>
                    </div>

                    {/* Academic Year */}
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <GraduationCap className="w-3 h-3 text-purple-500" /> Academic Year
                      </label>
                      <select
                        value={broadcastYear}
                        onChange={(e) => setBroadcastYear(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-xs font-bold focus:ring-2 focus:ring-indigo-500 outline-none"
                      >
                        <option value="ALL">All Academic Years</option>
                        <option value="I">1st Year (Batch 2026–30)</option>
                        <option value="II">2nd Year (Batch 2025–29)</option>
                        <option value="III">3rd Year (Batch 2024–28)</option>
                        <option value="IV">4th Year (Batch 2023–27)</option>
                      </select>
                    </div>
                  </div>

                  {/* Quick Notice Templates */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Quick Reminder Templates
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setBroadcastTitle('Contest LIVE: Immediate Login Required');
                          setBroadcastMessage('Weekly LeetCode contest is currently ongoing! Please open LeetCode, participate, and submit solutions before contest end time.');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold hover:bg-indigo-100 dark:hover:bg-indigo-900 transition cursor-pointer"
                      >
                        Live Contest Alert
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setBroadcastTitle('Mandatory Virtual Remedial Practice Required');
                          setBroadcastMessage('You were marked absent in the recent contest. You are required to complete the contest virtually and submit solutions before the weekly audit deadline.');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/60 border border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300 text-[11px] font-bold hover:bg-purple-100 dark:hover:bg-purple-900 transition cursor-pointer"
                      >
                        Remedial Practice
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setBroadcastTitle('Department Attendance Notice — Placement Eligibility');
                          setBroadcastMessage('Consistent LeetCode contest attendance is strictly recorded for internal assessment and campus placement eligibility. Take immediate corrective action.');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-bold hover:bg-rose-100 dark:hover:bg-rose-900 transition cursor-pointer"
                      >
                        HOD Formal Notice
                      </button>
                    </div>
                  </div>

                  {/* Custom Title */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Notification Title / Subject
                    </label>
                    <input
                      type="text"
                      value={broadcastTitle}
                      onChange={(e) => setBroadcastTitle(e.target.value)}
                      placeholder={`Contest Attendance Notice — ${summary?.contest_title || 'Weekly Contest'}`}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-xs font-semibold focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>

                  {/* Custom Message Body */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Custom Message / Instructions
                    </label>
                    <textarea
                      rows={3}
                      value={broadcastMessage}
                      onChange={(e) => setBroadcastMessage(e.target.value)}
                      placeholder="Records indicate you have not participated in this week's contest. Please solve questions immediately or complete required virtual submissions..."
                      className="w-full p-3 rounded-xl bg-slate-100 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 text-xs font-medium focus:ring-2 focus:ring-indigo-500 outline-none resize-none"
                    />
                  </div>

                  {/* Channels Checklist */}
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-300">
                      <Bell className="w-3.5 h-3.5 text-indigo-500" />
                      <span>Channels: In-App + Web Push</span>
                    </div>
                    <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={sendEmailFlag}
                        onChange={(e) => setSendEmailFlag(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 w-3.5 h-3.5"
                      />
                      <span>Also Send Email</span>
                    </label>
                  </div>

                  {/* Error Alert if any */}
                  {broadcastResult?.success === false && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-bold flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{broadcastResult.message}</span>
                    </div>
                  )}

                  {/* Dispatch Actions */}
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      disabled={broadcasting}
                      onClick={() => setBroadcastModalOpen(false)}
                      className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold hover:bg-slate-100 dark:hover:bg-navy-800 transition cursor-pointer"
                    >
                      Cancel
                    </button>

                    <button
                      type="button"
                      disabled={broadcasting || absentStudentsTargetCount === 0}
                      onClick={handleSendAbsenteeBroadcast}
                      className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-rose-600 via-pink-600 to-indigo-600 hover:from-rose-500 hover:to-indigo-500 text-white text-xs font-black shadow-lg shadow-rose-600/30 transition flex items-center gap-2 disabled:opacity-40 cursor-pointer active:scale-95"
                    >
                      {broadcasting ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Dispatching Alerts...</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-3.5 h-3.5" />
                          <span>Dispatch Alert ({absentStudentsTargetCount} Absent)</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

