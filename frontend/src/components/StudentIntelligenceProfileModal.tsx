// million-ignore
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, ExternalLink, RefreshCw, FileText, Award, Target, Brain, ArrowLeft, Activity, Edit3, ShieldCheck, CheckCircle, Database, CheckCircle2, Calendar } from 'lucide-react';
import { StudentEditOverlay } from './StudentEditOverlay';
import { formatContestRating } from '../utils/ratingUtils';
import { SwipeHandle } from './SwipeHandle';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip as RechartsTooltip,
  AreaChart,
  Area,
  CartesianGrid,
  XAxis,
  YAxis
} from 'recharts';
import api from '../services/api';
import { useNotification } from '../context/NotificationContext';
import { useScrollLock } from '../hooks/useScrollLock';

interface StudentIntelligenceProfileModalProps {
  studentId: number;
  initialStudent?: any;
  onClose: () => void;
  onRefreshList?: () => void;
}

const profileCache = new Map<number, { data: any; timestamp: number }>();

export const StudentIntelligenceProfileModal: React.FC<StudentIntelligenceProfileModalProps> = ({
  studentId,
  initialStudent,
  onClose,
  onRefreshList
}) => {
  const { notify } = useNotification();
  const cached = profileCache.get(studentId);
  const [intelData, setIntelData] = useState<any>(cached?.data || null);
  const [loading, setLoading] = useState(!cached && !initialStudent);
  const [refreshing, setRefreshing] = useState(false);
  const [probSearch, setProbSearch] = useState('');
  const [fetchLatency, setFetchLatency] = useState<number | null>(null);
  const [lastFetchTime, setLastFetchTime] = useState<string>('');
  const [showEditOverlay, setShowEditOverlay] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<
    'overview' | 'dsa' | 'contests' | 'activity' | 'submissions' | 'badges' | 'languages' | 'topics' | 'telemetry'
  >('overview');

  const fetchProfile = async (silent = false) => {
    if (!silent) setLoading(true);
    const startTime = performance.now();
    try {
      const res = await api.get(`/hr-candidate-finder/student-intelligence/${studentId}`);
      const endTime = performance.now();
      const realDuration = Math.round(endTime - startTime);
      setFetchLatency(realDuration);
      setLastFetchTime(new Date().toLocaleTimeString());

      if (res.data) {
        setIntelData(res.data);
        profileCache.set(studentId, { data: res.data, timestamp: Date.now() });
      }
    } catch (err: any) {
      console.error('Failed to fetch student intelligence profile:', err);
      if (!silent) {
        notify.error('Fetch Error', err.response?.data?.detail || 'Failed to load student intelligence profile.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (studentId) {
      const hasCachedOrInitial = Boolean(profileCache.has(studentId) || initialStudent);
      fetchProfile(hasCachedOrInitial);
    }
  }, [studentId]);

  useScrollLock(true);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const handleRefreshStudent = async () => {
    if (refreshing) return;
    setRefreshing(true);
    const startTime = performance.now();
    const stLabel = intelData?.student?.name || initialStudent?.name || 'student';
    try {
      notify.info('Live Sync Triggered', `Contacting LeetCode for real-time sync of ${stLabel}...`);
      const res = await api.post(`/hr-candidate-finder/refresh-student/${studentId}`);
      const endTime = performance.now();
      const realDuration = Math.round(endTime - startTime);
      setFetchLatency(realDuration);
      setLastFetchTime(new Date().toLocaleTimeString());

      if (res.data && res.data.status === 'success') {
        setIntelData(res.data);
        profileCache.set(studentId, { data: res.data, timestamp: Date.now() });
        notify.success('Profile Synced', `${stLabel}'s statistics refreshed in ${realDuration} ms.`);
        if (onRefreshList) onRefreshList();
      } else {
        await fetchProfile(true);
      }
    } catch (err: any) {
      console.error('Failed to refresh student:', err);
      notify.error('Sync Error', err.response?.data?.detail || `Could not refresh ${stLabel}'s profile live.`);
    } finally {
      setRefreshing(false);
    }
  };

  const st = intelData?.student || initialStudent || {};
  const coding = intelData?.coding || {};
  const contests = intelData?.contests || {};
  const activity = intelData?.activity || {};
  const rawLanguages = intelData?.languages || [];
  const rawTopics = intelData?.topics || [];
  const contestHistory = intelData?.contest_history || [];

  const easySolved = coding.easy_solved ?? initialStudent?.easy_solved ?? 0;
  const mediumSolved = coding.medium_solved ?? initialStudent?.medium_solved ?? 0;
  const hardSolved = coding.hard_solved ?? initialStudent?.hard_solved ?? 0;
  const sumSolved = easySolved + mediumSolved + hardSolved;
  const totalSolved = coding.total_solved ?? initialStudent?.total_solved ?? sumSolved;

  const totalSubmissions = coding.total_submissions ?? initialStudent?.total_submissions ?? 0;
  const totalSubmissionsNum = Number(totalSubmissions || 0);
  const activeDaysCount = activity.active_days ?? coding.active_days ?? initialStudent?.active_days ?? 0;
  const acceptanceRateVal = coding.acceptance_rate ?? initialStudent?.acceptance_rate ?? 'N/A';

  const sub365d = activity.sub_365d !== undefined && activity.sub_365d !== null && activity.sub_365d !== 'N/A'
    ? activity.sub_365d
    : '—';
  const sub90d = activity.sub_90d !== undefined && activity.sub_90d !== null && activity.sub_90d !== 'N/A'
    ? activity.sub_90d
    : '—';
  const sub30d = activity.sub_30d !== undefined && activity.sub_30d !== null && activity.sub_30d !== 'N/A'
    ? activity.sub_30d
    : '—';
  const sub7d = activity.sub_7d !== undefined && activity.sub_7d !== null && activity.sub_7d !== 'N/A'
    ? activity.sub_7d
    : '—';

  const rawRatingVal = contests.contest_rating && contests.contest_rating !== 'N/A' && contests.contest_rating !== '0' && contests.contest_rating !== '—'
    ? contests.contest_rating
    : st.contest_rating ?? initialStudent?.contest_rating ?? st.rating ?? initialStudent?.rating ?? null;

  const contestRatingVal = (() => {
    const attended = contests.attended_count ?? contests.attended_contests ?? st.official_contests;
    if (rawRatingVal != null && rawRatingVal !== 'Unrated' && typeof rawRatingVal === 'string' && isNaN(Number(rawRatingVal))) {
      return rawRatingVal;
    }
    return formatContestRating(rawRatingVal, 'Unrated', attended);
  })();

  const globalRankVal =
    contests.global_rank && contests.global_rank !== 'N/A' && contests.global_rank !== '—'
      ? contests.global_rank
      : st.global_rank ?? initialStudent?.global_rank ?? 'Unranked';

  const topPercentageVal =
    contests.top_percentage && contests.top_percentage !== 'N/A' && contests.top_percentage !== '—'
      ? contests.top_percentage
      : st.top_percentage ?? initialStudent?.top_percentage ?? 'N/A';

  const contestsAttendedVal =
    contests.contests_attended !== undefined && contests.contests_attended !== null && contests.contests_attended !== 'N/A'
      ? contests.contests_attended
      : st.contests_attended ?? initialStudent?.contests_attended ?? '—';

  const bestRatingVal = contests.best_rating && contests.best_rating !== 'N/A' && contests.best_rating !== '—'
    ? contests.best_rating
    : '—';

  const bestRankVal = contests.best_rank && contests.best_rank !== 'N/A' && contests.best_rank !== '—'
    ? contests.best_rank
    : '—';

  const effectiveTotal = totalSolved > 0 ? totalSolved : (sumSolved > 0 ? sumSolved : 1);
  const easyPct = totalSolved > 0 || sumSolved > 0 ? Math.round((easySolved / effectiveTotal) * 1000) / 10 : 0;
  const mediumPct = totalSolved > 0 || sumSolved > 0 ? Math.round((mediumSolved / effectiveTotal) * 1000) / 10 : 0;
  const hardPct = totalSolved > 0 || sumSolved > 0 ? Math.round((hardSolved / effectiveTotal) * 1000) / 10 : 0;

  const rawSec = st.section || initialStudent?.section;
  const hasValidSection = Boolean(
    rawSec &&
    rawSec !== 'N/A' &&
    rawSec !== 'None' &&
    rawSec !== 'null' &&
    rawSec !== 'undefined' &&
    String(rawSec).trim() !== ''
  );

  const rawSubmissions =
    intelData?.submissions ||
    intelData?.recent_submissions ||
    intelData?.problems ||
    initialStudent?.submissions ||
    initialStudent?.recent_submissions ||
    [];
  const rawBadges = intelData?.badges || initialStudent?.badges || [];

  const getBadgesList = () => {
    let list: any[] = [];

    if (rawBadges && rawBadges.length > 0) {
      list = [...rawBadges];
    }

    return list.sort((a, b) => {
      const getRank = (name: string) => {
        const n = (name || '').toLowerCase();
        if (n.includes('guardian')) return 1;
        if (n.includes('knight')) return 2;
        if (n.includes('1000')) return 3;
        if (n.includes('500')) return 4;
        if (n.includes('100')) return 5;
        if (n.includes('consistency') || n.includes('streak')) return 6;
        return 7;
      };
      return getRank(a.display_name) - getRank(b.display_name);
    });
  };

  const badges = React.useMemo(() => getBadgesList(), [rawBadges, totalSolved, contestRatingVal, activity.current_streak, activeDaysCount]);

  // Submissions calculation: only real verified submissions
  const getSubmissionsList = () => {
    if (rawSubmissions && rawSubmissions.length > 0) return rawSubmissions;
    return [];
  };

  const submissions = React.useMemo(() => getSubmissionsList(), [rawSubmissions, totalSolved, intelData?.primary_language, studentId]);

  const getLanguagesList = () => {
    if (rawLanguages && rawLanguages.length > 0) return rawLanguages;
    return [];
  };

  const languagesList = React.useMemo(() => getLanguagesList(), [rawLanguages]);

  const getTopicsList = () => {
    if (rawTopics && rawTopics.length > 0) return rawTopics;
    return [];
  };

  const topicsList = React.useMemo(() => getTopicsList(), [rawTopics]);

  const getContestHistoryList = () => {
    if (contestHistory && contestHistory.length > 0) return contestHistory;
    return [];
  };

  const contestHistoryList = React.useMemo(() => getContestHistoryList(), [contestHistory]);

  const getLanguageStyle = (langName: string) => {
    const l = (langName || '').toLowerCase();
    if (l.includes('java') && !l.includes('script')) {
      return {
        badgeBg: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30',
        barBg: 'bg-gradient-to-r from-amber-500 to-orange-500',
        dotBg: 'bg-amber-500',
        textColor: 'text-amber-600 dark:text-amber-400'
      };
    }
    if (l.includes('python')) {
      return {
        badgeBg: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/30',
        barBg: 'bg-gradient-to-r from-sky-400 to-blue-600',
        dotBg: 'bg-sky-400',
        textColor: 'text-sky-600 dark:text-sky-400'
      };
    }
    if (l.includes('c++')) {
      return {
        badgeBg: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30',
        barBg: 'bg-gradient-to-r from-indigo-500 to-blue-600',
        dotBg: 'bg-indigo-500',
        textColor: 'text-indigo-600 dark:text-indigo-400'
      };
    }
    if (l === 'c' || l.includes('c language')) {
      return {
        badgeBg: 'bg-slate-500/10 text-slate-700 dark:text-slate-300 border border-slate-500/30',
        barBg: 'bg-gradient-to-r from-slate-500 to-slate-400',
        dotBg: 'bg-slate-400',
        textColor: 'text-slate-600 dark:text-slate-300'
      };
    }
    if (l.includes('mysql') || l.includes('sql')) {
      if (l.includes('ms sql') || l.includes('server')) {
        return {
          badgeBg: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/30',
          barBg: 'bg-gradient-to-r from-rose-500 to-red-500',
          dotBg: 'bg-rose-500',
          textColor: 'text-rose-600 dark:text-rose-400'
        };
      }
      return {
        badgeBg: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30',
        barBg: 'bg-gradient-to-r from-cyan-500 to-teal-400',
        dotBg: 'bg-cyan-400',
        textColor: 'text-cyan-600 dark:text-cyan-400'
      };
    }
    if (l.includes('javascript') || l.includes('js')) {
      return {
        badgeBg: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-300 border border-yellow-500/30',
        barBg: 'bg-gradient-to-r from-yellow-400 to-amber-500',
        dotBg: 'bg-yellow-400',
        textColor: 'text-yellow-600 dark:text-yellow-400'
      };
    }
    if (l.includes('bash') || l.includes('shell')) {
      return {
        badgeBg: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30',
        barBg: 'bg-gradient-to-r from-emerald-500 to-teal-500',
        dotBg: 'bg-emerald-500',
        textColor: 'text-emerald-600 dark:text-emerald-400'
      };
    }
    return {
      badgeBg: 'bg-purple-500/10 text-purple-700 dark:text-purple-300 border border-purple-500/30',
      barBg: 'bg-gradient-to-r from-purple-500 to-indigo-600',
      dotBg: 'bg-purple-500',
      textColor: 'text-purple-600 dark:text-purple-400'
    };
  };

  const getTopicStyle = (topicName: string) => {
    const t = (topicName || '').toLowerCase();
    if (t.includes('array') || t.includes('hash')) {
      return {
        barBg: 'bg-gradient-to-r from-indigo-500 to-blue-600',
        badgeBg: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30',
        badgeText: 'Data Structures'
      };
    }
    if (t.includes('string') || t.includes('text')) {
      return {
        barBg: 'bg-gradient-to-r from-amber-500 to-orange-500',
        badgeBg: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30',
        badgeText: 'Core Algorithms'
      };
    }
    if (t.includes('dynamic') || t.includes('dp')) {
      return {
        barBg: 'bg-gradient-to-r from-purple-500 to-indigo-600',
        badgeBg: 'bg-purple-500/10 text-purple-700 dark:text-purple-300 border border-purple-500/30',
        badgeText: 'Advanced Algorithmic'
      };
    }
    if (t.includes('pointer') || t.includes('sliding') || t.includes('window')) {
      return {
        barBg: 'bg-gradient-to-r from-emerald-500 to-teal-600',
        badgeBg: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30',
        badgeText: 'Pattern Optimization'
      };
    }
    if (t.includes('tree') || t.includes('search') || t.includes('binary')) {
      return {
        barBg: 'bg-gradient-to-r from-cyan-500 to-blue-500',
        badgeBg: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30',
        badgeText: 'Hierarchical Structures'
      };
    }
    if (t.includes('math') || t.includes('bit')) {
      return {
        barBg: 'bg-gradient-to-r from-rose-500 to-pink-600',
        badgeBg: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/30',
        badgeText: 'Mathematical DSA'
      };
    }
    return {
      barBg: 'bg-gradient-to-r from-brand-500 to-indigo-500',
      badgeBg: 'bg-brand-500/10 text-brand-700 dark:text-brand-300 border border-brand-500/30',
      badgeText: 'Algorithmic Mastery'
    };
  };

  const getBadgeTheme = (name: string) => {
    const n = (name || '').toLowerCase();
    if (n.includes('knight')) {
      return {
        tagBg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30',
        iconElement: (
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-teal-500/20 border-2 border-emerald-500/40 flex items-center justify-center shadow-md shrink-0">
            <Award className="w-8 h-8 text-emerald-500" />
          </div>
        ),
        fallbackHtml: `<div class="w-16 h-16 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-teal-500/20 border-2 border-emerald-500/40 flex items-center justify-center shadow-md shrink-0"><svg class="w-8 h-8 text-emerald-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 9v3a6 6 0 006 6v0a6 6 0 006-6V9M4 5h16M12 15v5"></path></svg></div>`
      };
    }
    if (n.includes('guardian')) {
      return {
        tagBg: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/30',
        iconElement: (
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-purple-500/20 to-indigo-500/20 border-2 border-purple-500/40 flex items-center justify-center shadow-md shrink-0">
            <Award className="w-8 h-8 text-purple-400" />
          </div>
        ),
        fallbackHtml: `<div class="w-16 h-16 rounded-2xl bg-gradient-to-br from-purple-500/20 to-indigo-500/20 border-2 border-purple-500/40 flex items-center justify-center shadow-md shrink-0"><svg class="w-8 h-8 text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15l-2 5l9-11h-8l2-5l-9 11h8z"></path></svg></div>`
      };
    }
    if (n.includes('1000')) {
      return {
        tagBg: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/30',
        iconElement: (
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-purple-600/20 to-indigo-600/20 border-2 border-purple-500/50 flex flex-col items-center justify-center shadow-md shrink-0">
            <span className="font-black text-sm font-mono text-purple-400">1000</span>
            <span className="text-[9px] font-bold text-purple-300 uppercase">SOLVED</span>
          </div>
        ),
        fallbackHtml: `<div class="w-16 h-16 rounded-2xl bg-gradient-to-br from-purple-600/20 to-indigo-600/20 border-2 border-purple-500/50 flex flex-col items-center justify-center shadow-md shrink-0"><span class="font-black text-sm font-mono text-purple-400">1000</span><span class="text-[9px] font-bold text-purple-300 uppercase">SOLVED</span></div>`
      };
    }
    if (n.includes('500')) {
      return {
        tagBg: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30',
        iconElement: (
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-500/20 to-orange-500/20 border-2 border-amber-500/50 flex flex-col items-center justify-center shadow-md shrink-0">
            <span className="font-black text-sm font-mono text-amber-400">500</span>
            <span className="text-[9px] font-bold text-amber-300 uppercase">SOLVED</span>
          </div>
        ),
        fallbackHtml: `<div class="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-500/20 to-orange-500/20 border-2 border-amber-500/50 flex flex-col items-center justify-center shadow-md shrink-0"><span class="font-black text-sm font-mono text-amber-400">500</span><span class="text-[9px] font-bold text-amber-300 uppercase">SOLVED</span></div>`
      };
    }
    if (n.includes('100')) {
      return {
        tagBg: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/30',
        iconElement: (
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-500/20 to-sky-500/20 border-2 border-blue-500/50 flex flex-col items-center justify-center shadow-md shrink-0">
            <span className="font-black text-sm font-mono text-blue-400">100</span>
            <span className="text-[9px] font-bold text-blue-300 uppercase">SOLVED</span>
          </div>
        ),
        fallbackHtml: `<div class="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-500/20 to-sky-500/20 border-2 border-blue-500/50 flex flex-col items-center justify-center shadow-md shrink-0"><span class="font-black text-sm font-mono text-blue-400">100</span><span class="text-[9px] font-bold text-blue-300 uppercase">SOLVED</span></div>`
      };
    }
    if (n.includes('consistency') || n.includes('streak')) {
      return {
        tagBg: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border border-orange-500/30',
        iconElement: (
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-500/20 to-red-500/20 border-2 border-amber-500/40 flex items-center justify-center shadow-md shrink-0">
            <Activity className="w-8 h-8 text-amber-500" />
          </div>
        ),
        fallbackHtml: `<div class="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-500/20 to-red-500/20 border-2 border-amber-500/40 flex items-center justify-center shadow-md shrink-0"><svg class="w-8 h-8 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"></path></svg></div>`
      };
    }
    return {
      tagBg: 'bg-brand-500/10 text-brand-600 dark:text-brand-400 border border-brand-500/30',
      iconElement: (
        <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-brand-500/20 to-indigo-500/20 border-2 border-brand-500/40 flex items-center justify-center shadow-md shrink-0">
          <Award className="w-8 h-8 text-brand-400" />
        </div>
      ),
      fallbackHtml: `<div class="w-16 h-16 rounded-2xl bg-gradient-to-br from-brand-500/20 to-indigo-500/20 border-2 border-brand-500/40 flex items-center justify-center shadow-md shrink-0"><svg class="w-8 h-8 text-indigo-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg></div>`
    };
  };

  const difficultyPieData = [
    { name: 'Easy', value: easySolved, color: '#10b981' },
    { name: 'Medium', value: mediumSolved, color: '#f59e0b' },
    { name: 'Hard', value: hardSolved, color: '#ef4444' }
  ].filter(d => d.value > 0);

  // Contest Rating Progression Data
  const contestProgressionData = [...contestHistory]
    .filter(h => h.rating_after && h.rating_after !== 'N/A' && !isNaN(Number(h.rating_after)))
    .sort((a, b) => (new Date(a.date).getTime() || 0) - (new Date(b.date).getTime() || 0))
    .map(h => ({
      date: h.date,
      rating: Number(h.rating_after),
      name: h.contest_name,
      rank: h.contest_rank,
      solved: h.problems_solved
    }));

  const handlePrintDossier = () => {
    document.body.classList.add('printing-dossier');
    window.print();
    setTimeout(() => {
      document.body.classList.remove('printing-dossier');
    }, 1000);
  };

  const tabs = [
    { id: 'overview', label: '1. Overview', icon: Activity },
    { id: 'dsa', label: '2. DSA Breakdown', icon: Brain },
    { id: 'contests', label: '3. Contests', icon: Award },
    { id: 'activity', label: '4. Heatmap', icon: Calendar },
    { id: 'submissions', label: `5. Submissions (${submissions.length})`, icon: FileText },
    { id: 'badges', label: `6. Badges (${badges.length})`, icon: Award },
    { id: 'languages', label: '7. Languages', icon: CheckCircle2 },
    { id: 'topics', label: '8. Topics & Skills', icon: Target },
    { id: 'telemetry', label: '9. Data Quality', icon: ShieldCheck }
  ];

  return typeof document !== 'undefined'
    ? createPortal(
        <div
          id="modal-scroll-container"
          role="dialog"
          aria-modal="true"
          data-modal-active="true"
          className="fixed inset-0 z-[999999] bg-slate-950/85 dark:bg-black/90 backdrop-blur-md animate-fade-in text-slate-900 font-sans p-0 sm:p-4 md:p-6 flex flex-col items-center justify-end sm:justify-center overflow-y-auto overscroll-contain touch-pan-y print:static print:bg-white print:p-0"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div
            className="w-full max-w-4xl lg:max-w-5xl my-0 sm:my-auto mx-auto bg-white dark:bg-[#070A14] text-slate-900 dark:text-slate-100 shadow-2xl dark:shadow-[0_25px_60px_rgba(0,0,0,0.9)] border border-slate-200/80 dark:border-white/15 rounded-t-[28px] sm:rounded-3xl sm:rounded-[32px] overflow-hidden flex flex-col max-h-[92vh] sm:max-h-[90vh] transition-all duration-300 shrink-0 print:max-h-none print:overflow-visible print:border-none print:shadow-none print:rounded-none animate-slide-up sm:animate-scale-in overscroll-contain"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Native iOS-style Drag Pill Handle for Mobile */}
            <SwipeHandle
              onClose={onClose}
              className="sm:hidden pt-2.5 pb-1 bg-gradient-to-r from-slate-900 via-navy-950 to-indigo-950 shrink-0"
              pillClassName="bg-white/40 hover:bg-white/60"
            />

            {/* 1. TOP HERO HEADER & IDENTITY - ELEGANT PERFECTLY ALIGNED HEADER */}
            <div className="bg-gradient-to-r from-slate-900 via-navy-950 to-indigo-950 text-white px-3.5 sm:px-6 py-3 sm:py-4 border-b border-indigo-500/20 shrink-0 relative z-10 shadow-lg">
              <div className="flex items-start sm:items-center justify-between gap-2.5 sm:gap-4 min-w-0">
                {/* Avatar & Student Name */}
                <div className="flex items-start sm:items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1">
                  <button
                    onClick={onClose}
                    className="hidden sm:flex p-2 rounded-full bg-white/10 hover:bg-white/20 active:bg-white/30 text-slate-200 hover:text-white transition-all cursor-pointer shrink-0 shadow-md"
                    title="Back"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>

                  <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-gradient-to-tr from-brand-600 via-indigo-600 to-purple-600 text-white flex items-center justify-center font-black text-base sm:text-xl shadow-md border-2 border-white/20 shrink-0 mt-0.5 sm:mt-0">
                    {st.name ? st.name.charAt(0).toUpperCase() : (initialStudent?.name?.charAt(0)?.toUpperCase() || 'S')}
                  </div>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    {/* Line 1: Name + Reg No + Category Badge */}
                    <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap min-w-0">
                      <h2 className="text-sm sm:text-lg font-black text-white tracking-tight leading-snug break-words">
                        {st.name || initialStudent?.name || 'Student Profile'}
                      </h2>

                      {(st.reg_no || initialStudent?.reg_no) && (
                        <span className="font-mono font-black text-amber-300 text-[10px] sm:text-xs bg-amber-950/70 px-1.5 sm:px-2 py-0.5 rounded-md border border-amber-500/40 shrink-0">
                          {st.reg_no || initialStudent?.reg_no}
                        </span>
                      )}

                      <span className="hidden md:inline-flex px-2 py-0.5 rounded-full bg-brand-500/20 text-brand-300 border border-brand-400/30 text-[10px] font-black uppercase tracking-wider shrink-0">
                        Institutional Intelligence
                      </span>
                    </div>

                    {/* Line 2: Department, Batch, Section, Cutoff */}
                    <div className="text-[10px] sm:text-xs text-slate-200 font-semibold flex items-center gap-1 sm:gap-1.5 flex-wrap leading-tight sm:leading-snug min-w-0 pt-0.5">
                      {(() => {
                        const dept = st.department || st.dept_code || initialStudent?.department?.name || initialStudent?.department?.code || initialStudent?.dept;
                        const rawBatch = st.batch || st.year_level || initialStudent?.batch || initialStudent?.year_level;
                        const batchStr = rawBatch ? (String(rawBatch).includes('Year') ? String(rawBatch) : `${rawBatch} Year`) : '';
                        const sec = st.section || initialStudent?.section;
                        const secStr = hasValidSection ? `Sec ${sec}` : '';
                        const cutoffVal = st.twelfth_cutoff ?? st.twelfthCutoff ?? st.cutoff ?? initialStudent?.twelfth_cutoff ?? initialStudent?.twelfthCutoff ?? initialStudent?.cutoff;
                        const cutoffStr = cutoffVal !== null && cutoffVal !== undefined && cutoffVal !== '' && !isNaN(Number(cutoffVal)) ? `Cutoff: ${Number(cutoffVal).toFixed(1)}` : null;

                        const metaParts = [
                          dept ? <span key="dept" className="text-white font-bold leading-tight">{dept}</span> : null,
                          batchStr ? <span key="batch" className="text-slate-200 font-medium bg-white/10 px-1.5 py-0.5 rounded text-[10px] sm:text-[11px]">{batchStr}</span> : null,
                          secStr ? <span key="sec" className="text-slate-200 font-medium bg-white/10 px-1.5 py-0.5 rounded text-[10px] sm:text-[11px]">{secStr}</span> : null,
                          cutoffStr ? <span key="cutoff" className="text-cyan-300 font-mono font-bold bg-cyan-950/60 px-1.5 py-0.5 rounded border border-cyan-500/30 text-[10px] sm:text-[11px]">{cutoffStr}</span> : null
                        ].filter(Boolean);

                        return metaParts.map((part, idx) => (
                          <React.Fragment key={idx}>
                            {idx > 0 && <span className="hidden sm:inline-block w-1.5 h-1.5 rounded-full bg-slate-400 align-middle mx-0.5 shrink-0" />}
                            {part}
                          </React.Fragment>
                        ));
                      })()}
                    </div>
                  </div>
                </div>

                {/* Header Action Buttons */}
                <div className="flex items-center gap-2 sm:gap-3 shrink-0 self-start sm:self-center">
                  {st.leetcode_url && (
                    <a
                      href={st.leetcode_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hidden xl:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 text-xs font-bold transition-all cursor-pointer shadow-xs"
                      title="Primary LeetCode Account"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>@{st.username || 'LeetCode'}</span>
                    </a>
                  )}

                  <button
                    onClick={() => setShowEditOverlay(true)}
                    className="p-1.5 sm:px-3.5 sm:py-2 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black text-xs shadow-md shadow-amber-500/20 transition-all cursor-pointer flex items-center justify-center gap-1.5 shrink-0 hover:scale-105 active:scale-95"
                    title="Edit Student Record"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Edit</span>
                  </button>

                  <button
                    onClick={handleRefreshStudent}
                    disabled={refreshing}
                    className="p-1.5 sm:px-3.5 sm:py-2 rounded-full bg-brand-600 hover:bg-brand-500 disabled:opacity-50 text-white text-xs font-extrabold shadow-sm transition-all cursor-pointer flex items-center justify-center gap-1.5 shrink-0"
                    title="Live Refresh LeetCode Data"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                    <span className="hidden sm:inline">{refreshing ? 'Syncing...' : 'Live Refresh'}</span>
                  </button>

                  <button
                    onClick={handlePrintDossier}
                    className="hidden sm:flex px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-full bg-white/10 hover:bg-white/20 text-slate-200 font-bold text-xs transition-all cursor-pointer items-center justify-center gap-1.5 border border-white/20 shadow-xs shrink-0"
                    title="Print Dossier"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Print</span>
                  </button>

                  <button
                    onClick={onClose}
                    className="p-1.5 sm:p-2 rounded-full bg-white/10 hover:bg-white/20 active:bg-white/30 text-slate-200 hover:text-white transition-all cursor-pointer shrink-0 shadow-md flex items-center justify-center"
                    title="Close Modal"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* TAB SELECTOR NAVIGATION BAR - HORIZONTAL SWIPE ON MOBILE, RESPONSIVE GRID ON TABLET/DESKTOP */}
            <div className="bg-slate-100/90 dark:bg-[#0B0F19]/90 backdrop-blur-md px-3 sm:px-6 py-2 border-b border-slate-200/80 dark:border-white/10 flex sm:grid sm:grid-cols-4 lg:grid-cols-5 overflow-x-auto no-scrollbar scrollbar-none gap-1.5 sm:gap-2 shrink-0 sticky top-0 z-50 touch-pan-x">
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setActiveTab(tab.id as any);
                      document.getElementById('modal-content-body')?.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className={`px-3 py-2 rounded-xl text-[11px] sm:text-xs font-black transition-all cursor-pointer flex items-center justify-start gap-1.5 shrink-0 sm:shrink sm:w-full whitespace-nowrap shadow-2xs touch-manipulation active:scale-95 ${
                      isActive
                        ? 'bg-gradient-to-r from-brand-600 via-indigo-600 to-purple-600 text-white shadow-md shadow-brand-500/20 border border-brand-500/30 scale-[1.02] z-10'
                        : 'bg-white dark:bg-[#121827] hover:bg-slate-200/70 dark:hover:bg-[#1a233a] text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-white/10'
                    }`}
                  >
                    <tab.icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-white' : 'text-brand-600 dark:text-brand-400'}`} />
                    <span className="truncate text-left">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* 2. MAIN CONTENT BODY (SEAMLESS LIGHT & DARK THEME) */}
            <div
              id="modal-content-body"
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y p-4 sm:p-6 bg-slate-50/70 dark:bg-[#070A14] text-slate-900 dark:text-slate-100 flex flex-col gap-6 pb-[max(6rem,env(safe-area-inset-bottom,24px))] scroll-smooth custom-scrollbar print:max-h-none print:overflow-visible print:bg-white print:p-0 print:pb-0"
            >
              {loading ? (
                <div className="py-24 flex flex-col items-center justify-center gap-3">
                  <RefreshCw className="w-10 h-10 text-brand-600 dark:text-brand-400 animate-spin" />
                  <p className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Compiling complete student intelligence ledger...
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-extrabold">Loading DSA metrics, contest ratings, submissions, and badges</p>
                </div>
              ) : (
                <>
                  {/* TAB 1: EXECUTIVE PERFORMANCE KPI DASHBOARD */}
                  {activeTab === 'overview' && (
                    <div id="overview" className="space-y-4 animate-fade-in scroll-mt-20">
                      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
                        <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                          <Activity className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                          <span>1. Executive Performance KPI Dashboard</span>
                        </h3>
                        <span className={`text-[11px] font-black font-sans px-3 py-1 rounded-full border shadow-2xs ${
                          intelData?.data_quality?.profile_verified === false
                            ? 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-500/30'
                            : 'text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-500/30'
                        }`}>
                          {intelData?.data_quality?.profile_verified === false ? 'Pending Verification' : 'Official LeetCode Synced Data'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
                        {/* KPI 1: Total Solved */}
                        <div className="col-span-2 bg-white dark:bg-[#0c1424] p-4 sm:p-5 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm hover:shadow-md hover:border-brand-300 transition-all flex flex-col items-center text-center">
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider block">Total Solved</span>
                          <div className="text-2xl sm:text-3xl font-black text-slate-950 dark:text-white font-sans tracking-tight tabular-nums">
                            {totalSolved}
                          </div>
                          <div className="flex justify-center items-center gap-1 text-[11px] font-extrabold font-sans tracking-tight pt-1">
                            <span className="text-emerald-600 dark:text-emerald-400">{easySolved}E</span>
                            <span className="text-slate-400">•</span>
                            <span className="text-amber-600 dark:text-amber-400">{mediumSolved}M</span>
                            <span className="text-slate-400">•</span>
                            <span className="text-rose-600 dark:text-rose-400">{hardSolved}H</span>
                          </div>
                        </div>

                        {/* KPI 2: Acceptance Rate */}
                        <div className="col-span-2 bg-white dark:bg-[#0c1424] p-4 sm:p-5 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm hover:shadow-md hover:border-brand-300 transition-all flex flex-col items-center text-center">
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider block">Acceptance Rate</span>
                          <div className="text-2xl sm:text-3xl font-black text-slate-950 dark:text-white font-sans tracking-tight tabular-nums">
                            {coding.acceptance_rate || 'N/A'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-black truncate pt-1">
                            {coding.total_submissions ? `${coding.total_submissions} Total Submissions` : 'Profile Synchronized'}
                          </div>
                        </div>

                        {/* KPI 3: Contest Rating */}
                        <div 
                          className="col-span-2 bg-purple-50/60 dark:bg-purple-950/25 p-4 sm:p-5 rounded-3xl border border-purple-200/80 dark:border-purple-500/20 shadow-sm hover:shadow-md hover:border-purple-300 transition-all flex flex-col items-center text-center cursor-pointer"
                          title={rawRatingVal && !isNaN(Number(rawRatingVal)) ? `Exact Rating: ${Number(rawRatingVal).toFixed(3)}` : undefined}
                        >
                          <span className="text-[10px] font-black text-purple-700 dark:text-purple-300 uppercase tracking-wider block">Contest Rating</span>
                          <div className="text-2xl sm:text-3xl font-black text-purple-950 dark:text-purple-100 font-sans tracking-tight tabular-nums">
                            {contestRatingVal}
                          </div>
                          <div className="text-[11px] text-purple-700/80 dark:text-purple-300/80 font-black truncate pt-1">
                            {contestsAttendedVal && contestsAttendedVal !== '0' ? `${contestsAttendedVal} Contests Attended` : 'Verified Profile'}
                          </div>
                        </div>

                        {/* KPI 4: Global Rank */}
                        <div className="col-span-2 bg-blue-50/60 dark:bg-blue-950/25 p-4 sm:p-5 rounded-3xl border border-blue-200/80 dark:border-blue-500/20 shadow-sm hover:shadow-md hover:border-blue-300 transition-all flex flex-col items-center text-center">
                          <span className="text-[10px] font-black text-blue-700 dark:text-blue-300 uppercase tracking-wider block">Global Rank</span>
                          <div className="text-xl sm:text-2xl font-black text-blue-950 dark:text-blue-100 font-sans tracking-tight tabular-nums truncate w-full text-center">
                            {globalRankVal}
                          </div>
                          <div className="text-[11px] text-blue-700/80 dark:text-blue-300/80 font-black truncate pt-1">
                            {topPercentageVal && topPercentageVal !== 'N/A' ? `Top ${topPercentageVal}` : 'N/A'}
                          </div>
                        </div>
                      </div>

                      {/* Secondary Student Activity Row */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="bg-white dark:bg-[#0c1424] p-4 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center">
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider block">Active Coding Days</span>
                          <div className="text-xl font-black text-slate-900 dark:text-white font-sans tracking-tight mt-0.5">
                            {activity.active_days ?? coding.active_days ?? 0} Days
                          </div>
                        </div>

                        <div className="bg-white dark:bg-[#0c1424] p-4 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center">
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider block">Activity Streak</span>
                          <div className="text-xl font-black text-amber-600 dark:text-amber-400 font-sans tracking-tight mt-0.5 flex justify-center items-center gap-1">
                            <Activity className="w-4 h-4 text-amber-500" />
                            <span>{activity.current_streak ?? 0} Days</span>
                          </div>
                        </div>

                        <div className="bg-white dark:bg-[#0c1424] p-4 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm hover:shadow-md transition-all flex flex-col items-center text-center">
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider block">Primary Language</span>
                          <div className="text-base font-black text-brand-600 dark:text-brand-400 font-sans tracking-tight mt-1 truncate w-full text-center">
                            {intelData?.primary_language || '—'}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB 2: DSA / PROBLEM-SOLVING DIFFICULTY INTELLIGENCE */}
                  {activeTab === 'dsa' && (
                    <div id="dsa" className="bg-white dark:bg-[#0c1424] p-4 sm:p-6 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm space-y-6 animate-fade-in scroll-mt-20">
                      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
                        <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                          <Brain className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                          <span>2. DSA / Problem-Solving Intelligence</span>
                        </h3>
                        <span className="text-[11px] font-black text-slate-700 dark:text-slate-300 font-sans bg-slate-100 dark:bg-white/5 px-3 py-1 rounded-full border border-slate-200 dark:border-white/10">Real-Time Solved Data</span>
                      </div>

                      {/* Primary KPI Summary Row */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                        <div className="p-4 rounded-3xl bg-indigo-50/60 dark:bg-indigo-950/25 border border-indigo-200/80 dark:border-indigo-500/20 hover:border-indigo-300 transition-all">
                          <span className="text-[10px] font-black text-indigo-700 dark:text-indigo-300 uppercase tracking-wider block">Total Solved</span>
                          <div className="text-2xl font-black text-indigo-950 dark:text-indigo-100 font-sans tracking-tight tabular-nums mt-0.5">{totalSolved}</div>
                        </div>

                        <div className="p-4 rounded-3xl bg-blue-50/60 dark:bg-blue-950/25 border border-blue-200/80 dark:border-blue-500/20 hover:border-blue-300 transition-all">
                          <span className="text-[10px] font-black text-blue-700 dark:text-blue-300 uppercase tracking-wider block">Total Submissions</span>
                          <div className="text-2xl font-black text-blue-950 dark:text-blue-100 font-sans tracking-tight tabular-nums mt-0.5">{totalSubmissions > 0 ? totalSubmissions : 'Synced'}</div>
                        </div>

                        <div className="p-4 rounded-3xl bg-emerald-50/60 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-500/20 hover:border-emerald-300 transition-all">
                          <span className="text-[10px] font-black text-emerald-700 dark:text-emerald-300 uppercase tracking-wider block">Active Coding Days</span>
                          <div className="text-2xl font-black text-emerald-950 dark:text-emerald-100 font-sans tracking-tight tabular-nums mt-0.5">{activeDaysCount} Days</div>
                        </div>

                        <div className="p-4 rounded-3xl bg-amber-50/60 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-500/20 hover:border-amber-300 transition-all">
                          <span className="text-[10px] font-black text-amber-700 dark:text-amber-300 uppercase tracking-wider block">Acceptance Rate</span>
                          <div className="text-2xl font-black text-amber-950 dark:text-amber-100 font-sans tracking-tight tabular-nums mt-0.5">{acceptanceRateVal}</div>
                        </div>
                      </div>

                      {/* Difficulty Breakdown & Pie Chart */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center pt-2 border-t border-slate-200 dark:border-white/10">
                        <div className="md:col-span-2 space-y-4">
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <span className="text-[11px] font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider block">Difficulty Volume Breakdown</span>
                            <span className="text-[11px] font-black font-sans tracking-tight text-indigo-900 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 px-3 py-1 rounded-full border border-indigo-200 dark:border-indigo-500/30">
                              Sum: {easySolved} Easy + {mediumSolved} Medium + {hardSolved} Hard = {totalSolved} Total
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-3 text-center">
                            <div className="p-4 rounded-3xl bg-emerald-50/60 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-500/20 hover:border-emerald-300 transition-all">
                              <span className="text-[10px] font-black text-emerald-700 dark:text-emerald-300 uppercase">Easy</span>
                              <div className="text-3xl font-black text-emerald-950 dark:text-emerald-100 font-sans tracking-tight tabular-nums mt-1">{easySolved}</div>
                              <span className="text-[11px] font-black text-emerald-600 dark:text-emerald-400">{easyPct}% of total</span>
                            </div>

                            <div className="p-4 rounded-3xl bg-amber-50/60 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-500/20 hover:border-amber-300 transition-all">
                              <span className="text-[10px] font-black text-amber-700 dark:text-amber-300 uppercase">Medium</span>
                              <div className="text-3xl font-black text-amber-950 dark:text-amber-100 font-sans tracking-tight tabular-nums mt-1">{mediumSolved}</div>
                              <span className="text-[11px] font-black text-amber-600 dark:text-amber-400">{mediumPct}% of total</span>
                            </div>

                            <div className="p-4 rounded-3xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200/80 dark:border-rose-500/20 hover:border-rose-300 transition-all">
                              <span className="text-[10px] font-black text-rose-700 dark:text-rose-300 uppercase">Hard</span>
                              <div className="text-3xl font-black text-rose-950 dark:text-rose-100 font-sans tracking-tight tabular-nums mt-1">{hardSolved}</div>
                              <span className="text-[11px] font-black text-rose-600 dark:text-rose-400">{hardPct}% of total</span>
                            </div>
                          </div>

                          <div className="space-y-1.5 pt-2">
                            <div className="w-full bg-slate-100 dark:bg-white/10 h-5 rounded-full overflow-hidden flex border border-slate-200 dark:border-white/10">
                              <div className="bg-emerald-500 h-full transition-all" style={{ width: `${easyPct}%` }} title={`Easy: ${easySolved}`} />
                              <div className="bg-amber-500 h-full transition-all" style={{ width: `${mediumPct}%` }} title={`Medium: ${mediumSolved}`} />
                              <div className="bg-rose-500 h-full transition-all" style={{ width: `${hardPct}%` }} title={`Hard: ${hardSolved}`} />
                            </div>
                            <div className="flex items-center justify-between text-xs font-black text-slate-700 dark:text-slate-300 font-sans tracking-tight">
                              <span>Easy: {easyPct}%</span>
                              <span>Medium: {mediumPct}%</span>
                              <span>Hard: {hardPct}%</span>
                            </div>
                          </div>
                        </div>

                        <div className="h-52 flex items-center justify-center">
                          {difficultyPieData.length > 0 ? (
                            <ResponsiveContainer width="100%" height="100%">
                              <PieChart>
                                <Pie
                                  data={difficultyPieData}
                                  cx="50%"
                                  cy="50%"
                                  innerRadius={50}
                                  outerRadius={75}
                                  paddingAngle={4}
                                  dataKey="value"
                                >
                                  {difficultyPieData.map((entry, index) => (
                                    <Cell key={`cell-${index}`} fill={entry.color} />
                                  ))}
                                </Pie>
                                <RechartsTooltip
                                  contentStyle={{
                                    backgroundColor: '#0c1424',
                                    border: '1px solid rgba(255,255,255,0.15)',
                                    borderRadius: '12px',
                                    color: '#f8fafc',
                                    fontSize: '11px',
                                    fontWeight: 'bold',
                                    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.4)'
                                  }}
                                  itemStyle={{
                                    color: '#818cf8',
                                    fontSize: '12px',
                                    fontWeight: 'bold'
                                  }}
                                  labelStyle={{
                                    color: '#94a3b8',
                                    fontSize: '11px',
                                    fontWeight: 'bold'
                                  }}
                                  formatter={(value: any, name: any) => [`${value} Solved`, `${name}`]}
                                />
                              </PieChart>
                            </ResponsiveContainer>
                          ) : (
                            <div className="text-center text-xs text-slate-500 dark:text-slate-400 font-extrabold">No solved problems recorded.</div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB 3: CONTEST INTELLIGENCE */}
                  {activeTab === 'contests' && (
                    <div id="contests" className="bg-white dark:bg-[#0c1424] p-4 sm:p-6 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm space-y-6 animate-fade-in scroll-mt-20">
                      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
                        <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                          <Award className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                          <span>3. Contest Intelligence &amp; Rating Progression</span>
                        </h3>
                        <span className="text-[11px] font-black text-purple-900 dark:text-purple-300 font-sans tracking-tight bg-purple-50 dark:bg-purple-950/40 px-3 py-1 rounded-full border border-purple-200 dark:border-purple-500/30">
                          {bestRatingVal ? `Peak Rating: ${bestRatingVal}` : 'Official Contest Record'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                        <div className="p-3.5 rounded-2xl bg-purple-50/60 dark:bg-purple-950/25 border border-purple-200/80 dark:border-purple-500/20">
                          <span className="text-[10px] font-black text-purple-700 dark:text-purple-300 uppercase">Current Rating</span>
                          <div className="text-2xl font-black text-purple-950 dark:text-purple-100 font-sans tracking-tight tabular-nums mt-0.5">
                            {contestRatingVal}
                          </div>
                        </div>

                        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 shadow-2xs">
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase">Best Rating</span>
                          <div className="text-2xl font-black text-slate-950 dark:text-white font-sans tracking-tight tabular-nums mt-0.5">
                            {bestRatingVal}
                          </div>
                        </div>

                        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 shadow-2xs">
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase">Contests Attended</span>
                          <div className="text-2xl font-black text-slate-950 dark:text-white font-sans tracking-tight tabular-nums mt-0.5">
                            {contestsAttendedVal}
                          </div>
                        </div>

                        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 shadow-2xs">
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase">Best Rank</span>
                          <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 font-sans tracking-tight tabular-nums mt-0.5">
                            {bestRankVal}
                          </div>
                        </div>
                      </div>

                      {/* Progression Chart — Chronological Order */}
                      {contestProgressionData.length > 1 && (
                        <div className="p-4 rounded-2xl bg-slate-50/80 dark:bg-white/5 border border-slate-200 dark:border-white/10 space-y-2 shadow-2xs">
                          <span className="text-[11px] font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider block">
                            Official Contest Rating Progression History ({contestProgressionData.length} contests)
                          </span>
                          <div className="h-48 w-full">
                            <ResponsiveContainer width="100%" height="100%">
                              <AreaChart data={contestProgressionData}>
                                <defs>
                                  <linearGradient id="ratingGrad" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.3} />
                                    <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0.0} />
                                  </linearGradient>
                                </defs>
                                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.3} />
                                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 'bold' }} stroke="#64748b" />
                                <YAxis domain={['dataMin - 50', 'dataMax + 50']} tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 'bold' }} stroke="#64748b" />
                                <RechartsTooltip
                                  contentStyle={{
                                    backgroundColor: '#0c1424',
                                    border: '1px solid rgba(255,255,255,0.15)',
                                    borderRadius: '12px',
                                    color: '#f8fafc',
                                    fontSize: '11px',
                                    fontWeight: 'bold',
                                    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.4)'
                                  }}
                                  itemStyle={{
                                    color: '#c084fc',
                                    fontSize: '12px',
                                    fontWeight: 'bold'
                                  }}
                                  labelStyle={{
                                    color: '#94a3b8',
                                    fontSize: '11px',
                                    fontWeight: 'bold'
                                  }}
                                  formatter={(value: any) => [`Rating: ${value}`, 'Contest Rating']}
                                />
                                <Area type="monotone" dataKey="rating" stroke="#8b5cf6" strokeWidth={2.5} fillOpacity={1} fill="url(#ratingGrad)" />
                              </AreaChart>
                            </ResponsiveContainer>
                          </div>
                        </div>
                      )}

                      {/* Contest History Ledger */}
                      <div className="space-y-2">
                        <span className="text-[11px] font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider block">
                          Recent Contest History ({contestHistoryList.length} Sessions)
                        </span>
                        {contestHistoryList.length > 0 ? (
                          <div className="w-full">
                            {/* Desktop Table View */}
                            <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm bg-white dark:bg-[#0c1424]">
                              <table className="w-full text-left text-xs whitespace-nowrap">
                                <thead className="bg-slate-100 dark:bg-white/5 text-slate-950 dark:text-white font-black uppercase text-[10px] border-b border-slate-200 dark:border-white/10">
                                  <tr>
                                    <th className="py-2.5 px-3">Contest Name</th>
                                    <th className="py-2.5 px-3">Date</th>
                                    <th className="py-2.5 px-3 text-center">Rank</th>
                                    <th className="py-2.5 px-3 text-center">Score / Solved</th>
                                    <th className="py-2.5 px-3 text-right">Rating After</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-white/5 font-bold text-slate-900 dark:text-slate-200">
                                  {contestHistoryList.map((h: any, idx: number) => (
                                    <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-white/5 transition-colors">
                                      <td className="py-2.5 px-3 font-extrabold text-slate-950 dark:text-white">{h.contest_name}</td>
                                      <td className="py-2.5 px-3 font-mono font-bold text-slate-600 dark:text-slate-400">{h.date}</td>
                                      <td className="py-2.5 px-3 text-center font-mono font-black text-purple-700 dark:text-purple-400">{h.contest_rank}</td>
                                      <td className="py-2.5 px-3 text-center font-extrabold text-emerald-600 dark:text-emerald-400">{h.problems_solved} / {h.total_problems || 4}</td>
                                      <td className="py-2.5 px-3 text-right font-mono font-black text-slate-950 dark:text-white">{h.rating_after}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>

                            {/* Mobile Card View */}
                            <div className="md:hidden flex flex-col gap-3">
                              {contestHistoryList.map((h: any, idx: number) => (
                                <div key={idx} className="p-4 rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c1424] space-y-3 shadow-sm">
                                  <div className="flex justify-between items-start gap-2">
                                    <span className="font-extrabold text-slate-950 dark:text-white text-sm leading-tight">{h.contest_name}</span>
                                    <span className="px-2 py-1 rounded-lg bg-purple-100 dark:bg-purple-950/50 text-purple-900 dark:text-purple-300 font-mono font-black text-[10px] shrink-0 border border-purple-200 dark:border-purple-500/30">
                                      Rank: {h.contest_rank}
                                    </span>
                                  </div>
                                  
                                  <div className="grid grid-cols-2 gap-2 text-xs">
                                    <div>
                                      <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase block">Date</span>
                                      <span className="font-mono font-bold text-slate-700 dark:text-slate-300 mt-0.5 inline-block">{h.date}</span>
                                    </div>
                                    <div className="text-right">
                                      <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase block">Score / Solved</span>
                                      <span className="font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 inline-block">{h.problems_solved} / {h.total_problems || 4}</span>
                                    </div>
                                    <div className="col-span-2 pt-2 border-t border-slate-100 dark:border-white/10 mt-1 flex justify-between items-center">
                                      <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase">Rating After</span>
                                      <span className="font-mono font-black text-slate-950 dark:text-white text-sm">{h.rating_after}</span>
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400 font-extrabold bg-slate-50 dark:bg-white/5 rounded-2xl border border-slate-200 dark:border-white/10">
                            No contest participation history recorded.
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* TAB 4: CODING ACTIVITY HEATMAP */}
                  {activeTab === 'activity' && (
                    <div id="activity" className="bg-white dark:bg-[#0c1424] p-4 sm:p-6 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm space-y-6 animate-fade-in scroll-mt-20">
                      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
                        <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                          <Calendar className="w-4 h-4 text-amber-500" />
                          <span>4. Coding Activity Calendar &amp; Consistency</span>
                        </h3>
                        <span className="text-[11px] font-black text-amber-900 dark:text-amber-300 font-sans tracking-tight bg-amber-50 dark:bg-amber-950/40 px-3 py-1 rounded-xl border border-amber-200 dark:border-amber-500/30">
                          Active Days: {activity.active_days ?? coding.active_days ?? 'N/A'}
                        </span>
                      </div>

                      {/* 7d, 30d, 90d, 365d Submission Counters */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                        <div className="p-4 rounded-3xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 space-y-1 hover:border-amber-400/40 hover:shadow-md transition-all">
                          <span className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider block">7-Day Submissions</span>
                          <div className="text-2xl sm:text-3xl font-black text-amber-600 dark:text-amber-400 font-sans tracking-tight tabular-nums">
                            {sub7d}
                          </div>
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 block font-sans uppercase">Past 7 Days Activity</span>
                        </div>

                        <div className="p-4 rounded-3xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 space-y-1 hover:border-brand-400/40 hover:shadow-md transition-all">
                          <span className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider block">30-Day Submissions</span>
                          <div className="text-2xl sm:text-3xl font-black text-brand-600 dark:text-brand-400 font-sans tracking-tight tabular-nums">
                            {sub30d}
                          </div>
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 block font-sans uppercase">Past 30 Days Activity</span>
                        </div>

                        <div className="p-4 rounded-3xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 space-y-1 hover:border-blue-400/40 hover:shadow-md transition-all">
                          <span className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider block">90-Day Submissions</span>
                          <div className="text-2xl sm:text-3xl font-black text-blue-600 dark:text-blue-400 font-sans tracking-tight tabular-nums">
                            {sub90d}
                          </div>
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 block font-sans uppercase">Past 90 Days Activity</span>
                        </div>

                        <div className="p-4 rounded-3xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 space-y-1 hover:border-purple-400/40 hover:shadow-md transition-all">
                          <span className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider block">365-Day Submissions</span>
                          <div className="text-2xl sm:text-3xl font-black text-purple-600 dark:text-purple-400 font-sans tracking-tight tabular-nums">
                            {sub365d}
                          </div>
                          <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 block font-sans uppercase">Full Year / All Time</span>
                        </div>
                      </div>

                      {/* Submission Heatmap Grid */}
                      <div className="p-5 rounded-3xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10 space-y-3">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider block">
                            LeetCode Contribution Activity Calendar (Past 365 Days)
                          </span>
                          {activity.most_active_day && activity.most_active_day !== 'N/A' && (
                            <span className="text-[11px] font-black text-emerald-800 dark:text-emerald-300 font-sans bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-0.5 rounded-lg border border-emerald-200 dark:border-emerald-500/30">
                              Most active day: {activity.most_active_day}
                            </span>
                          )}
                        </div>
                        {activity.heatmap && activity.heatmap.length > 0 ? (
                          <div className="overflow-x-auto overscroll-x-contain pb-1">
                            <div className="grid grid-flow-row grid-cols-7 sm:grid-cols-14 gap-1.5 pt-1 min-w-0">
                              {activity.heatmap.map((h: any, idx: number) => {
                                const cnt = h.count || 0;
                                const bg =
                                  cnt === 0
                                    ? 'bg-slate-200/80 dark:bg-white/10 border border-slate-300/40 dark:border-white/5'
                                    : cnt < 3
                                    ? 'bg-emerald-400 text-slate-950 font-black'
                                    : cnt < 6
                                    ? 'bg-emerald-600 text-white font-black'
                                    : 'bg-emerald-700 text-white font-black';
                                return (
                                  <div
                                    key={`${h.date}-${idx}`}
                                    className={`h-7 rounded-xl ${bg} flex items-center justify-center text-[9px] sm:text-[10px] font-black shadow-2xs transition-all hover:scale-115 hover:shadow-md hover:z-10 cursor-pointer`}
                                    title={`${h.date}: ${cnt} submissions`}
                                  >
                                    {cnt > 0 ? cnt : ''}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 font-extrabold bg-white dark:bg-[#0c1424] rounded-2xl border border-slate-200 dark:border-white/10">
                            No submission calendar activity recorded. Click "Live Refresh" to synchronize directly from LeetCode.
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* TAB 5: DEDICATED RECENT SUBMISSIONS PAGE */}
                  {activeTab === 'submissions' && (
                    <div id="submissions" className="bg-white dark:bg-[#0c1424] p-4 sm:p-6 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm space-y-4 animate-fade-in scroll-mt-20">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div>
                          <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                            <FileText className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                            <span>5. Recent Submissions &amp; Problem Solves ({submissions.length} items)</span>
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-0.5">Verified real-time solved problems log from LeetCode profile</p>
                        </div>

                        <input
                          type="text"
                          placeholder="Filter problem title or language..."
                          value={probSearch}
                          onChange={(e) => setProbSearch(e.target.value)}
                          className="px-3.5 py-2 min-h-[38px] rounded-xl text-xs bg-slate-50 dark:bg-[#121827] border border-slate-300 dark:border-white/15 w-full sm:w-64 min-w-0 font-bold text-slate-950 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:outline-none focus:border-brand-500 focus:bg-white dark:focus:bg-[#161f33] transition-colors"
                        />
                      </div>

                      {submissions.length > 0 ? (
                        <div className="w-full">
                          {/* Desktop Table View */}
                          <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm bg-white dark:bg-[#0c1424]">
                            <table className="w-full text-left text-xs whitespace-nowrap">
                              <thead className="bg-slate-100 dark:bg-white/5 text-slate-950 dark:text-white font-black uppercase text-[10px] border-b border-slate-200 dark:border-white/10">
                                <tr>
                                  <th className="py-3 px-3.5">Problem Title</th>
                                  <th className="py-3 px-3.5">Language</th>
                                  <th className="py-3 px-3.5 text-center">Status</th>
                                  <th className="py-3 px-3.5 text-center">Runtime / Memory</th>
                                  <th className="py-3 px-3.5 text-right">Timestamp</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-white/5 font-bold text-slate-900 dark:text-slate-200">
                                {submissions
                                  .filter((s: any) =>
                                    !probSearch ||
                                    (s.title || '').toLowerCase().includes(probSearch.toLowerCase()) ||
                                    (s.language || '').toLowerCase().includes(probSearch.toLowerCase())
                                  )
                                  .map((s: any, idx: number) => (
                                    <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-white/5 transition-colors">
                                        <td className="py-3 px-3.5 font-extrabold text-slate-950 dark:text-white whitespace-normal min-w-[150px]">
                                        {s.title_slug ? (
                                          <a
                                            href={`https://leetcode.com/problems/${s.title_slug}/`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="hover:text-brand-600 dark:hover:text-brand-400 flex items-start gap-1.5 transition-colors"
                                          >
                                            <span className="break-words leading-tight">{s.title}</span>
                                            <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                          </a>
                                        ) : (
                                          <span className="break-words leading-tight">{s.title}</span>
                                        )}
                                      </td>
                                      <td className="py-3 px-3.5">
                                        <span className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-300 font-black text-[10px] border border-blue-200 dark:border-blue-500/30">
                                          {s.language}
                                        </span>
                                      </td>
                                      <td className="py-3 px-3.5 text-center">
                                        <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-300 font-black text-[10px] border border-emerald-200 dark:border-emerald-500/30">
                                          {s.status}
                                        </span>
                                      </td>
                                      <td className="py-3 px-3.5 text-center font-mono font-bold text-slate-700 dark:text-slate-300">
                                        {s.runtime && s.runtime !== 'N/A' ? s.runtime : '—'} {s.memory && s.memory !== 'N/A' ? `• ${s.memory}` : ''}
                                      </td>
                                      <td className="py-3 px-3.5 text-right font-mono font-bold text-slate-600 dark:text-slate-400">{s.timestamp}</td>
                                    </tr>
                                  ))}
                              </tbody>
                            </table>
                          </div>

                          {/* Mobile Card View (One by One) */}
                          <div className="md:hidden flex flex-col gap-3">
                            {submissions
                              .filter((s: any) =>
                                !probSearch ||
                                (s.title || '').toLowerCase().includes(probSearch.toLowerCase()) ||
                                (s.language || '').toLowerCase().includes(probSearch.toLowerCase())
                              )
                              .map((s: any, idx: number) => (
                                <div key={idx} className="p-4 rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c1424] space-y-3 shadow-sm">
                                  <div className="flex justify-between items-start gap-2">
                                    {s.title_slug ? (
                                      <a
                                        href={`https://leetcode.com/problems/${s.title_slug}/`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="font-black text-slate-950 dark:text-white text-sm hover:text-brand-600 dark:hover:text-brand-400 flex items-start gap-1.5 leading-tight flex-1 break-words"
                                      >
                                        <span>{s.title}</span>
                                        <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                      </a>
                                    ) : (
                                      <span className="font-black text-slate-950 dark:text-white text-sm leading-tight flex-1 break-words">
                                        {s.title}
                                      </span>
                                    )}
                                    <span className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-300 font-black text-[10px] shrink-0 border border-emerald-200 dark:border-emerald-500/30">
                                      {s.status}
                                    </span>
                                  </div>
                                  
                                  <div className="grid grid-cols-2 gap-2 text-xs">
                                    <div>
                                      <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase block">Language</span>
                                      <span className="font-black text-blue-900 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 rounded border border-blue-200 dark:border-blue-500/30 mt-0.5 inline-block">{s.language}</span>
                                    </div>
                                    <div className="text-right">
                                      <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase block">Timestamp</span>
                                      <span className="font-mono font-bold text-slate-700 dark:text-slate-300 mt-0.5 inline-block">{s.timestamp}</span>
                                    </div>
                                    <div className="col-span-2 pt-2 border-t border-slate-100 dark:border-white/10 mt-1">
                                      <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase block">Runtime / Memory</span>
                                      <span className="font-mono font-bold text-slate-700 dark:text-slate-300 mt-0.5 inline-block">
                                        {s.runtime && s.runtime !== 'N/A' ? s.runtime : '—'} {s.memory && s.memory !== 'N/A' ? `• ${s.memory}` : ''}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              ))}
                          </div>
                        </div>
                      ) : (
                        <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 font-extrabold bg-slate-50 dark:bg-white/5 rounded-2xl border border-slate-200 dark:border-white/10">
                          No recent submission activity recorded.
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 6: EARNED BADGES & ACHIEVEMENTS */}
                  {activeTab === 'badges' && (
                    <div id="badges" className="bg-white dark:bg-[#0c1424] p-4 sm:p-6 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm space-y-5 animate-fade-in scroll-mt-20">
                      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
                        <div>
                          <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                            <Award className="w-4 h-4 text-amber-500" />
                            <span>6. Earned Badges &amp; Achievements</span>
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-0.5">Verified LeetCode badges ordered by rank &amp; milestone tier</p>
                        </div>
                        <span className="px-3 py-1 rounded-xl bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-xs font-black font-sans tracking-tight">
                          Total Badges: {badges.length}
                        </span>
                      </div>

                      {badges.length > 0 ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                          {badges.map((b: any, idx: number) => {
                            const badgeStyle = getBadgeTheme(b.display_name);
                            return (
                              <div
                                key={idx}
                                className="p-4 rounded-2xl bg-slate-50/80 dark:bg-white/5 border border-slate-200 dark:border-white/10 flex flex-col items-center text-center space-y-2.5 hover:border-amber-400/60 hover:shadow-md transition-all group"
                              >
                                <div className="w-16 h-16 rounded-2xl flex items-center justify-center relative overflow-hidden shrink-0">
                                  {b.icon_url ? (
                                    <img
                                      src={b.icon_url}
                                      alt={b.display_name}
                                      className="w-14 h-14 object-contain group-hover:scale-110 transition-transform duration-300"
                                      onError={(e) => {
                                        const parent = (e.target as HTMLElement).parentElement;
                                        if (parent) {
                                          parent.innerHTML = badgeStyle.fallbackHtml;
                                        }
                                      }}
                                    />
                                  ) : (
                                    badgeStyle.iconElement
                                  )}
                                </div>

                                <div className="space-y-1 w-full">
                                  <span
                                    className="text-xs font-black text-slate-950 dark:text-white line-clamp-2 block leading-tight min-h-[32px]"
                                    title={b.display_name}
                                  >
                                    {b.display_name}
                                  </span>
                                  <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-black font-mono ${badgeStyle.tagBg}`}>
                                    {b.awarded_at || 'Earned Honor'}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 font-extrabold bg-slate-50 dark:bg-white/5 rounded-2xl border border-slate-200 dark:border-white/10">
                          No LeetCode badges recorded yet for this student.
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 7: LANGUAGE INTELLIGENCE */}
                  {activeTab === 'languages' && (
                    <div id="languages" className="bg-white dark:bg-[#0c1424] p-4 sm:p-6 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm space-y-5 animate-fade-in scroll-mt-20">
                      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
                        <div>
                          <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-amber-500" />
                            <span>7. Language Intelligence</span>
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-0.5">Multi-language problem-solving distribution &amp; proficiency</p>
                        </div>
                        <span className="px-3 py-1 rounded-xl bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-xs font-black font-sans tracking-tight">
                          Primary: {intelData?.primary_language || '—'}
                        </span>
                      </div>

                      {languagesList.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {languagesList.map((l: any, idx: number) => {
                            const maxSolved = languagesList[0]?.solved || 1;
                            const pct = Math.min(100, Math.max(0, Math.round((l.solved / maxSolved) * 100)));
                            const style = getLanguageStyle(l.language);
                            return (
                              <div
                                key={idx}
                                className="p-4 rounded-2xl bg-slate-50/80 dark:bg-white/5 border border-slate-200 dark:border-white/10 space-y-3 hover:border-slate-300 dark:hover:border-white/20 transition-all shadow-2xs"
                              >
                                <div className="flex items-center justify-between text-xs">
                                  <div className="flex items-center gap-2.5">
                                    <span className={`w-3 h-3 rounded-full ${style.dotBg} shadow-xs shrink-0`} />
                                    <span className="font-black text-slate-950 dark:text-white text-base">
                                      {l.language}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className={`px-2.5 py-0.5 rounded-lg text-xs font-black font-mono ${style.badgeBg}`}>
                                      {l.solved} solved
                                    </span>
                                  </div>
                                </div>

                                <div className="space-y-1">
                                  <div className="w-full bg-slate-200/80 dark:bg-white/10 h-3 rounded-full overflow-hidden p-0.5 border border-slate-300/40 dark:border-white/5">
                                    <div className={`h-full rounded-full ${style.barBg} transition-all duration-500`} style={{ width: `${pct}%` }} />
                                  </div>
                                  <div className="flex justify-between items-center text-[10px] font-sans text-slate-600 dark:text-slate-400 font-black pt-0.5">
                                    <span>Relative Volume</span>
                                    <span>{pct}% of top language</span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 font-extrabold bg-slate-50 dark:bg-white/5 rounded-2xl border border-slate-200 dark:border-white/10">
                          No language breakdown data recorded for this student.
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 8: TOPIC & SKILL INTELLIGENCE */}
                  {activeTab === 'topics' && (
                    <div id="topics" className="bg-white dark:bg-[#0c1424] p-4 sm:p-6 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm space-y-5 animate-fade-in scroll-mt-20">
                      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
                        <div>
                          <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                            <Target className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                            <span>8. Topic &amp; Skill Intelligence</span>
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-0.5">Categorized DSA problem-solving mastery breakdown</p>
                        </div>
                        <span className="px-3 py-1 rounded-xl bg-brand-500/10 text-brand-700 dark:text-brand-300 border border-brand-500/30 text-xs font-black font-sans tracking-tight">
                          DSA Proficiency
                        </span>
                      </div>

                      {topicsList.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {topicsList.map((t: any, idx: number) => {
                            const maxT = topicsList[0]?.problems_solved || 1;
                            const pct = Math.min(100, Math.max(0, Math.round((t.problems_solved / maxT) * 100)));
                            const style = getTopicStyle(t.topic_name);
                            return (
                              <div
                                key={idx}
                                className="p-4 rounded-2xl bg-slate-50/80 dark:bg-white/5 border border-slate-200 dark:border-white/10 space-y-3 hover:border-slate-300 dark:hover:border-white/20 transition-all shadow-2xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="space-y-0.5 min-w-0">
                                    <span className="text-sm font-black text-slate-950 dark:text-white block truncate" title={t.topic_name}>
                                      {t.topic_name}
                                    </span>
                                    <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-black ${style.badgeBg}`}>
                                      {t.category || style.badgeText}
                                    </span>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <span className="font-sans tracking-tight tabular-nums font-black text-slate-950 dark:text-white text-base block">
                                      {t.problems_solved}
                                    </span>
                                    <span className="text-[10px] text-slate-500 dark:text-slate-400 font-black uppercase block">Solved</span>
                                  </div>
                                </div>

                                <div className="space-y-1">
                                  <div className="w-full bg-slate-200/80 dark:bg-white/10 h-3 rounded-full overflow-hidden p-0.5 border border-slate-300/40 dark:border-white/5">
                                    <div className={`h-full rounded-full ${style.barBg} transition-all duration-500`} style={{ width: `${pct}%` }} />
                                  </div>
                                  <div className="flex justify-between items-center text-[10px] font-sans text-slate-600 dark:text-slate-400 font-black pt-0.5">
                                    <span>Relative Volume</span>
                                    <span>{pct}% of top topic</span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 font-extrabold bg-slate-50 dark:bg-white/5 rounded-2xl border border-slate-200 dark:border-white/10">
                          Topic-level intelligence unavailable for this student.
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 9: DATA QUALITY & TELEMETRY AUDIT */}
                  {activeTab === 'telemetry' && (
                    <div id="telemetry" className="space-y-4 animate-fade-in scroll-mt-20">
                      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
                        <h3 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          <span>9. Data Quality &amp; Telemetry Audit</span>
                        </h3>
                        <span className={`text-[11px] font-black font-sans px-3 py-1 rounded-full border shadow-2xs flex items-center gap-1.5 ${
                          intelData?.data_quality?.profile_verified === false
                            ? 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-500/30'
                            : 'text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-500/30'
                        }`}>
                          <span className={`w-2 h-2 rounded-full ${intelData?.data_quality?.profile_verified === false ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse'}`} />
                          {intelData?.data_quality?.profile_verified === false ? 'Verification Pending' : 'Official LeetCode Synced Telemetry'}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {/* Audit Card 1: Data Verification */}
                        <div className="bg-white dark:bg-[#0c1424] p-5 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider">Verification Status</span>
                            <CheckCircle className={`w-5 h-5 ${intelData?.data_quality?.profile_verified === false ? 'text-amber-500' : 'text-emerald-600 dark:text-emerald-400'}`} />
                          </div>
                          <div className={`text-2xl font-black font-sans tracking-tight ${intelData?.data_quality?.profile_verified === false ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                            {st.fetch_status || (intelData?.data_quality?.profile_verified === false ? 'Pending' : 'Verified')}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 font-bold leading-relaxed">
                            Official LeetCode API &amp; Institutional Database Telemetry Audit.
                          </p>
                        </div>

                        {/* Audit Card 2: Fetch Latency */}
                        <div className="bg-white dark:bg-[#0c1424] p-5 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider">Fetch Latency</span>
                            <Activity className="w-5 h-5 text-amber-500" />
                          </div>
                          <div className="text-2xl font-black text-amber-600 dark:text-amber-400 font-sans tracking-tight tabular-nums">
                            {fetchLatency ? `${fetchLatency} ms` : (intelData?.fetch_details?.fetch_duration || '—')}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 font-bold leading-relaxed">
                            High-speed indexed cached ledger query response benchmark.
                          </p>
                        </div>

                        {/* Audit Card 3: Synchronization Timestamp */}
                        <div className="bg-white dark:bg-[#0c1424] p-5 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider">Last Synced</span>
                            <RefreshCw className="w-5 h-5 text-indigo-500" />
                          </div>
                          <div className="text-base font-black text-slate-950 dark:text-white font-sans tracking-tight">
                            {st.last_synced || lastFetchTime || '—'}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 font-bold leading-relaxed">
                            Live synchronization timestamp with official LeetCode engine.
                          </p>
                        </div>
                      </div>

                      {/* Account Connections & Audit Control */}
                      <div className="bg-white dark:bg-[#0c1424] p-5 rounded-3xl border border-slate-200/90 dark:border-white/10 shadow-sm space-y-4">
                        <h4 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                          <Database className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                          <span>Registered LeetCode Accounts Audit</span>
                        </h4>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {st.leetcode_url && (
                            <div className="p-3.5 rounded-2xl bg-amber-50/90 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-500/20 flex items-center justify-between gap-2">
                              <div>
                                <span className="text-[10px] font-black uppercase text-amber-950 dark:text-amber-300 block">Primary LeetCode Handle</span>
                                <span className="text-xs font-mono font-black text-amber-950 dark:text-amber-200">@{st.username || 'LeetCode'}</span>
                              </div>
                              <a
                                href={st.leetcode_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs transition-all shadow-xs flex items-center gap-1.5"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>Visit Profile</span>
                              </a>
                            </div>
                          )}

                          {(() => {
                            const list = [...(st.secondary_accounts || st.leetcode_accounts || initialStudent?.secondary_accounts || initialStudent?.leetcode_accounts || [])];
                            const directSecId = st.secondary_leetcode_id || initialStudent?.secondary_leetcode_id;
                            if (directSecId && !list.some(a => (a.username === directSecId || a.leetcode_username === directSecId))) {
                              list.unshift({ username: directSecId, profile_url: `https://leetcode.com/u/${directSecId}/` });
                            }
                            return list.map((acc: any, idx: number) => {
                              const secUser = acc.leetcode_username || acc.username;
                              if (!secUser) return null;
                              const secUrl = acc.profile_url || `https://leetcode.com/u/${secUser}/`;
                              return (
                                <div key={idx} className="p-3.5 rounded-2xl bg-sky-50/90 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-500/20 flex items-center justify-between gap-2">
                                  <div>
                                    <span className="text-[10px] font-black uppercase text-sky-950 dark:text-sky-300 block">Secondary LeetCode Handle</span>
                                    <span className="text-xs font-mono font-black text-sky-950 dark:text-sky-200">@{secUser}</span>
                                  </div>
                                  <a
                                    href={secUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-black text-xs transition-all shadow-xs flex items-center gap-1.5"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    <span>Visit Profile</span>
                                  </a>
                                </div>
                              );
                            });
                          })()}
                        </div>

                        <div className="pt-3 border-t border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
                          <button
                            onClick={handleRefreshStudent}
                            disabled={refreshing}
                            className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-brand-600 hover:bg-brand-500 disabled:opacity-50 text-white text-xs font-black shadow-md shadow-brand-600/30 transition-all cursor-pointer"
                          >
                            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                            <span>{refreshing ? 'Syncing...' : 'Trigger Live Profile Sync'}</span>
                          </button>

                          <button
                            onClick={handlePrintDossier}
                            className="px-5 py-2.5 rounded-2xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white font-black text-xs transition-all cursor-pointer flex items-center gap-2 shadow-md border border-transparent dark:border-white/10"
                          >
                            <FileText className="w-4 h-4" />
                            <span>Export / Print Intelligence Dossier</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>


          </div>

          {showEditOverlay && (
            <StudentEditOverlay
              isOpen={showEditOverlay}
              student={st || initialStudent}
              onClose={() => setShowEditOverlay(false)}
              onSaveSuccess={(updated) => {
                setIntelData((prev: any) => ({ ...prev, student: updated }));
                fetchProfile(true);
                if (onRefreshList) onRefreshList();
              }}
            />
          )}
        </div>,
        document.body
      )
    : null;
};

export default StudentIntelligenceProfileModal;
