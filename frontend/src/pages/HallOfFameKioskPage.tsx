import React, { useState, useEffect, useCallback } from "react";
import {
  Trophy, Award, Activity,
  RefreshCw, Pause, Play, Maximize2,
  Clock, BarChart3, Flame, Zap, Brain, AlertCircle
} from "lucide-react";
import { useDepartments } from "../contexts/DepartmentContext";
import { formatTimeInUserTimeZone, TIMEZONE_CHANGED_EVENT } from "../utils/timezone";
import { formatContestRating } from "../utils/ratingUtils";
import { formatRomanYear } from "../utils/filterUtils";

interface LeaderItem {
  id: number;
  reg_no: string;
  name: string;
  dept: string;
  year: string;
  total_solved: number;
  hard_solved?: number;
  contest_rating: number;
  max_streak?: number;
  unlocked_badges_count?: number;
}

export const HallOfFameKioskPage: React.FC = () => {
  const [currentSlide, setCurrentSlide] = useState<number>(0);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<string>("");
  const [leaders, setLeaders] = useState<LeaderItem[]>([]);
  const [allRoster, setAllRoster] = useState<LeaderItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const { departments } = useDepartments();

  const SLIDE_COUNT = 4;
  const SLIDE_DURATION_SEC = 10;

  // Real-time clock update
  useEffect(() => {
    const updateTime = () => {
      setCurrentTime(formatTimeInUserTimeZone(new Date(), { hour12: true }, "en-IN", true));
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    window.addEventListener(TIMEZONE_CHANGED_EVENT, updateTime);
    return () => {
      clearInterval(interval);
      window.removeEventListener(TIMEZONE_CHANGED_EVENT, updateTime);
    };
  }, []);

  // Fetch live Hall of Fame data with accurate object mapping
  const fetchData = useCallback(async () => {
    setFetchError(null);
    try {
      const resp = await fetch("/api/students/leaderboard-fast?limit=1000");
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const rawData = await resp.json();
      const mapped: LeaderItem[] = (Array.isArray(rawData) ? rawData : []).map((s: any) => ({
        id: s.id,
        reg_no: s.reg_no || "",
        name: s.name || "Student Coder",
        dept: s.department?.code || s.department?.name || s.dept || "ENG",
        year: formatRomanYear(s.year_level, s.reg_no),
        total_solved: s.stats?.total_solved ?? s.total_solved ?? 0,
        hard_solved: s.stats?.hard_solved ?? s.hard_solved ?? 0,
        contest_rating: s.stats?.contest_rating ? Math.round(Number(s.stats.contest_rating)) : 0,
        max_streak: s.streak_count ?? s.max_streak ?? 0,
        unlocked_badges_count: s.unlocked_badges_count ?? 0,
      }));
      setAllRoster(mapped);
      setLeaders(mapped.slice(0, 15));
    } catch (err: any) {
      setFetchError(err?.message ? `Unable to load leaderboard data (${err.message}).` : "Unable to load leaderboard data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const pollInterval = setInterval(fetchData, 30000);
    const handlePull = () => fetchData();
    window.addEventListener('pull_to_refresh', handlePull);
    return () => {
      clearInterval(pollInterval);
      window.removeEventListener('pull_to_refresh', handlePull);
    };
  }, [fetchData]);

  // Auto slide rotation
  useEffect(() => {
    if (isPaused) return;
    const slideTimer = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % SLIDE_COUNT);
    }, SLIDE_DURATION_SEC * 1000);
    return () => clearInterval(slideTimer);
  }, [isPaused]);

  // Keyboard navigation between slides
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") setCurrentSlide((prev) => (prev + 1) % SLIDE_COUNT);
      else if (e.key === "ArrowLeft") setCurrentSlide((prev) => (prev - 1 + SLIDE_COUNT) % SLIDE_COUNT);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  const toggleFullScreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.();
    } else if (document.exitFullscreen) {
      document.exitFullscreen();
    }
  };

  const SLIDE_LABELS = [
    "Top 10 College-Wide Solvers",
    "Sunday Weekly Contest Podium",
    "Department Problem Solving Index",
    "Streak Knights & Badges"
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-between overflow-x-hidden font-sans">

      {/* Top Header Banner */}
      <header className="px-4 sm:px-8 py-4 flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 bg-slate-900">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
            <Trophy className="w-5 h-5 text-amber-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold tracking-wider uppercase px-2.5 py-0.5 rounded-md bg-brand-600/20 text-brand-300 border border-brand-500/30">
                Auditorium Display
              </span>
              {isPaused && (
                <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  Paused
                </span>
              )}
            </div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white mt-0.5">
              Nandha LeetCode Tracker · Hall of Fame
            </h1>
          </div>
        </div>

        {/* Slide Indicators & Global Controls */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800" role="tablist" aria-label="Hall of Fame Slides">
            {SLIDE_LABELS.map((label, idx) => (
              <button
                key={idx}
                type="button"
                role="tab"
                aria-selected={currentSlide === idx}
                aria-label={`Slide ${idx + 1}: ${label}`}
                title={label}
                onClick={() => setCurrentSlide(idx)}
                className={`h-2.5 rounded-full transition-all duration-300 cursor-pointer ${
                  currentSlide === idx
                    ? "w-8 bg-brand-500"
                    : "w-2.5 bg-slate-600 hover:bg-slate-400"
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2 text-slate-200 font-mono text-xs sm:text-sm bg-slate-950 px-3 py-2 rounded-lg border border-slate-800">
            <Clock className="w-4 h-4 text-brand-400" />
            <span>{currentTime || "—"}</span>
          </div>

          <button
            type="button"
            onClick={() => setIsPaused(p => !p)}
            className="h-9 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors border border-slate-700 flex items-center gap-1.5 cursor-pointer"
            aria-label={isPaused ? "Resume slideshow" : "Pause slideshow"}
            title={isPaused ? "Resume slideshow" : "Pause slideshow"}
          >
            {isPaused ? <Play className="w-4 h-4 text-emerald-400" /> : <Pause className="w-4 h-4" />}
            <span className="hidden sm:inline">{isPaused ? "Resume" : "Pause"}</span>
          </button>

          <button
            type="button"
            onClick={toggleFullScreen}
            className="h-9 w-9 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors border border-slate-700 flex items-center justify-center cursor-pointer"
            aria-label="Toggle Fullscreen"
            title="Toggle Fullscreen"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Dynamic Stage */}
      <main className="flex-1 px-4 sm:px-8 py-6 flex flex-col justify-center">
        {loading && leaders.length === 0 ? (
          <div className="max-w-md mx-auto text-center p-8 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
            <div className="w-8 h-8 border-2 border-brand-500/30 border-t-brand-500 rounded-full animate-spin mx-auto" />
            <p className="text-sm font-medium text-slate-300">Loading Hall of Fame standings...</p>
          </div>
        ) : fetchError && leaders.length === 0 ? (
          <div role="alert" className="max-w-md mx-auto text-center p-8 rounded-xl bg-slate-900 border border-rose-500/30 space-y-4">
            <AlertCircle className="w-8 h-8 text-rose-400 mx-auto" />
            <p className="text-sm font-semibold text-rose-300">{fetchError}</p>
            <button
              type="button"
              onClick={fetchData}
              className="h-10 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry</span>
            </button>
          </div>
        ) : (
          <>
            {/* SLIDE 0: INSTITUTIONAL TOP 10 OVERALL CHAMPIONS */}
            {currentSlide === 0 && (
              <div className="w-full max-w-7xl mx-auto">
                <div className="text-center mb-6">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30 text-xs font-semibold uppercase tracking-wider mb-2">
                    <Award className="w-4 h-4 text-amber-400" /> Honor Roll
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-bold text-white">Top 10 College-Wide Solvers</h2>
                  <p className="text-slate-400 text-sm mt-1">Recognizing steady practice and problem solving</p>
                </div>

                {leaders.length === 0 ? (
                  <p className="text-center text-sm text-slate-400 py-8">No ranked student records available yet.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                    {leaders.slice(0, 10).map((st, idx) => (
                      <div
                        key={st.id || idx}
                        className={`rounded-xl p-4 border transition-colors min-w-0 ${
                          idx === 0
                            ? "bg-slate-900 border-amber-400"
                            : idx === 1
                            ? "bg-slate-900 border-slate-400"
                            : idx === 2
                            ? "bg-slate-900 border-amber-700"
                            : "bg-slate-900 border-slate-800"
                        }`}
                      >
                        <div className="flex items-center justify-between mb-3">
                          <span className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm ${
                            idx === 0 ? "bg-amber-400 text-slate-950" :
                            idx === 1 ? "bg-slate-300 text-slate-950" :
                            idx === 2 ? "bg-amber-700 text-amber-100" :
                            "bg-slate-800 text-slate-300 border border-slate-700"
                          }`}>
                            #{idx + 1}
                          </span>
                          <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-slate-800 text-brand-300 border border-slate-700">
                            {st.dept || "ENG"}
                          </span>
                        </div>

                        <h3 className="font-bold text-white text-base truncate" title={st.name}>
                          {st.name || "—"}
                        </h3>
                        <p className="text-xs text-slate-400 font-mono mb-3 truncate">{st.reg_no || "—"}</p>

                        <div className="pt-3 border-t border-slate-800 flex items-center justify-between">
                          <div>
                            <div className="text-xs text-slate-400 uppercase font-semibold">Solved</div>
                            <div className="text-lg font-bold text-emerald-400 font-mono">
                              {st.total_solved ?? 0}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-slate-400 uppercase font-semibold">Rating</div>
                            <div className="text-sm font-bold text-amber-300 font-mono">
                              {formatContestRating(st.contest_rating, "Unrated")}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* SLIDE 1: SUNDAY CONTEST CHAMPIONS */}
            {currentSlide === 1 && (
              <div className="max-w-5xl mx-auto w-full">
                <div className="text-center mb-6">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-brand-600/20 text-brand-300 border border-brand-500/30 text-xs font-semibold uppercase tracking-wider mb-2">
                    <Activity className="w-4 h-4 text-brand-400" /> LeetCode Weekly Contest
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-bold text-white">Weekly Contest Podium</h2>
                  <p className="text-slate-400 text-sm mt-1">Official Sunday 08:00–09:30 AM IST contest standings</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-end">
                  {/* Silver (Rank 2) */}
                  <div className="bg-slate-900 rounded-xl p-6 border border-slate-600 text-center min-w-0">
                    <div className="w-14 h-14 rounded-full bg-slate-300 text-slate-950 font-bold text-xl flex items-center justify-center mx-auto mb-4">
                      2
                    </div>
                    <h3 className="text-lg font-bold text-white truncate" title={leaders[1]?.name}>{leaders[1]?.name || "—"}</h3>
                    <p className="text-xs text-slate-400 font-mono mt-0.5 truncate">{leaders[1]?.dept || "—"} - {leaders[1]?.reg_no || ""}</p>
                    <div className="mt-4 py-3 bg-slate-950 rounded-lg border border-slate-800 flex justify-around">
                      <div>
                        <span className="text-xs text-slate-400 uppercase">Solved</span>
                        <p className="text-xl font-bold text-emerald-400 font-mono">{leaders[1]?.total_solved ?? 0}</p>
                      </div>
                      <div>
                        <span className="text-xs text-slate-400 uppercase">Rating</span>
                        <p className="text-xl font-bold text-brand-400 font-mono">{formatContestRating(leaders[1]?.contest_rating, "Unrated")}</p>
                      </div>
                    </div>
                  </div>

                  {/* Gold (Rank 1) */}
                  <div className="bg-slate-900 rounded-xl p-7 border-2 border-amber-400 text-center min-w-0">
                    <div className="w-16 h-16 rounded-full bg-amber-400 text-slate-950 font-bold text-2xl flex items-center justify-center mx-auto mb-4">
                      1
                    </div>
                    <span className="text-xs font-bold uppercase px-3 py-1 rounded-md bg-amber-400/20 text-amber-300 border border-amber-400/30">
                      College Topper
                    </span>
                    <h3 className="text-xl font-bold text-white mt-2 truncate" title={leaders[0]?.name}>{leaders[0]?.name || "—"}</h3>
                    <p className="text-xs text-slate-300 font-mono mt-0.5 truncate">{leaders[0]?.dept || "—"} - {leaders[0]?.reg_no || ""}</p>
                    <div className="mt-5 py-4 bg-slate-950 rounded-lg border border-amber-500/30 flex justify-around">
                      <div>
                        <span className="text-xs text-slate-400 uppercase">Total Solved</span>
                        <p className="text-2xl font-bold text-emerald-400 font-mono">{leaders[0]?.total_solved ?? 0}</p>
                      </div>
                      <div>
                        <span className="text-xs text-slate-400 uppercase">Rating</span>
                        <p className="text-2xl font-bold text-amber-400 font-mono">{formatContestRating(leaders[0]?.contest_rating, "Unrated")}</p>
                      </div>
                    </div>
                  </div>

                  {/* Bronze (Rank 3) */}
                  <div className="bg-slate-900 rounded-xl p-6 border border-amber-700 text-center min-w-0">
                    <div className="w-14 h-14 rounded-full bg-amber-700 text-amber-100 font-bold text-xl flex items-center justify-center mx-auto mb-4">
                      3
                    </div>
                    <h3 className="text-lg font-bold text-white truncate" title={leaders[2]?.name}>{leaders[2]?.name || "—"}</h3>
                    <p className="text-xs text-slate-400 font-mono mt-0.5 truncate">{leaders[2]?.dept || "—"} - {leaders[2]?.reg_no || ""}</p>
                    <div className="mt-4 py-3 bg-slate-950 rounded-lg border border-slate-800 flex justify-around">
                      <div>
                        <span className="text-xs text-slate-400 uppercase">Solved</span>
                        <p className="text-xl font-bold text-emerald-400 font-mono">{leaders[2]?.total_solved ?? 0}</p>
                      </div>
                      <div>
                        <span className="text-xs text-slate-400 uppercase">Rating</span>
                        <p className="text-xl font-bold text-brand-400 font-mono">{formatContestRating(leaders[2]?.contest_rating, "Unrated")}</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* SLIDE 2: DEPARTMENT POWER MATRIX */}
            {currentSlide === 2 && (
              <div className="max-w-6xl mx-auto w-full">
                <div className="text-center mb-6">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/20 text-xs font-semibold uppercase tracking-wider mb-2">
                    <BarChart3 className="w-4 h-4 text-emerald-400" /> Institutional Analytics
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-bold text-white">Department Problem Solving Index</h2>
                  <p className="text-slate-400 text-sm mt-1">Inter-departmental performance and participation benchmarks</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                  {departments
                    .map((d) => {
                      const deptStudents = allRoster.filter(
                        (s) => s.dept?.toUpperCase() === d.code?.toUpperCase() || s.dept?.toUpperCase() === d.name?.toUpperCase()
                      );
                      const studentCount = deptStudents.length || d.student_count || 0;
                      const totalSolved = deptStudents.reduce((acc, s) => acc + (s.total_solved || 0), 0);
                      const avgSolvedNum = studentCount > 0 ? totalSolved / studentCount : 0;
                      return {
                        d,
                        studentCount,
                        totalSolved,
                        avgSolvedNum,
                        avgSolved: avgSolvedNum.toFixed(1),
                      };
                    })
                    .sort((a, b) => b.avgSolvedNum - a.avgSolvedNum || b.totalSolved - a.totalSolved)
                    .map(({ d, studentCount, totalSolved, avgSolved }, i) => (
                      <div key={d.code} className="bg-slate-900 border border-slate-800 rounded-xl p-5 min-w-0">
                        <div className="flex items-center justify-between mb-3">
                          <span className="text-xs font-bold font-mono px-2.5 py-1 rounded bg-slate-800 text-white border border-slate-700">
                            RANK #{i + 1}
                          </span>
                          <span className="text-xs text-slate-400 font-semibold">{studentCount} Students</span>
                        </div>
                        <h3 className="font-bold text-base text-white mb-1 truncate" title={d.name}>{d.name}</h3>
                        <div className="mt-4 pt-3 border-t border-slate-800 flex justify-between">
                          <div>
                            <div className="text-xs text-slate-400 uppercase font-semibold">Total Solved</div>
                            <div className="text-xl font-bold text-emerald-400 font-mono">{totalSolved.toLocaleString()}</div>
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-slate-400 uppercase font-semibold">Avg / Student</div>
                            <div className="text-xl font-bold text-brand-400 font-mono">{avgSolved}</div>
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {/* SLIDE 3: STREAK KNIGHTS & BADGE SHOWCASE */}
            {currentSlide === 3 && (
              <div className="max-w-6xl mx-auto w-full">
                <div className="text-center mb-6">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-brand-600/20 text-brand-300 border border-brand-500/30 text-xs font-semibold uppercase tracking-wider mb-2">
                    <Award className="w-4 h-4 text-brand-400" /> Milestones
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-bold text-white">100-Day Streak Knights &amp; Special Badges</h2>
                  <p className="text-slate-400 text-sm mt-1">Daily problem solving consistency and verified platform achievements</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    {
                      title: "100-Day Streak Knight",
                      icon: <Flame className="w-7 h-7 text-amber-300" />,
                      desc: "100+ consecutive days active",
                      holders: allRoster.filter((s) => (s.max_streak || 0) >= 100).length,
                    },
                    {
                      title: "Badge Collectors",
                      icon: <Zap className="w-7 h-7 text-brand-300" />,
                      desc: "Verified LeetCode badge holders",
                      holders: allRoster.filter((s) => (s.unlocked_badges_count || 0) > 0).length,
                    },
                    {
                      title: "Algorithm Master",
                      icon: <Brain className="w-7 h-7 text-sky-300" />,
                      desc: "30+ Hard problems solved",
                      holders: allRoster.filter((s) => (s.hard_solved || 0) >= 30).length,
                    },
                    {
                      title: "Contest Rating 1800+",
                      icon: <Trophy className="w-7 h-7 text-emerald-300" />,
                      desc: "1800+ official Contest Rating",
                      holders: allRoster.filter((s) => (s.contest_rating || 0) >= 1800).length,
                    },
                  ].map((badge) => (
                    <div key={badge.title} className="bg-slate-900 border border-slate-800 rounded-xl p-5 text-center">
                      <div className="w-14 h-14 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center mx-auto mb-3">
                        {badge.icon}
                      </div>
                      <h3 className="font-bold text-white text-base">{badge.title}</h3>
                      <p className="text-xs text-slate-400 mt-1">{badge.desc}</p>
                      <div className="mt-4 pt-3 border-t border-slate-800 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                        <Award className="w-3.5 h-3.5" /> {badge.holders} Achievers
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* Bottom Info Footer */}
      <footer className="px-4 sm:px-8 py-3 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-bold uppercase tracking-wider text-amber-300 bg-amber-500/15 px-2.5 py-1 rounded border border-amber-500/30 whitespace-nowrap">
            Campus Schedule
          </span>
          <p className="text-slate-300 font-medium truncate">
            Sunday Weekly Contest runs 08:00–09:30 AM IST - Automated submission verification active
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-300 text-xs min-w-0">
          <span>Nandha Engineering College</span>
          <span>Autonomous - ISO 9001:2015</span>
        </div>
      </footer>
    </div>
  );
};
