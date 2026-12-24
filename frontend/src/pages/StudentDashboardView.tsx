import React, { useState, useEffect } from 'react';
import { Award, Star, ExternalLink, TrendingUp, AlertCircle, Shield, Layers, Activity, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatRomanYearLabel } from '../utils/filterUtils';
import { AnimatedWelcomeHeading } from '../components/AnimatedWelcomeHeading';
import { StudentData } from '../components/LeaderboardTable';
import { formatContestRating } from '../utils/ratingUtils';
import api, { clearApiCache } from '../services/api';
import { safeDeptLabel, safeDisplayText } from '../utils/safeRender';

export const StudentDashboardView: React.FC = () => {
  const { user } = useAuth();
  const [studentData, setStudentData] = useState<StudentData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchStudentProfile(false);

    const handlePull = () => {
      clearApiCache();
      fetchStudentProfile(true);
    };
    window.addEventListener('pull_to_refresh', handlePull);
    window.addEventListener('student_updated', handlePull);
    window.addEventListener('refresh_dashboard_summary', handlePull);
    return () => {
      window.removeEventListener('pull_to_refresh', handlePull);
      window.removeEventListener('student_updated', handlePull);
      window.removeEventListener('refresh_dashboard_summary', handlePull);
    };
  }, [user]);

  const fetchStudentProfile = async (forceRefresh: boolean = false) => {
    setLoading(true);
    setError(null);
    try {
      const tParam = forceRefresh ? `?_t=${Date.now()}` : '';
      if (user?.registerNo) {
        const res = await api.get(`/students${tParam}`);
        const found = res.data.find((s: StudentData) => s.reg_no === user.registerNo);
        if (found) {
          setStudentData(found);
        } else {
          setError(`No LeetCode records found for register number ${user.registerNo}.`);
        }
      } else if (user?.email) {
        const res = await api.get(`/students${tParam}`);
        const found = res.data.find((s: StudentData) => s.email && s.email.toLowerCase() === user.email.toLowerCase());
        if (found) {
          setStudentData(found);
        } else {
          setError("Your Google account is signed in, but not yet linked to a college student record.");
        }
      } else {
        setError("User profile details are unavailable.");
      }
    } catch (err) {
      console.error(err);
      setError("Failed to load student metrics.");
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 space-y-4">
        <div className="w-12 h-12 border-4 border-brand-500 border-t-transparent rounded-full animate-spin"></div>
        <p className="text-sm font-bold text-slate-500">Loading your LeetCode student dashboard...</p>
      </div>
    );
  }

  // Data Consistency check: Easy + Medium + Hard
  const easyCount = studentData?.stats?.easy_solved || 0;
  const medCount = studentData?.stats?.medium_solved || 0;
  const hardCount = studentData?.stats?.hard_solved || 0;
  const calculatedTotal = easyCount + medCount + hardCount;
  const reportedTotal = studentData?.stats?.total_solved || 0;
  const isDataConsistent = calculatedTotal === reportedTotal || reportedTotal === 0;

  // Activity check
  const hasActivityData = (studentData?.weekly_progress || 0) > 0 || (studentData?.streak_count || 0) > 0 || (studentData?.consistency_score || 0) > 0;

  return (
    <div className="space-y-5 sm:space-y-8 pt-0 pb-32 sm:pb-16 w-full max-w-full overflow-x-hidden animate-fade-in">

      {/* Student Welcome Banner */}
      <div className="rounded-xl bg-white dark:bg-navy-900 text-slate-900 dark:text-white p-5 sm:p-7 border border-slate-200 dark:border-white/[0.08]">

        <div className="flex items-center justify-between flex-wrap gap-4 sm:gap-6">
          <div className="flex items-center space-x-3.5 sm:space-x-5 flex-1 min-w-0 max-w-full">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.name}
                className="w-14 h-14 sm:w-20 sm:h-20 rounded-xl border-2 border-brand-500 object-cover shrink-0"
              />
            ) : (
              <div className="w-14 h-14 sm:w-20 sm:h-20 rounded-xl bg-brand-600 text-white font-bold text-xl sm:text-2xl flex items-center justify-center border border-brand-500 shrink-0">
                {user?.name ? user.name[0] : 'S'}
              </div>
            )}

            <div className="space-y-1 flex-1 min-w-0 max-w-full">
              <div className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-md bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300 text-xs font-bold border border-brand-200 dark:border-brand-500/30">
                <Shield className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
                <span className="truncate">STUDENT DASHBOARD</span>
              </div>
              <AnimatedWelcomeHeading
                className="text-slate-900 dark:text-white uppercase max-w-full"
                nameClassName="text-brand-600 dark:text-brand-400 font-extrabold"
              />
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 font-medium pb-0.5">Track your LeetCode progress, contests, and learning activity.</p>
              <p className="text-xs text-slate-600 dark:text-slate-300 font-mono font-semibold truncate">
                {user?.registerNo ? `Reg No: ${user.registerNo}` : user?.email} · {safeDeptLabel(user?.department, 'Department')} {user?.year ? `· ${formatRomanYearLabel(user.year, user.registerNo)}` : ''}
              </p>
            </div>
          </div>

          {studentData?.leetcode_url && (
            <a
              href={studentData.leetcode_url}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto justify-center h-10 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold flex items-center space-x-2 transition-colors cursor-pointer"
            >
              <span>LeetCode Profile</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
        </div>
      </div>

      {error && !studentData && (
        <div role="alert" className="p-5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center space-x-2 font-bold text-sm">
              <AlertCircle className="w-5 h-5 text-amber-500 shrink-0" />
              <span>Profile Linking Note</span>
            </div>
            <button
              type="button"
              onClick={() => fetchStudentProfile(true)}
              className="h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
          <p className="leading-relaxed">{safeDisplayText(error, 'Unable to load student profile.')}</p>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            If your Google account email is not matched with your student record, please contact your department admin.
          </p>
        </div>
      )}

      {studentData && (
        <div className="space-y-5 sm:space-y-8">

          {/* Key Metrics Row — Clean Neutral Executive Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">

            {/* Total Solved */}
            <div className="rounded-2xl p-4 sm:p-5 bg-white dark:bg-navy-900 border border-slate-200/90 dark:border-white/[0.08] shadow-xs flex flex-col justify-between min-h-[136px] sm:min-h-[156px]">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    Total Solved
                  </span>
                </div>
                <h3 className="text-2xl sm:text-3xl font-display font-bold text-slate-900 dark:text-white tracking-tight tabular-nums">
                  {reportedTotal}
                </h3>
              </div>
              <div className="pt-2.5 mt-3 border-t border-slate-100 dark:border-white/[0.06] text-[10.5px] sm:text-xs text-slate-500 dark:text-slate-400 font-medium truncate">
                College Rank: <span className="text-slate-700 dark:text-slate-200 font-semibold">#{studentData.college_rank || '—'}</span>
              </div>
            </div>

            {/* Contest Rating */}
            <div className="rounded-2xl p-4 sm:p-5 bg-white dark:bg-navy-900 border border-slate-200/90 dark:border-white/[0.08] shadow-xs flex flex-col justify-between min-h-[136px] sm:min-h-[156px]">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    Contest Rating
                  </span>
                </div>
                <h3 className="text-2xl sm:text-3xl font-display font-bold text-slate-900 dark:text-white tracking-tight tabular-nums">
                  {formatContestRating(studentData.stats?.contest_rating ?? (studentData as any).contest_rating, 'Unrated')}
                </h3>
              </div>
              <div className="pt-2.5 mt-3 border-t border-slate-100 dark:border-white/[0.06] text-[10.5px] sm:text-xs text-slate-500 dark:text-slate-400 font-medium truncate">
                Global: <span className="text-slate-700 dark:text-slate-200 font-semibold">{studentData.stats?.contest_global_ranking ? `#${studentData.stats.contest_global_ranking}` : 'N/A'}</span>
              </div>
            </div>

            {/* Weekly Progress */}
            <div className="rounded-2xl p-4 sm:p-5 bg-white dark:bg-navy-900 border border-slate-200/90 dark:border-white/[0.08] shadow-xs flex flex-col justify-between min-h-[136px] sm:min-h-[156px]">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    Weekly Progress
                  </span>
                </div>
                {hasActivityData ? (
                  <h3 className="text-2xl sm:text-3xl font-display font-bold text-emerald-600 dark:text-emerald-400 tracking-tight tabular-nums">
                    +{studentData.weekly_progress || 0}
                  </h3>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold mt-1">Pending sync</p>
                )}
              </div>
              <div className="pt-2.5 mt-3 border-t border-slate-100 dark:border-white/[0.06] text-[10.5px] sm:text-xs text-slate-500 dark:text-slate-400 font-medium truncate">
                {hasActivityData ? 'Coding Activity' : 'Awaiting Sunday sync'}
              </div>
            </div>

            {/* Active Streak */}
            <div className="rounded-2xl p-4 sm:p-5 bg-white dark:bg-navy-900 border border-slate-200/90 dark:border-white/[0.08] shadow-xs flex flex-col justify-between min-h-[136px] sm:min-h-[156px]">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    Active Streak
                  </span>
                </div>
                {hasActivityData ? (
                  <h3 className="text-2xl sm:text-3xl font-display font-bold text-slate-900 dark:text-white tracking-tight tabular-nums">
                    {studentData.streak_count || 0} <span className="text-xs sm:text-sm font-semibold text-slate-400 dark:text-slate-500">Days</span>
                  </h3>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold mt-1">0 Days</p>
                )}
              </div>
              <div className="pt-2.5 mt-3 border-t border-slate-100 dark:border-white/[0.06] text-[10.5px] sm:text-xs text-slate-500 dark:text-slate-400 font-medium truncate">
                {hasActivityData ? `Consistency: ${studentData.consistency_score || 0}%` : 'Solve daily to build'}
              </div>
            </div>

          </div>

          {/* Difficulty Breakdown */}
          <div className="bg-white dark:bg-navy-900 p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200/90 dark:border-white/[0.08] space-y-3 sm:space-y-4 shadow-xs">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center space-x-2">
                <Layers className="w-4 h-4 sm:w-5 sm:h-5 text-slate-500 dark:text-slate-400" />
                <span>Difficulty Distribution</span>
              </h3>
              {!isDataConsistent && (
                <span className="text-[10px] sm:text-[11px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-1 rounded-full border border-amber-200 dark:border-amber-800/60">
                  Calculated sum: {calculatedTotal} (Total: {reportedTotal})
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2.5 sm:gap-4 text-center">
              <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-50 dark:bg-navy-950 border border-slate-200/80 dark:border-white/[0.08]">
                <p className="text-[10px] sm:text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider truncate">Easy</p>
                <p className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{easyCount}</p>
              </div>

              <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-50 dark:bg-navy-950 border border-slate-200/80 dark:border-white/[0.08]">
                <p className="text-[10px] sm:text-xs font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider truncate">Medium</p>
                <p className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{medCount}</p>
              </div>

              <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-50 dark:bg-navy-950 border border-slate-200/80 dark:border-white/[0.08]">
                <p className="text-[10px] sm:text-xs font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider truncate">Hard</p>
                <p className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{hardCount}</p>
              </div>
            </div>
          </div>

          {/* Badges Shelf */}
          {studentData.badge_list && studentData.badge_list.length > 0 && (
            <div className="bg-white dark:bg-navy-900 p-4 sm:p-6 rounded-xl border border-slate-200 dark:border-white/[0.08] space-y-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center space-x-2">
                <Award className="w-5 h-5 text-amber-500" />
                <span>Earned Achievements &amp; Badges</span>
              </h3>

              <div className="flex flex-wrap gap-2">
                {studentData.badge_list.map((badge, idx) => (
                  <span
                    key={idx}
                    className="px-3 py-1 rounded-lg bg-brand-500/10 border border-brand-500/25 text-brand-700 dark:text-brand-300 text-xs font-bold"
                  >
                    {safeDisplayText(badge, 'Achievement')}
                  </span>
                ))}
              </div>
            </div>
          )}

        </div>
      )}

    </div>
  );
};
