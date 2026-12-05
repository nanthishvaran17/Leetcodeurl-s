import React, { useState, useEffect } from 'react';
import { Award, Star, ExternalLink, CheckCircle2, TrendingUp, AlertCircle, Shield, User, Clock, Layers, BookOpen, BarChart2, Activity } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { AnimatedWelcomeHeading } from '../components/AnimatedWelcomeHeading';
import { StudentData } from '../components/LeaderboardTable';
import api, { clearApiCache } from '../services/api';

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
    return () => window.removeEventListener('pull_to_refresh', handlePull);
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
      <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl bg-gradient-to-r from-navy-950 via-slate-900 to-brand-950 text-white p-4 sm:p-6 md:p-8 shadow-lg border border-brand-500/30">

        <div className="relative z-10 flex items-center justify-between flex-wrap gap-4 sm:gap-6">
          <div className="flex items-center space-x-3.5 sm:space-x-5 flex-1 min-w-0 max-w-full">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.name}
                className="w-14 h-14 sm:w-20 sm:h-20 rounded-2xl sm:rounded-3xl border-2 sm:border-4 border-brand-400 shadow-xl object-cover shrink-0"
              />
            ) : (
              <div className="w-14 h-14 sm:w-20 sm:h-20 rounded-2xl sm:rounded-3xl bg-gradient-to-tr from-brand-600 to-brand-700 font-black text-xl sm:text-2xl flex items-center justify-center shadow-xl border-2 border-white/20 shrink-0">
                {user?.name ? user.name[0] : 'S'}
              </div>
            )}

            <div className="space-y-1 flex-1 min-w-0 max-w-full">
              <div className="inline-flex items-center space-x-1.5 sm:space-x-2 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full bg-brand-500/20 text-brand-300 text-[10px] sm:text-xs font-black border border-brand-400/30">
                <Shield className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-400 shrink-0" />
                <span className="truncate">STUDENT DASHBOARD</span>
              </div>
              <AnimatedWelcomeHeading
                className="text-white uppercase max-w-full"
                nameClassName="text-brand-300 font-extrabold"
              />
              <p className="text-xs sm:text-sm md:text-base text-slate-300 font-medium pb-0.5 sm:pb-1">Track your LeetCode progress, contests, and learning activity.</p>
              <p className="text-[11px] sm:text-xs text-slate-300 font-mono font-bold truncate">
                {user?.registerNo ? `Reg No: ${user.registerNo}` : user?.email} • {user?.department || 'Department'} {user?.year ? `• ${user.year} Year` : ''}
              </p>
            </div>
          </div>

          {studentData?.leetcode_url && (
            <a
              href={studentData.leetcode_url}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto justify-center min-h-[44px] px-5 py-2.5 rounded-2xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-black shadow-lg shadow-brand-500/30 flex items-center space-x-2 transition-all touch-manipulation active:scale-95 cursor-pointer"
            >
              <span>LeetCode Profile</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
        </div>
      </div>

      {error && !studentData && (
        <div className="p-5 rounded-3xl bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs space-y-2">
          <div className="flex items-center space-x-2 font-bold text-sm">
            <AlertCircle className="w-5 h-5 text-amber-500 shrink-0" />
            <span>Profile Linking Note</span>
          </div>
          <p className="leading-relaxed">{error}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            If your Google account email is not matched with your student record, please contact your department admin.
          </p>
        </div>
      )}

      {studentData && (
        <div className="space-y-5 sm:space-y-8">

          {/* Key Metrics Row — Clean Neutral Executive Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">

            {/* Total Solved */}
            <div className="rounded-2xl p-4 sm:p-5 bg-white dark:bg-[#111622] border border-slate-200/90 dark:border-white/[0.08] shadow-xs flex flex-col justify-between min-h-[136px] sm:min-h-[156px]">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    Total Solved
                  </span>
                  <Award className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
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
            <div className="rounded-2xl p-4 sm:p-5 bg-white dark:bg-[#111622] border border-slate-200/90 dark:border-white/[0.08] shadow-xs flex flex-col justify-between min-h-[136px] sm:min-h-[156px]">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    Contest Rating
                  </span>
                  <Star className="w-4 h-4 text-amber-500/80 shrink-0" />
                </div>
                <h3 className="text-2xl sm:text-3xl font-display font-bold text-slate-900 dark:text-white tracking-tight tabular-nums">
                  {(() => {
                    const r = studentData.stats?.contest_rating ?? (studentData as any).contest_rating;
                    return (r && Number(r) > 0 && Math.round(Number(r)) !== 1500) ? Math.round(Number(r)) : 'Unrated';
                  })()}
                </h3>
              </div>
              <div className="pt-2.5 mt-3 border-t border-slate-100 dark:border-white/[0.06] text-[10.5px] sm:text-xs text-slate-500 dark:text-slate-400 font-medium truncate">
                Global: <span className="text-slate-700 dark:text-slate-200 font-semibold">{studentData.stats?.contest_global_ranking ? `#${studentData.stats.contest_global_ranking}` : 'N/A'}</span>
              </div>
            </div>

            {/* Weekly Progress */}
            <div className="rounded-2xl p-4 sm:p-5 bg-white dark:bg-[#111622] border border-slate-200/90 dark:border-white/[0.08] shadow-xs flex flex-col justify-between min-h-[136px] sm:min-h-[156px]">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    Weekly Progress
                  </span>
                  <TrendingUp className="w-4 h-4 text-emerald-500/80 shrink-0" />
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
                {hasActivityData ? 'Active Coding Trend' : 'Awaiting Sunday sync'}
              </div>
            </div>

            {/* Active Streak */}
            <div className="rounded-2xl p-4 sm:p-5 bg-white dark:bg-[#111622] border border-slate-200/90 dark:border-white/[0.08] shadow-xs flex flex-col justify-between min-h-[136px] sm:min-h-[156px]">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    Active Streak
                  </span>
                  <Activity className="w-4 h-4 text-indigo-500/80 shrink-0" />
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
          <div className="bg-white dark:bg-[#111622] p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200/90 dark:border-white/[0.08] space-y-3 sm:space-y-4 shadow-xs">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center space-x-2">
                <Layers className="w-4 h-4 sm:w-5 sm:h-5 text-slate-500 dark:text-slate-400" />
                <span>Difficulty Distribution</span>
              </h3>
              {!isDataConsistent && (
                <span className="text-[10px] sm:text-[11px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-1 rounded-full border border-amber-200">
                  Calculated sum: {calculatedTotal} (Total: {reportedTotal})
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2.5 sm:gap-4 text-center">
              <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-50 dark:bg-[#171E2E] border border-slate-200/80 dark:border-white/[0.08]">
                <p className="text-[10px] sm:text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider truncate">Easy</p>
                <p className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{easyCount}</p>
              </div>

              <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-50 dark:bg-[#171E2E] border border-slate-200/80 dark:border-white/[0.08]">
                <p className="text-[10px] sm:text-xs font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider truncate">Medium</p>
                <p className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{medCount}</p>
              </div>

              <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-slate-50 dark:bg-[#171E2E] border border-slate-200/80 dark:border-white/[0.08]">
                <p className="text-[10px] sm:text-xs font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider truncate">Hard</p>
                <p className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{hardCount}</p>
              </div>
            </div>
          </div>

          {/* Badges Shelf */}
          {studentData.badge_list && studentData.badge_list.length > 0 && (
            <div className="glass-card p-3.5 sm:p-6 rounded-2xl sm:rounded-3xl border space-y-4 shadow-xl">
              <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center space-x-2">
                <Award className="w-5 h-5 text-amber-500" />
                <span>Earned Achievements & Badges</span>
              </h3>

              <div className="flex flex-wrap gap-2">
                {studentData.badge_list.map((badge, idx) => (
                  <span
                    key={idx}
                    className="px-3.5 py-1.5 rounded-2xl bg-gradient-to-r from-brand-500/10 to-brand-500/20 border border-brand-500/30 text-brand-700 dark:text-brand-300 text-xs font-black shadow-sm"
                  >
                    {badge}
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
