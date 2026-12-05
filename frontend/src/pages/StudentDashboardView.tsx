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

          {/* Key Metrics Row — 2x2 Bento Glass Grid on Mobile matching DashboardPage */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">

            {/* Total Solved — Sapphire Bento */}
            <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 bg-gradient-to-b from-blue-100/70 via-white to-blue-50/40 dark:from-blue-950/40 dark:via-[#0c1424] dark:to-[#0c1424] backdrop-blur-xl border border-blue-300/80 dark:border-blue-700/80 shadow-[0_2px_14px_-2px_rgba(59,130,246,0.14)] flex flex-col justify-between min-h-[140px] sm:min-h-[164px]">
              <div>
                <div className="flex items-center justify-between mb-2 sm:mb-2.5">
                  <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-blue-500/25 shrink-0">
                    <Award className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                  <span className="inline-flex items-center px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-300/80 dark:border-blue-800/80">
                    Solved
                  </span>
                </div>
                <div className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-blue-700 dark:text-blue-300 truncate">
                  Total Solved
                </div>
                <h3 className="text-xl sm:text-3xl font-display font-black text-blue-600 dark:text-blue-400 tracking-tight mt-0.5 sm:mt-1">
                  {reportedTotal}
                </h3>
              </div>
              <div className="pt-2 mt-2 border-t border-blue-200/70 dark:border-blue-900/50 text-[9.5px] sm:text-xs text-blue-800/80 dark:text-blue-200/80 font-bold truncate">
                College Rank: #{studentData.college_rank || '—'}
              </div>
            </div>

            {/* Contest Rating — Amber Bento */}
            <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 bg-gradient-to-b from-amber-100/70 via-white to-amber-50/40 dark:from-amber-950/40 dark:via-[#0c1424] dark:to-[#0c1424] backdrop-blur-xl border border-amber-300/80 dark:border-amber-700/80 shadow-[0_2px_14px_-2px_rgba(245,158,11,0.14)] flex flex-col justify-between min-h-[140px] sm:min-h-[164px]">
              <div>
                <div className="flex items-center justify-between mb-2 sm:mb-2.5">
                  <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-amber-500 to-orange-500 text-white flex items-center justify-center shadow-sm shadow-amber-500/25 shrink-0">
                    <Star className="w-4 h-4 sm:w-5 sm:h-5 fill-white" />
                  </div>
                  <span className="inline-flex items-center px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300/80 dark:border-amber-800/80">
                    Rating
                  </span>
                </div>
                <div className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-amber-800 dark:text-amber-300 truncate">
                  Contest Rating
                </div>
                <h3 className="text-xl sm:text-3xl font-display font-black text-amber-600 dark:text-amber-400 tracking-tight mt-0.5 sm:mt-1">
                  {(() => {
                    const r = studentData.stats?.contest_rating ?? (studentData as any).contest_rating;
                    return (r && Number(r) > 0 && Math.round(Number(r)) !== 1500) ? Math.round(Number(r)) : 'Unrated';
                  })()}
                </h3>
              </div>
              <div className="pt-2 mt-2 border-t border-amber-200/70 dark:border-amber-900/50 text-[9.5px] sm:text-xs text-amber-800/80 dark:text-amber-200/80 font-bold truncate">
                Global: {studentData.stats?.contest_global_ranking ? `#${studentData.stats.contest_global_ranking}` : 'N/A'}
              </div>
            </div>

            {/* Weekly Progress — Emerald Bento */}
            <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 bg-gradient-to-b from-emerald-100/70 via-white to-emerald-50/40 dark:from-emerald-950/40 dark:via-[#0c1424] dark:to-[#0c1424] backdrop-blur-xl border border-emerald-300/80 dark:border-emerald-700/80 shadow-[0_2px_14px_-2px_rgba(16,185,129,0.14)] flex flex-col justify-between min-h-[140px] sm:min-h-[164px]">
              <div>
                <div className="flex items-center justify-between mb-2 sm:mb-2.5">
                  <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center shadow-sm shadow-emerald-500/25 shrink-0">
                    <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                  <span className="inline-flex items-center px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-800/80">
                    Weekly
                  </span>
                </div>
                <div className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 truncate">
                  Weekly Progress
                </div>
                {hasActivityData ? (
                  <h3 className="text-xl sm:text-3xl font-display font-black text-emerald-600 dark:text-emerald-400 tracking-tight mt-0.5 sm:mt-1">
                    +{studentData.weekly_progress || 0}
                  </h3>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-bold mt-1">Pending sync</p>
                )}
              </div>
              <div className="pt-2 mt-2 border-t border-emerald-200/70 dark:border-emerald-900/50 text-[9.5px] sm:text-xs text-emerald-800/80 dark:text-emerald-200/80 font-bold truncate">
                {hasActivityData ? 'Active Coding Trend' : 'Awaiting Sunday sync'}
              </div>
            </div>

            {/* Active Streak — Violet/Rose Bento */}
            <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 bg-gradient-to-b from-purple-100/70 via-white to-purple-50/40 dark:from-purple-950/40 dark:via-[#0c1424] dark:to-[#0c1424] backdrop-blur-xl border border-purple-300/80 dark:border-purple-700/80 shadow-[0_2px_14px_-2px_rgba(168,85,247,0.14)] flex flex-col justify-between min-h-[140px] sm:min-h-[164px]">
              <div>
                <div className="flex items-center justify-between mb-2 sm:mb-2.5">
                  <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-purple-500/25 shrink-0">
                    <Activity className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                  <span className="inline-flex items-center px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 border border-purple-300/80 dark:border-purple-800/80">
                    Streak
                  </span>
                </div>
                <div className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-purple-700 dark:text-purple-300 truncate">
                  Active Streak
                </div>
                {hasActivityData ? (
                  <h3 className="text-xl sm:text-3xl font-display font-black text-purple-600 dark:text-purple-300 tracking-tight mt-0.5 sm:mt-1">
                    {studentData.streak_count || 0} Days
                  </h3>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-bold mt-1">0 Days</p>
                )}
              </div>
              <div className="pt-2 mt-2 border-t border-purple-200/70 dark:border-purple-900/50 text-[9.5px] sm:text-xs text-purple-800/80 dark:text-purple-200/80 font-bold truncate">
                {hasActivityData ? `Consistency: ${studentData.consistency_score || 0}%` : 'Solve daily to build'}
              </div>
            </div>

          </div>

          {/* Difficulty Breakdown */}
          <div className="glass-card p-3.5 sm:p-6 rounded-2xl sm:rounded-3xl border space-y-3 sm:space-y-4 shadow-xl">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center space-x-2">
                <Layers className="w-4 h-4 sm:w-5 sm:h-5 text-brand-500" />
                <span>Difficulty Distribution</span>
              </h3>
              {!isDataConsistent && (
                <span className="text-[10px] sm:text-[11px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-1 rounded-full border border-amber-200">
                  Calculated sum: {calculatedTotal} (Total: {reportedTotal})
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2 sm:gap-4 text-center">
              <div className="p-2.5 sm:p-4 rounded-xl sm:rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                <p className="text-[10px] sm:text-xs font-bold text-emerald-700 dark:text-emerald-300 uppercase tracking-wider truncate">Easy</p>
                <p className="text-lg sm:text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">{easyCount}</p>
              </div>

              <div className="p-2.5 sm:p-4 rounded-xl sm:rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800">
                <p className="text-[10px] sm:text-xs font-bold text-amber-700 dark:text-amber-300 uppercase tracking-wider truncate">Medium</p>
                <p className="text-lg sm:text-2xl font-black text-amber-600 dark:text-amber-400 mt-1">{medCount}</p>
              </div>

              <div className="p-2.5 sm:p-4 rounded-xl sm:rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800">
                <p className="text-[10px] sm:text-xs font-bold text-rose-700 dark:text-rose-300 uppercase tracking-wider truncate">Hard</p>
                <p className="text-lg sm:text-2xl font-black text-rose-600 dark:text-rose-400 mt-1">{hardCount}</p>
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
