import React, { memo, useState } from 'react';
import { useStudentEntity } from '../stores/studentLiveStore';
import { Clock, AlertCircle, Award, TrendingUp, RefreshCw, Trash2, Edit3, Eye, ChevronDown, ChevronUp, Check } from 'lucide-react';
import { formatStudentYearBadge, formatDepartmentCode, deriveDepartmentFromRegNo } from '../utils/filterUtils';
import { formatContestRating } from '../utils/ratingUtils';
import { triggerHaptic } from '../utils/haptics';

function getRankBadge(rank?: number) {
  if (!rank || rank <= 0) return <span className="inline-flex items-center justify-center h-5 px-2 rounded-full text-[9.5px] font-bold bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-navy-700 shrink-0">Unranked</span>;
  if (rank === 1) return <span className="inline-flex items-center justify-center h-5 px-2.5 rounded-full text-[10px] font-black bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-500 text-white shadow-sm shadow-amber-500/30 border border-amber-300/60 shrink-0">#1</span>;
  if (rank === 2) return <span className="inline-flex items-center justify-center h-5 px-2 rounded-full text-[10px] font-black bg-gradient-to-r from-slate-500 via-slate-400 to-slate-600 text-white shadow-sm shadow-slate-500/20 border border-slate-300/60 shrink-0">#2</span>;
  if (rank === 3) return <span className="inline-flex items-center justify-center h-5 px-2 rounded-full text-[10px] font-black bg-gradient-to-r from-amber-700 via-orange-600 to-orange-500 text-white shadow-sm shadow-amber-700/20 border border-amber-600/60 shrink-0">#3</span>;
  if (rank <= 10) return <span className="inline-flex items-center justify-center h-5 px-2 rounded-full text-[10px] font-extrabold bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 border border-brand-200/80 dark:border-brand-700/60 shrink-0">#{rank}</span>;
  return <span className="inline-flex items-center justify-center h-5 px-2 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-navy-700 shrink-0">#{rank}</span>;
}

function getMobileAvatarGradient(rank: number | undefined, deptCode: string, college?: string): string {
  if (rank === 1) return 'from-amber-500 via-amber-400 to-yellow-600 shadow-amber-500/25';
  if (rank === 2) return 'from-slate-500 via-slate-400 to-slate-600 shadow-slate-500/20';
  if (rank === 3) return 'from-orange-600 via-amber-600 to-amber-700 shadow-orange-500/25';
  if ((college || '').toUpperCase() === 'NCT') return 'from-teal-600 to-emerald-600 shadow-teal-500/20';
  const d = deptCode.toUpperCase();
  if (d.includes('AI') || d.includes('DS')) return 'from-violet-600 to-purple-600 shadow-violet-500/20';
  if (d.includes('CS')) return 'from-brand-600 to-indigo-600 shadow-brand-500/20';
  if (d.includes('EC') || d.includes('EE')) return 'from-sky-600 to-blue-600 shadow-sky-500/20';
  if (d.includes('IT')) return 'from-cyan-600 to-teal-600 shadow-cyan-500/20';
  if (d.includes('ME') || d.includes('CE')) return 'from-amber-600 to-orange-600 shadow-amber-500/20';
  return 'from-indigo-600 to-slate-700 shadow-indigo-500/20';
}

function getMobileCardBorderAccent(rank?: number): string {
  if (rank === 1) return 'border-amber-300/90 dark:border-amber-500/40 bg-gradient-to-b from-amber-50/40 via-white to-white dark:from-amber-950/15 dark:via-[#0c1424] dark:to-[#0c1424]';
  if (rank === 2) return 'border-slate-300 dark:border-slate-500/40';
  if (rank === 3) return 'border-orange-300/80 dark:border-orange-500/35';
  if (rank && rank <= 10) return 'border-brand-200/80 dark:border-brand-500/25';
  return 'border-slate-200/90 dark:border-white/10';
}

function getContestStatusPillMeta(status?: string) {
  const s = (status || 'NOT_ATTENDED').toUpperCase();
  if (s === 'PUBLIC_ATTENDED' || s === 'PUBLIC' || s === 'ATTENDED') {
    return { dot: 'bg-emerald-500', label: 'Public', pill: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' };
  }
  if (s === 'VIRTUAL_ATTENDED' || s === 'VIRTUAL') {
    return { dot: 'bg-violet-500', label: 'Virtual', pill: 'bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300' };
  }
  if (s === 'PENDING_USERNAME' || s === 'NO_HANDLE') {
    return { dot: 'bg-slate-400', label: 'Pending', pill: 'bg-slate-100 text-slate-600 dark:bg-navy-800 dark:text-slate-300' };
  }
  if (s === 'DATA_ERROR' || s === 'SOURCE_ERROR' || s === 'CONFLICT' || s === 'INVALID_USERNAME') {
    return { dot: 'bg-amber-500', label: 'Error', pill: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' };
  }
  return { dot: 'bg-slate-300 dark:bg-slate-600', label: 'Missed', pill: 'bg-slate-100 text-slate-600 dark:bg-navy-800 dark:text-slate-400' };
}

function parseUtcTime(ts?: string): number {
  if (!ts) return Date.now();
  let str = ts.trim();
  if (!str.endsWith('Z') && !str.includes('+')) {
    str += 'Z';
  }
  const time = new Date(str).getTime();
  return isNaN(time) ? Date.now() : time;
}

function getSyncState(syncStatus?: string, lastVerifiedAt?: string) {
  if (!syncStatus) return 'pending';
  const s = syncStatus.toLowerCase();
  if (s === 'fetching' || s === 'syncing') return 'fetching';
  if (s === 'url_invalid' || s === 'invalid link' || s === 'missing link') return 'url_invalid';
  if (s === 'username_mismatch' || s === 'identity_mismatch') return 'username_mismatch';
  if (s === 'profile_not_found' || s === 'invalid_profile' || s === 'invalid_username' || s === '404_not_found') return 'profile_not_found';
  if (s === 'pending_username') return 'pending_username';
  if (s === 'success' || s === 'ok' || s === 'verified' || s === 'stale') {
    if (lastVerifiedAt) {
      const age = Date.now() - parseUtcTime(lastVerifiedAt);
      if (age > 24 * 60 * 60 * 1000) return 'stale';
    }
    return 'verified';
  }
  if (s === 'pending' || s === 'not_started') return 'pending';
  if (s === 'mismatch' || s === 'data_mismatch') return 'mismatch';
  return 'failed';
}

function getDeptCode(st: any): string {
  if (!st) return '—';
  const val = st.department || st.dept_code || st.department_code || st.dept || st.department_id;
  const formatted = formatDepartmentCode(val);
  if (formatted && formatted !== 'ALL' && formatted !== '—') return formatted;
  if (st.reg_no) {
    const derived = deriveDepartmentFromRegNo(st.reg_no);
    if (derived) return derived;
  }
  return '—';
}

export function getContestRatingDisplay(st: any): string {
  if (!st) return '—';
  const rawRating = st.stats?.contest_rating
    ?? st.contest_rating
    ?? st.public_contest_result?.contest_rating
    ?? st.lc_contest_standing?.contest_rating;
  const attended = st.lc_contest_standing?.attended_count
    ?? st.stats?.official_contests
    ?? st.stats?.attended_contests_count;
  return formatContestRating(rawRating, '—', attended);
}

export interface StudentRankInfo {
  label: string;
  value: string;
  numericRank?: number;
}

export function getRankBadgeInfo(st: any): StudentRankInfo {
  if (!st) return { label: 'Contest Rank', value: '—' };

  // 1. Contest Global Ranking (official Sunday contest rank)
  const contestRank = st.stats?.contest_global_ranking
    ?? st.contest_global_ranking
    ?? st.stats?.contest_rank
    ?? st.contest_rank
    ?? st.public_contest_result?.contest_rank
    ?? st.lc_contest_standing?.contest_global_ranking;

  if (contestRank != null) {
    const num = Number(contestRank);
    if (!isNaN(num) && num > 0 && num !== 50000 && num !== 5000001) {
      return {
        label: 'Contest Rank',
        value: `#${num.toLocaleString()}`,
        numericRank: num
      };
    }
  }

  // 2. Global Profile Ranking (LeetCode Public Profile overall rank, e.g. #543,034)
  const globalProfileRank = st.stats?.public_profile_ranking
    ?? st.public_profile_ranking
    ?? st.stats?.profile_rank
    ?? st.profile_rank
    ?? st.global_rank
    ?? st.stats?.global_rank
    ?? st.global_ranking
    ?? st.lc_problem_stats?.profile_global_ranking
    ?? st.lc_profile?.ranking;

  if (globalProfileRank != null) {
    const num = Number(globalProfileRank);
    if (!isNaN(num) && num > 0 && num !== 50000 && num !== 5000001) {
      return {
        label: 'Global Rank',
        value: `#${num.toLocaleString()}`,
        numericRank: num
      };
    }
  }

  // 3. Fallback to College / Institutional Rank
  const collegeRank = st.college_rank ?? st.rank;
  if (collegeRank != null) {
    const num = Number(collegeRank);
    if (!isNaN(num) && num > 0) {
      return {
        label: 'College Rank',
        value: `#${num.toLocaleString()}`,
        numericRank: num
      };
    }
  }

  return { label: 'Contest Rank', value: '—' };
}

export function getContestRankDisplay(st: any): string {
  return getRankBadgeInfo(st).value;
}

export function getProfileRankDisplay(st: any): string {
  return getRankBadgeInfo(st).value;
}

export const LEADERBOARD_TABLE_GRID_STYLE: React.CSSProperties = {
  gridTemplateColumns: '44px 80px 130px minmax(180px, 1.8fr) minmax(115px, 1.1fr) minmax(145px, 1.3fr) minmax(78px, 0.8fr) minmax(110px, 1.1fr) minmax(80px, 0.8fr) minmax(132px, 1.15fr) minmax(110px, 1.1fr)',
  alignItems: 'center',
};

// million-ignore
export const FastStudentRow = memo(({
  studentId,
  initialStudent,
  index,
  style,
  isSelected,
  toggleStudent,
  onView,
  onEdit,
  onRefresh,
  onDelete,
  isRefreshing
}: any) => {
  const liveStudent = useStudentEntity(studentId);
  const student = liveStudent || initialStudent;

  const syncState = getSyncState(student?.stats?.sync_status, student?.stats?.last_verified_at);
  const isVerified = syncState === 'verified' || syncState === 'stale';
  const totalSolved = (student && isVerified) ? (student.stats?.total_solved ?? 0) : null;
  const isSolver = isVerified && (totalSolved ?? 0) > 0;

  const collegeRankNum = (student?.college_rank != null && Number(student.college_rank) > 0)
    ? Number(student.college_rank)
    : (student?.rank != null && Number(student.rank) > 0)
      ? Number(student.rank)
      : undefined;

  const effectiveCollegeRank = collegeRankNum ?? (isSolver ? index + 1 : undefined);
  const isSyncing = syncState === 'fetching' || Boolean(isRefreshing);

  const [flashSolved, setFlashSolved] = React.useState(false);
  const prevSolvedRef = React.useRef(totalSolved);

  React.useEffect(() => {
    if (totalSolved !== null && prevSolvedRef.current !== null && totalSolved !== prevSolvedRef.current) {
      setFlashSolved(true);
      const t = setTimeout(() => setFlashSolved(false), 1000);
      prevSolvedRef.current = totalSolved;
      return () => clearTimeout(t);
    }
    prevSolvedRef.current = totalSolved;
  }, [totalSolved]);

  const [isExpanded, setIsExpanded] = useState(false);

  const handleToggleExpand = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    triggerHaptic('selection');
    setIsExpanded(prev => !prev);
  };

  const handleAvatarSelect = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    triggerHaptic('selection');
    toggleStudent(student.id);
  };

  const handleMobileProfileView = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    triggerHaptic('light');
    onView(student, e);
  };

  const handleMobileRefresh = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    triggerHaptic('medium');
    onRefresh?.((student || initialStudent).id);
  };

  const handleMobileEdit = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    triggerHaptic('light');
    onEdit?.(student, e);
  };

  const handleMobileDelete = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    triggerHaptic('warning');
    onDelete?.(student, e);
  };

  if (!student) return null;

  const easySolved = student.easy_solved ?? student.stats?.easy_solved ?? 0;
  const mediumSolved = student.medium_solved ?? student.stats?.medium_solved ?? 0;
  const hardSolved = student.hard_solved ?? student.stats?.hard_solved ?? 0;
  const difficultySum = Math.max(0, easySolved + mediumSolved + hardSolved);
  const easyPct = difficultySum > 0 ? Math.round((easySolved / difficultySum) * 100) : 0;
  const mediumPct = difficultySum > 0 ? Math.round((mediumSolved / difficultySum) * 100) : 0;
  const hardPct = difficultySum > 0 ? Math.max(0, 100 - easyPct - mediumPct) : 0;

  const deptCode = getDeptCode(student);
  const rankInfo = getRankBadgeInfo(student);
  const ratingDisplay = getContestRatingDisplay(student);
  const contestMeta = getContestStatusPillMeta(student.contest_status);
  const avatarGradient = getMobileAvatarGradient(isSolver ? effectiveCollegeRank : undefined, deptCode, student.college);
  const tierCardClass = getMobileCardBorderAccent(isSolver ? effectiveCollegeRank : undefined);
  const initials = (student.name || 'User')
    .split(' ')
    .filter(Boolean)
    .map((n: string) => n[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <div
      style={style}
      className="w-full max-w-full min-w-0 md:min-w-[1100px]"
    >
      {/* MOBILE LAYOUT (CLEAN TIERED LEADERBOARD CARD) */}
      <div
        className={`!flex md:!hidden flex-col w-full max-w-full bg-white dark:bg-[#0c1424] rounded-2xl border transition-all duration-200 relative overflow-hidden shadow-xs hover:shadow-md touch-manipulation ${
          isSelected
            ? 'border-brand-500 ring-2 ring-brand-500/25 bg-brand-500/[0.03] dark:bg-brand-950/20'
            : tierCardClass
        }`}
      >
        {/* Subtle Rank Accent Top Strip for Top 3 */}
        {isSolver && effectiveCollegeRank && effectiveCollegeRank <= 3 && (
          <div
            className={`h-1 w-full ${
              effectiveCollegeRank === 1
                ? 'bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500'
                : effectiveCollegeRank === 2
                  ? 'bg-gradient-to-r from-slate-400 via-slate-300 to-slate-500'
                  : 'bg-gradient-to-r from-orange-500 via-amber-600 to-orange-400'
            }`}
          />
        )}

        {/* Compact Card Header - Tap to Expand/Collapse */}
        <div
          onClick={handleToggleExpand}
          className="flex items-center gap-3 p-3.5 cursor-pointer select-none active:bg-slate-50/90 dark:active:bg-white/[0.03] transition-colors"
        >
          {/* Avatar with Selection Toggle + Live Contest Status Dot */}
          <div
            onClick={handleAvatarSelect}
            className="relative shrink-0 cursor-pointer"
            title="Tap to select student"
          >
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center font-black text-xs shadow-sm transition-all ${
                isSelected
                  ? 'bg-brand-600 text-white ring-2 ring-brand-500 ring-offset-2 dark:ring-offset-[#0c1424]'
                  : `bg-gradient-to-br ${avatarGradient} text-white`
              }`}
            >
              {isSelected ? <Check size={17} strokeWidth={3} /> : initials}
            </div>
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-white dark:border-[#0c1424] ${contestMeta.dot}`}
              title={`Contest: ${contestMeta.label}`}
            />
          </div>

          {/* Center Identity */}
          <div className="flex flex-col min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-extrabold text-[13.5px] sm:text-sm text-slate-900 dark:text-white truncate uppercase tracking-tight">
                {(student.name || '').toUpperCase()}
              </span>
              {isSolver ? (
                getRankBadge(effectiveCollegeRank)
              ) : (
                <span className="inline-flex items-center justify-center h-5 px-2 rounded-full text-[9.5px] font-bold bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300 shrink-0">
                  Unranked
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 font-semibold mt-0.5 truncate">
              <span className="font-mono font-bold text-slate-800 dark:text-slate-200 shrink-0">{student.reg_no}</span>
              <span className="text-slate-300 dark:text-slate-600">·</span>
              <span className="truncate">{deptCode} {formatStudentYearBadge(student)}</span>
              <span className="text-slate-300 dark:text-slate-600">·</span>
              <span className={`font-bold shrink-0 ${
                (student.college || 'NEC').toUpperCase() === 'NCT'
                  ? 'text-teal-700 dark:text-teal-300'
                  : 'text-indigo-700 dark:text-indigo-300'
              }`}>
                {student.college || 'NEC'}
              </span>
            </div>

            <div className="flex items-center gap-2 mt-0.5 min-w-0">
              {student.username ? (
                <span className="text-[11px] font-semibold text-brand-600 dark:text-brand-400 truncate">
                  @{student.username}
                </span>
              ) : (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 italic font-medium">
                  Not Linked
                </span>
              )}
            </div>
          </div>

          {/* Right Hero Solved Stat + Expand Chevron */}
          <div className="flex items-center gap-2 shrink-0 pl-1">
            <div className={`text-right transition-transform ${flashSolved ? 'scale-110' : ''}`}>
              <div className={`text-lg font-black font-mono leading-none tabular-nums ${
                (totalSolved ?? 0) > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-400 dark:text-slate-500'
              }`}>
                {totalSolved ?? '—'}
              </div>
              <div className="text-[9.5px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mt-0.5">
                Solved
              </div>
            </div>

            <div className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
              isExpanded
                ? 'bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400'
                : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300'
            }`}>
              {isExpanded ? <ChevronUp size={16} className="stroke-[2.5]" /> : <ChevronDown size={16} className="stroke-[2.5]" />}
            </div>
          </div>
        </div>

        {/* EXPANDED ACCORDION DRAWER */}
        {isExpanded && (
          <div className="px-3.5 pb-3.5 pt-3 border-t border-slate-100 dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.015] space-y-2.5 animate-fade-in">
            {/* 1. Unique Radial Gauge Difficulty Breakdown (3 Circular Progress Rings) */}
            <div className="rounded-xl bg-white dark:bg-[#08101f] border border-slate-200/80 dark:border-white/10 p-3 shadow-2xs space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-slate-800 dark:text-slate-100">
                  Problem Breakdown
                </span>
                <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-navy-900 border border-slate-200/80 dark:border-navy-800 font-mono font-bold text-[10.5px] text-slate-700 dark:text-slate-200 tabular-nums">
                  {difficultySum} Total
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {[
                  {
                    key: 'easy',
                    label: 'Easy',
                    count: easySolved,
                    pct: easyPct,
                    strokeClass: 'text-emerald-500',
                    trackClass: 'text-emerald-500/15 dark:text-emerald-400/15',
                    labelClass: 'text-emerald-700 dark:text-emerald-400',
                    pillClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
                  },
                  {
                    key: 'medium',
                    label: 'Medium',
                    count: mediumSolved,
                    pct: mediumPct,
                    strokeClass: 'text-amber-500',
                    trackClass: 'text-amber-500/15 dark:text-amber-400/15',
                    labelClass: 'text-amber-700 dark:text-amber-400',
                    pillClass: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
                  },
                  {
                    key: 'hard',
                    label: 'Hard',
                    count: hardSolved,
                    pct: hardPct,
                    strokeClass: 'text-rose-500',
                    trackClass: 'text-rose-500/15 dark:text-rose-400/15',
                    labelClass: 'text-rose-700 dark:text-rose-400',
                    pillClass: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
                  },
                ].map((tier) => {
                  const radius = 19;
                  const circumference = 2 * Math.PI * radius;
                  const visualPct = tier.count > 0 ? Math.max(5, tier.pct) : 0;
                  const dashOffset = circumference * (1 - visualPct / 100);

                  return (
                    <div
                      key={tier.key}
                      className="rounded-xl bg-slate-50/80 dark:bg-white/[0.025] border border-slate-200/70 dark:border-white/[0.08] py-2.5 px-1.5 flex flex-col items-center justify-center text-center gap-1.5"
                    >
                      <div className="relative w-12 h-12 flex items-center justify-center">
                        <svg className="w-12 h-12 -rotate-90" viewBox="0 0 48 48" aria-hidden="true">
                          <circle
                            cx="24"
                            cy="24"
                            r={radius}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="4"
                            className={tier.trackClass}
                          />
                          {visualPct > 0 && (
                            <circle
                              cx="24"
                              cy="24"
                              r={radius}
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="4"
                              strokeLinecap="round"
                              strokeDasharray={circumference}
                              strokeDashoffset={dashOffset}
                              className={`${tier.strokeClass} transition-all duration-500 ease-out`}
                            />
                          )}
                        </svg>
                        <span className="absolute inset-0 flex items-center justify-center text-[13px] font-black font-mono text-slate-900 dark:text-white tabular-nums">
                          {tier.count}
                        </span>
                      </div>

                      <div className="flex items-center justify-center gap-1 flex-wrap">
                        <span className={`text-[10.5px] font-extrabold ${tier.labelClass}`}>
                          {tier.label}
                        </span>
                        <span className={`px-1.5 py-0.2 rounded-full text-[9.5px] font-bold tabular-nums ${tier.pillClass}`}>
                          {tier.pct}%
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 2. 2-Column Contest Rating & Standing Tiles (Centered) */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-white dark:bg-[#08101f] border border-slate-200/80 dark:border-white/10 p-2.5 flex flex-col items-center justify-center text-center min-w-0">
                <div className="text-[10px] font-bold text-slate-600 dark:text-slate-400 flex items-center justify-center gap-1">
                  <Award size={12} className="text-brand-600 dark:text-brand-400 shrink-0" />
                  <span>Rating</span>
                  <span className={`px-1.5 py-0.5 rounded-md text-[9px] font-bold shrink-0 ${contestMeta.pill}`}>
                    {contestMeta.label}
                  </span>
                </div>
                <div className="text-sm font-black font-mono text-slate-900 dark:text-white mt-1 tabular-nums">
                  {ratingDisplay}
                </div>
              </div>

              <div className="rounded-xl bg-white dark:bg-[#08101f] border border-slate-200/80 dark:border-white/10 p-2.5 flex flex-col items-center justify-center text-center min-w-0">
                <div className="text-[10px] font-bold text-slate-600 dark:text-slate-400 flex items-center justify-center gap-1 max-w-full">
                  <TrendingUp size={12} className="text-brand-600 dark:text-brand-400 shrink-0" />
                  <span className="truncate">{rankInfo.label}</span>
                </div>
                <div className="text-sm font-black font-mono text-brand-600 dark:text-brand-400 mt-1 truncate max-w-full tabular-nums">
                  {rankInfo.value}
                </div>
              </div>
            </div>

            {/* 3. Cohesive Action Dock */}
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleMobileProfileView}
                className="flex-1 h-11 px-3 rounded-xl bg-brand-600 hover:bg-brand-700 active:scale-[0.98] text-white font-bold text-xs shadow-sm shadow-brand-500/20 transition-all touch-manipulation cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Eye size={15} className="stroke-[2.2]" />
                <span>View Full Profile</span>
              </button>

              {onRefresh && (
                <button
                  type="button"
                  onClick={handleMobileRefresh}
                  disabled={isSyncing}
                  className="h-11 w-11 rounded-xl bg-white dark:bg-navy-900 border border-slate-200/90 dark:border-white/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 flex items-center justify-center shadow-2xs active:scale-95 touch-manipulation cursor-pointer shrink-0 transition-colors"
                  title="Refresh Stats"
                  aria-label="Refresh Stats"
                >
                  <RefreshCw size={15} className={isSyncing ? 'animate-spin text-brand-500' : ''} />
                </button>
              )}

              {onEdit && (
                <button
                  type="button"
                  onClick={handleMobileEdit}
                  className="h-11 w-11 rounded-xl bg-brand-50 dark:bg-brand-950/50 border border-brand-200/90 dark:border-brand-700/60 text-brand-600 dark:text-brand-400 hover:bg-brand-100 dark:hover:bg-brand-900/60 flex items-center justify-center shadow-2xs active:scale-95 touch-manipulation cursor-pointer shrink-0 transition-colors"
                  title="Edit Student Details"
                  aria-label="Edit Student Details"
                >
                  <Edit3 size={15} />
                </button>
              )}

              {onDelete && (
                <button
                  type="button"
                  onClick={handleMobileDelete}
                  className="h-11 w-11 rounded-xl bg-white dark:bg-navy-900 border border-slate-200/90 dark:border-white/10 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center shadow-2xs active:scale-95 touch-manipulation cursor-pointer shrink-0 transition-colors"
                  title="Deactivate Student"
                  aria-label="Deactivate Student"
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* DESKTOP LAYOUT (BALANCED GRID - ZERO AWKWARD GAPS) */}
      <div
        className="!hidden md:!grid w-full min-w-full md:min-w-[1100px] h-full items-center py-2.5 px-0 hover:bg-slate-50/80 dark:hover:bg-navy-900/50 transition-all duration-150 group font-medium text-xs md:border-b border-slate-200/80 dark:border-navy-800/60 cursor-pointer min-h-[68px]"
        style={LEADERBOARD_TABLE_GRID_STYLE}
      >
        {/* 1. Checkbox */}
        <div className="px-3 flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => toggleStudent(student.id)}
            className="rounded border-slate-300 text-brand-600 focus:ring-brand-500 w-4 h-4 cursor-pointer"
          />
        </div>

        {/* 2. Rank */}
        <div className="px-3 flex items-center justify-start font-bold" onClick={(e) => e.stopPropagation()}>
          {isSolver
            ? getRankBadge(effectiveCollegeRank)
            : syncState === 'pending'
              ? <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700"><Clock className="w-3 h-3" /><span>Pending</span></span>
              : syncState === 'failed'
                ? <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-xs font-bold bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800"><AlertCircle className="w-3 h-3" /><span>Failed</span></span>
                : <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700">Unranked</span>
          }
        </div>

        {/* 3. Register No */}
        <div className="px-3 flex items-center justify-start">
          <span className="font-mono text-xs font-extrabold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-navy-800 px-2 py-0.5 rounded-md border border-slate-300 dark:border-navy-700">
            {student.reg_no}
          </span>
        </div>

        {/* 4. Student (Avatar + Name) */}
        <div className="px-3 flex items-center justify-start text-left min-w-0">
          <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); onView(student, e); }} className="flex items-center space-x-3 w-full text-left min-w-0 group/btn">
            <div className="shrink-0 w-8 h-8 rounded-xl bg-gradient-to-br from-brand-500 to-indigo-600 text-white font-black text-xs flex items-center justify-center shadow-sm">
              {student.name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-black text-sm text-slate-900 dark:text-white break-words leading-snug uppercase group-hover/btn:text-brand-600 dark:group-hover/btn:text-brand-400 transition-colors">
                {(student.name || '').toUpperCase()}
              </p>
            </div>
          </button>
        </div>

        {/* 5. Dept / Year */}
        <div className="px-3 text-[11px] font-bold flex items-center justify-start gap-1 self-center my-auto overflow-hidden min-w-0">
          <span className={`text-[10px] font-black uppercase px-1.5 py-0.5 rounded shrink-0 font-mono border ${
            ((student.college || 'NEC').toUpperCase() === 'NCT')
              ? 'text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border-teal-200/60 dark:border-teal-800/40'
              : 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200/60 dark:border-indigo-800/40'
          }`}>
            {student.college || 'NEC'}
          </span>
          <span className="text-slate-900 dark:text-white truncate font-extrabold">{getDeptCode(student)}</span>
          <span className="text-slate-600 dark:text-slate-300 shrink-0 font-extrabold px-0.5">/</span>
          <span className="text-slate-800 dark:text-slate-200 shrink-0 font-extrabold">{formatStudentYearBadge(student)}</span>
        </div>

        {/* 6. LeetCode Handle */}
        <div className="px-3 flex flex-col justify-center self-center my-auto overflow-hidden min-w-0">
          {student.username ? (
            <a href={`https://leetcode.com/u/${student.username}`} target="_blank" rel="noopener noreferrer" className="font-mono text-xs font-bold text-brand-600 dark:text-brand-400 hover:underline inline-flex items-center leading-normal break-all" onClick={(e) => e.stopPropagation()}>
              @{student.username}
            </a>
          ) : <span className="text-slate-600 dark:text-slate-400 text-[11px] font-medium inline-flex items-center leading-normal whitespace-nowrap">Not Linked</span>}
          {(() => {
            const secUser = student.secondary_leetcode_id || student.secondary_accounts?.[0]?.username || student.leetcode_accounts?.[0]?.username;
            if (!secUser) return null;
            return (
              <a
                href={`https://leetcode.com/u/${secUser}/`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 bg-indigo-50 dark:bg-indigo-950/60 px-1.5 py-0.5 rounded border border-indigo-200 dark:border-indigo-800 shrink-0 mt-0.5 w-fit truncate"
                onClick={(e) => e.stopPropagation()}
                title="Secondary LeetCode Account"
              >
                <span>Sec: @{secUser}</span>
              </a>
            );
          })()}
        </div>

        {/* 7. Solved */}
        <div className="px-3 flex items-center justify-center text-center">
          <div className={`px-2.5 py-0.5 rounded-lg inline-flex items-center justify-center transition-colors ${flashSolved ? 'bg-emerald-200 dark:bg-emerald-800/50 duration-75' : 'bg-transparent duration-1000'}`}>
            {totalSolved !== null ? (
              <span className="text-base font-black text-emerald-600 dark:text-emerald-400">{totalSolved}</span>
            ) : <span className="text-slate-400 font-bold">—</span>}
          </div>
        </div>

        {/* 8. Contest */}
        <div className="px-3 flex items-center justify-center text-center">
          {(() => {
            const status = student.contest_status || 'NOT_ATTENDED';
            if (status === 'PUBLIC_ATTENDED' || status === 'PUBLIC' || status === 'ATTENDED') {
              return <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 font-extrabold text-[10px] tracking-wider uppercase">Public</span>;
            }
            if (status === 'VIRTUAL_ATTENDED' || status === 'VIRTUAL') {
              return <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 font-extrabold text-[10px] tracking-wider uppercase">Virtual</span>;
            }
            if (status === 'PENDING_USERNAME' || status === 'NO_HANDLE') {
              return <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 font-extrabold text-[10px] tracking-wider uppercase">Pending</span>;
            }
            if (status === 'DATA_ERROR' || status === 'SOURCE_ERROR' || status === 'CONFLICT' || status === 'INVALID_USERNAME') {
              return <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-extrabold text-[10px] tracking-wider uppercase">Data Error</span>;
            }
            return <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 font-extrabold text-[10px] tracking-wider uppercase">Not Attended</span>;
          })()}
        </div>

        {/* 9. Rating */}
        <div className="px-3 flex items-center justify-center text-center text-amber-600 dark:text-amber-400 font-extrabold">
          {getContestRatingDisplay(student)}
        </div>

        {/* 10. Contest Rank */}
        <div className="px-3 flex items-center justify-center text-center text-indigo-700 dark:text-indigo-300 font-extrabold">
          {getContestRankDisplay(student)}
        </div>

        {/* 11. Actions */}
        <div className="px-3 flex items-center justify-center text-center" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-center gap-1 transition-opacity">
            <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); onView(student, e); }} className="p-1.5 rounded-xl text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-950/50" title="View"><Eye className="w-4 h-4" /></button>
            <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); onEdit(student, e); }} className="p-1.5 rounded-xl text-brand-600 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-950/50" title="Edit"><Edit3 className="w-4 h-4" /></button>
            <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); onRefresh?.((student || initialStudent).id); }} disabled={isSyncing} className={`p-1.5 rounded-xl ${isSyncing ? 'text-brand-500' : 'text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50'}`} title="Refresh Stats"><RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} /></button>
            <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); onDelete(student, e); }} className="p-1.5 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50" title="Delete"><Trash2 className="w-4 h-4" /></button>
          </div>
        </div>
      </div>
    </div>
  );
});
