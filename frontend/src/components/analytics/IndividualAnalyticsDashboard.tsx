import React, { useState, useEffect, useMemo } from 'react';
import { GlobalAnalyticsFilter, AnalyticsPeriod } from './GlobalAnalyticsFilter';
import api, { getCachedData, setCachedData, clearApiCache } from '../../services/api';
import {
  Loader2, TrendingUp, TrendingDown, Minus, RefreshCw,
  CheckCircle2, AlertTriangle, Clock, Calendar, ShieldCheck,
  Award, BarChart3, Trophy, Layers, Flame, Zap
} from 'lucide-react';
import {
  AreaChart, Area, BarChart, Bar, ComposedChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer
} from 'recharts';

const formatSyncTime = (iso?: string | null): string => {
  if (!iso) return 'Never';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso);
  const diffMs = Date.now() - dt.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};

const formatChartDate = (raw?: string | null): string => {
  if (!raw) return '';
  const str = String(raw).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (match) {
    const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    }
  }
  return str;
};

const formatTooltipDate = (raw?: string | null): string => {
  if (!raw) return '';
  const str = String(raw).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (match) {
    const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    }
  }
  return str;
};

interface TrendPoint {
  date: string;
  total_solved?: number;
  easy?: number;
  medium?: number;
  hard?: number;
}

interface RatingPoint {
  name?: string;
  short_name?: string;
  date?: string;
  rating?: number | null;
  rating_change?: number | null;
  rank?: number | null;
  solved?: number;
  total_problems?: number;
}

interface ActivityPoint {
  date: string;
  submissions?: number;
}

interface WeekComparison {
  thisWeek: number;
  lastWeek: number;
  diff: number;
  percent: number;
  thisWeekSubmissions?: number;
  lastWeekSubmissions?: number;
}

interface AnalyticsValidation {
  is_verified?: boolean;
  is_stale?: boolean;
  contest_stale?: boolean;
  status?: string;
  last_synced_at?: string | null;
  last_active_date?: string | null;
  days_since_last_active?: number | null;
  period_start?: string;
  period_end?: string;
  submissions_in_period?: number;
  active_days_in_period?: number;
  solved_in_period?: number;
  easy_in_period?: number;
  medium_in_period?: number;
  hard_in_period?: number;
  rating_scope?: string;
  contest_scope?: string;
  refresh_error?: string;
}

interface CurrentStats {
  total_solved?: number;
  easy?: number;
  medium?: number;
  hard?: number;
  rating?: number | null;
  active_days?: number;
  max_streak?: number;
  calendar_submissions_1y?: number;
}

interface IndividualAnalyticsPayload {
  trend_data?: TrendPoint[];
  rating_trend?: RatingPoint[];
  contest_data?: RatingPoint[];
  activity_data?: ActivityPoint[];
  week_comparison?: WeekComparison | null;
  validation?: AnalyticsValidation | null;
  current_stats?: CurrentStats | null;
  error?: string;
}

interface TooltipProps<T> {
  active?: boolean;
  payload?: Array<{ payload: T }>;
}

export const IndividualAnalyticsDashboard: React.FC<{ studentId: number }> = ({ studentId }) => {
  const [period, setPeriod] = useState<AnalyticsPeriod>('30d');
  const [loading, setLoading] = useState(true);
  const [syncingLive, setSyncingLive] = useState(false);
  const [data, setData] = useState<IndividualAnalyticsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [forceLiveNext, setForceLiveNext] = useState(false);

  useEffect(() => {
    let isMounted = true;
    const cacheKey = `individual_analytics_${studentId}_${period}`;
    const url = `/analytics/student/${studentId}?period=${period}`;

    // Check client cache first only on initial non-refreshed load
    if (refreshTrigger === 0 && !forceLiveNext) {
      const cached = getCachedData(cacheKey, url);
      if (cached && cached.validation && Array.isArray(cached.rating_trend)) {
        setData(cached);
        setLoading(false);
        return;
      }
    }

    const useLiveRefresh = forceLiveNext;
    if (useLiveRefresh) {
      setSyncingLive(true);
    } else {
      setLoading(true);
    }
    setError(null);

    const reqUrl = `${url}${useLiveRefresh ? '&refresh=true' : ''}&_t=${Date.now()}`;
    api.get(reqUrl, { params: { force_refresh: true } })
      .then((res) => {
        if (isMounted) {
          setData(res.data);
          setCachedData(cacheKey, res.data);
          setLoading(false);
          setSyncingLive(false);
          setForceLiveNext(false);
          if (useLiveRefresh) {
            window.dispatchEvent(new CustomEvent('student_synced', { detail: { studentId } }));
          }
        }
      })
      .catch((err) => {
        console.error("Failed to load individual analytics", err);
        if (isMounted) {
          setError(err.response?.data?.detail || "Failed to load individual analytics data.");
          setLoading(false);
          setSyncingLive(false);
          setForceLiveNext(false);
        }
      });

    return () => { isMounted = false; };
  }, [period, studentId, refreshTrigger, forceLiveNext]);

  // Listen for sync events to automatically invalidate cache and refresh live
  useEffect(() => {
    const handleSyncEvent = (e: Event) => {
      if (syncingLive) return;
      const targetId = (e as CustomEvent<{ studentId?: number }>)?.detail?.studentId;
      if (!targetId || targetId === studentId) {
        clearApiCache();
        setRefreshTrigger(prev => prev + 1);
      }
    };
    window.addEventListener('student_synced', handleSyncEvent);
    window.addEventListener('refresh_dashboard_summary', handleSyncEvent);
    return () => {
      window.removeEventListener('student_synced', handleSyncEvent);
      window.removeEventListener('refresh_dashboard_summary', handleSyncEvent);
    };
  }, [studentId, syncingLive]);

  const handleLiveSyncClick = () => {
    if (syncingLive) return;
    clearApiCache();
    setForceLiveNext(true);
    setRefreshTrigger(prev => prev + 1);
  };

  // Derived Data Calculations (exact API trend points, zero synthetic padding)
  const rawTrendData = data?.trend_data || [];
  const trendData = rawTrendData;

  const rawRatingTrend = data?.rating_trend || [];
  const ratingTrend = useMemo(() => {
    if (rawRatingTrend.length > 0) return rawRatingTrend;
    return (data?.contest_data || []).filter((c) => c.rating != null && c.rating > 0);
  }, [rawRatingTrend, data]);

  const rawContestData = data?.contest_data || [];
  const contestData = useMemo(() => {
    return rawContestData.map((c) => ({
      ...c,
      short_name: c.short_name || c.date,
    }));
  }, [rawContestData]);

  const activityData = useMemo(() => {
    if (data?.activity_data && data.activity_data.length > 0) {
      return data.activity_data;
    }
    return [];
  }, [data]);

  const weekComparison = data?.week_comparison || null;
  const validation = data?.validation || null;

  const solvedRange = useMemo(() => {
    if (!trendData.length) return { min: 0, max: 0, span: 0 };
    const vals = trendData.map((d) => Number(d.total_solved ?? 0));
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    return { min, max, span: max - min };
  }, [trendData]);

  const solvedDomain: [number, number] = useMemo(() => {
    const { min, max, span } = solvedRange;
    if (span === 0) {
      return [Math.max(0, min - 10), max + 10];
    }
    const pad = Math.max(2, Math.ceil(span * 0.2));
    return [Math.max(0, min - pad), max + pad];
  }, [solvedRange]);

  const submissionsInPeriod = validation?.submissions_in_period ?? activityData.reduce((acc, d) => acc + (d.submissions || 0), 0);
  const activeDaysInPeriod = validation?.active_days_in_period ?? activityData.filter((d) => (d.submissions || 0) > 0).length;
  const solvedInPeriod = validation?.solved_in_period ?? Math.max(0, solvedRange.span);

  const easyTotal = Number(data?.current_stats?.easy ?? 0);
  const mediumTotal = Number(data?.current_stats?.medium ?? 0);
  const hardTotal = Number(data?.current_stats?.hard ?? 0);
  const totalVerifiedSolved = Number(data?.current_stats?.total_solved ?? (easyTotal + mediumTotal + hardTotal));
  const diffSum = Math.max(1, easyTotal + mediumTotal + hardTotal);
  const easyPct = Math.round((easyTotal / diffSum) * 100);
  const mediumPct = Math.round((mediumTotal / diffSum) * 100);
  const hardPct = Math.max(0, 100 - easyPct - mediumPct);

  const cardShellClass =
    'min-w-0 w-full overflow-hidden bg-white dark:bg-slate-900/85 p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200/85 dark:border-white/10 shadow-lg shadow-slate-200/45 dark:shadow-black/35 flex flex-col relative backdrop-blur-xl';

  const EmptyState = ({ message = "No historical data available for this period." }) => (
    <div className="w-full flex items-center justify-center bg-slate-50/90 dark:bg-slate-950/60 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 h-[250px] sm:h-[270px] px-4 text-center">
      <p className="text-slate-500 dark:text-slate-400 text-xs sm:text-sm font-medium max-w-sm">{message}</p>
    </div>
  );

  const CardLoader = () => (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/60 dark:bg-slate-950/60 backdrop-blur-sm rounded-2xl sm:rounded-3xl">
      <Loader2 className="w-7 h-7 animate-spin text-brand-500" />
    </div>
  );

  const RatingTooltip = ({ active, payload }: TooltipProps<RatingPoint>) => {
    if (!active || !payload || !payload.length) return null;
    const item = payload[0].payload;
    const delta = item.rating_change;
    return (
      <div className="bg-slate-950/95 border border-slate-700/80 p-3 rounded-xl shadow-2xl text-white text-xs space-y-1.5 min-w-[195px]">
        <div className="border-b border-slate-800 pb-1.5">
          <p className="font-bold text-slate-100 leading-snug">{item.name || 'LeetCode Contest'}</p>
          <p className="text-[10px] text-slate-400 font-mono">{formatTooltipDate(item.date)}</p>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-400">Contest Rating</span>
          <span className="font-black text-indigo-300">{item.rating}</span>
        </div>
        {delta !== null && delta !== undefined && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Rating Change</span>
            <span className={`font-bold ${delta > 0 ? 'text-emerald-400' : delta < 0 ? 'text-rose-400' : 'text-slate-300'}`}>
              {delta > 0 ? `+${delta}` : delta}
            </span>
          </div>
        )}
        {item.rank && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Global Rank</span>
            <span className="font-bold text-amber-300">#{Number(item.rank).toLocaleString()}</span>
          </div>
        )}
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-400">Solved</span>
          <span className="font-bold text-slate-200">{item.solved ?? 0} / {item.total_problems ?? 4}</span>
        </div>
      </div>
    );
  };

  const SolvedTrendTooltip = ({ active, payload }: TooltipProps<TrendPoint>) => {
    if (!active || !payload || !payload.length) return null;
    const item = payload[0].payload;
    return (
      <div className="bg-slate-950/95 border border-slate-700/80 p-3 rounded-xl shadow-2xl text-white text-xs space-y-1.5 min-w-[175px]">
        <div className="border-b border-slate-800 pb-1.5">
          <p className="text-[10px] text-slate-400 font-mono">{formatTooltipDate(item.date)}</p>
          <p className="font-black text-emerald-300 text-sm">{Number(item.total_solved ?? 0).toLocaleString()} Solved</p>
        </div>
        {(item.easy !== undefined || item.medium !== undefined || item.hard !== undefined) && (
          <div className="grid grid-cols-3 gap-2 pt-0.5 text-[11px] font-bold">
            <span className="text-emerald-400">E: {item.easy ?? 0}</span>
            <span className="text-amber-400">M: {item.medium ?? 0}</span>
            <span className="text-rose-400">H: {item.hard ?? 0}</span>
          </div>
        )}
      </div>
    );
  };

  const ActivityTooltip = ({ active, payload }: TooltipProps<ActivityPoint>) => {
    if (!active || !payload || !payload.length) return null;
    const item = payload[0].payload;
    const subs = Number(item.submissions ?? 0);
    return (
      <div className="bg-slate-950/95 border border-slate-700/80 p-3 rounded-xl shadow-2xl text-white text-xs space-y-1 min-w-[160px]">
        <p className="text-[10px] text-slate-400 font-mono">{formatTooltipDate(item.date)}</p>
        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-300">Submissions</span>
          <span className="font-black text-violet-300">{subs}</span>
        </div>
      </div>
    );
  };

  const ContestPerfTooltip = ({ active, payload }: TooltipProps<RatingPoint>) => {
    if (!active || !payload || !payload.length) return null;
    const item = payload[0].payload;
    return (
      <div className="bg-slate-950/95 border border-slate-700/80 p-3 rounded-xl shadow-2xl text-white text-xs space-y-1.5 min-w-[195px]">
        <div className="border-b border-slate-800 pb-1.5">
          <p className="font-bold text-slate-100 leading-snug">{item.name || 'LeetCode Contest'}</p>
          <p className="text-[10px] text-slate-400 font-mono">{formatTooltipDate(item.date)}</p>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-400">Questions Solved</span>
          <span className="font-black text-amber-400">{item.solved ?? 0} / {item.total_problems ?? 4}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-400">Global Rank</span>
          <span className="font-bold text-rose-400">{item.rank ? `#${Number(item.rank).toLocaleString()}` : 'Unranked'}</span>
        </div>
        {item.rating && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Rating After</span>
            <span className="font-bold text-indigo-300">{item.rating}</span>
          </div>
        )}
      </div>
    );
  };

  const DifficultyTooltip = ({ active, payload }: TooltipProps<TrendPoint>) => {
    if (!active || !payload || !payload.length) return null;
    const item = payload[0].payload;
    const easy = Number(item.easy ?? 0);
    const med = Number(item.medium ?? 0);
    const hard = Number(item.hard ?? 0);
    const total = easy + med + hard;
    return (
      <div className="bg-slate-950/95 border border-slate-700/80 p-3 rounded-xl shadow-2xl text-white text-xs space-y-1.5 min-w-[180px]">
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-1.5">
          <span className="text-[10px] text-slate-400 font-mono">{formatTooltipDate(item.date)}</span>
          <span className="font-black text-white">{total.toLocaleString()} Total</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            Easy
          </span>
          <span className="font-black text-emerald-300">{easy.toLocaleString()}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-amber-300 font-semibold">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            Medium
          </span>
          <span className="font-black text-amber-300">{med.toLocaleString()}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-rose-300 font-semibold">
            <span className="w-2 h-2 rounded-full bg-rose-400" />
            Hard
          </span>
          <span className="font-black text-rose-300">{hard.toLocaleString()}</span>
        </div>
      </div>
    );
  };

  return (
    <div className="w-full max-w-full min-w-0 space-y-4 sm:space-y-6 animate-fade-in mt-4 sm:mt-6">
      {/* Header + Filter + Live Sync */}
      <div className="min-w-0 flex flex-col gap-3 bg-white dark:bg-slate-900/85 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-200/85 dark:border-white/10 shadow-sm">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4">
          <div className="space-y-0.5 min-w-0">
            <h2 className="text-base sm:text-lg font-display font-black text-slate-900 dark:text-white">Performance Analytics</h2>
            <p className="text-slate-600 dark:text-slate-300 text-[11px] sm:text-xs font-medium">
              Verified API telemetry &amp; historical progression
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <GlobalAnalyticsFilter period={period} setPeriod={setPeriod} className="flex-1 sm:flex-initial" />
            <button
              type="button"
              onClick={handleLiveSyncClick}
              disabled={syncingLive}
              title="Fetch latest live LeetCode stats, activity calendar, and contest history"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-xs font-bold shadow-xs transition-all cursor-pointer active:scale-95 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingLive ? 'animate-spin' : ''}`} />
              <span>{syncingLive ? 'Syncing...' : 'Sync Live'}</span>
            </button>
          </div>
        </div>

        {/* Staff Validation & Freshness Bar */}
        {validation && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 text-[11px]">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {validation.is_verified && !validation.is_stale && !validation.contest_stale ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 font-bold">
                  <CheckCircle2 className="w-3 h-3" />
                  API Verified
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25 font-bold">
                  <AlertTriangle className="w-3 h-3" />
                  {validation.contest_stale ? 'Contest Sync Stale' : validation.is_stale ? 'Sync Stale (>24h)' : `Status: ${validation.status}`}
                </span>
              )}

              <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium">
                <Clock className="w-3 h-3 text-slate-400" />
                Synced: <strong className="text-slate-800 dark:text-white">{formatSyncTime(validation.last_synced_at)}</strong>
              </span>

              <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-medium">
                <Calendar className="w-3 h-3 text-slate-400" />
                Last active:{' '}
                <strong className={validation.days_since_last_active != null && validation.days_since_last_active > 14 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-800 dark:text-white'}>
                  {validation.last_active_date
                    ? `${validation.last_active_date}${validation.days_since_last_active === 0 ? ' (Today)' : ` (${validation.days_since_last_active}d ago)`}`
                    : 'No activity recorded'}
                </strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold">
                +{solvedInPeriod} solved in period
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold">
                {submissionsInPeriod} submissions · {activeDaysInPeriod} active days
              </span>
            </div>
          </div>
        )}

        {validation?.refresh_error && (
          <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl px-3 py-1.5">
            Live sync note: {validation.refresh_error} (showing verified database values)
          </div>
        )}
      </div>

      {error || data?.error ? (
        <div className="flex items-center justify-center h-48 sm:h-64 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 rounded-2xl border border-red-200 dark:border-red-800">
          <p className="text-xs sm:text-sm font-bold">{error || data?.error}</p>
        </div>
      ) : (
        <div className="space-y-4 sm:space-y-6 pb-6 min-w-0">

          {/* Week Comparison Summary Card */}
          <div className="min-w-0 relative overflow-hidden bg-gradient-to-br from-indigo-900/95 via-slate-900 to-slate-950 p-4 sm:p-6 rounded-2xl sm:rounded-3xl text-white shadow-xl sm:shadow-2xl shadow-indigo-950/40 border border-indigo-500/20 backdrop-blur-xl">
            <div className="absolute -top-24 -right-24 w-80 h-80 bg-brand-500/20 blur-3xl rounded-full pointer-events-none"></div>
            <div className="absolute -bottom-24 -left-24 w-80 h-80 bg-indigo-500/15 blur-3xl rounded-full pointer-events-none"></div>

            {loading && !data && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/60 backdrop-blur-md rounded-2xl sm:rounded-3xl">
                <Loader2 className="w-8 h-8 animate-spin text-brand-400" />
              </div>
            )}

            <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 mb-3.5 sm:mb-4">
              <div className="flex items-center space-x-2">
                <h3 className="font-mono text-[10px] sm:text-[11px] font-black uppercase tracking-widest text-indigo-300">
                  Weekly Cadence Benchmark
                </h3>
              </div>
              <span className="text-[9px] sm:text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-white/10 text-indigo-200 border border-white/10">
                7-Day Rolling Delta
              </span>
            </div>

            {weekComparison ? (
              <div className="relative z-10 grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4">
                <div className="min-w-0 p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md flex flex-col justify-between">
                  <p className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-indigo-200/80">
                    Solved This Week
                  </p>
                  <p className="text-3xl sm:text-5xl font-black mt-1 tracking-tight text-white leading-none">
                    {weekComparison.thisWeek}
                  </p>
                  <p className="text-[10px] font-semibold text-indigo-200/70 mt-1.5">
                    {weekComparison.thisWeekSubmissions ?? 0} submissions (last 7d)
                  </p>
                </div>

                <div className="min-w-0 p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md flex flex-col justify-between">
                  <p className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-indigo-200/80">
                    Solved Last Week
                  </p>
                  <p className="text-3xl sm:text-5xl font-black mt-1 tracking-tight text-indigo-200 leading-none">
                    {weekComparison.lastWeek}
                  </p>
                  <p className="text-[10px] font-semibold text-indigo-200/70 mt-1.5">
                    {weekComparison.lastWeekSubmissions ?? 0} submissions (prev 7d)
                  </p>
                </div>

                <div className={`col-span-2 sm:col-span-1 min-w-0 p-3 sm:p-4 rounded-xl sm:rounded-2xl font-black border backdrop-blur-md flex items-center justify-center sm:justify-start gap-2.5 sm:gap-3 shadow-lg ${weekComparison.diff > 0
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300 shadow-emerald-500/10'
                    : weekComparison.diff < 0
                      ? 'bg-rose-500/15 border-rose-500/30 text-rose-300 shadow-rose-500/10'
                      : 'bg-white/10 border-white/15 text-white'
                  }`}>
                  {weekComparison.diff > 0 ? (
                    <TrendingUp className="w-5 h-5 text-emerald-400 shrink-0" />
                  ) : weekComparison.diff < 0 ? (
                    <TrendingDown className="w-5 h-5 text-rose-400 shrink-0" />
                  ) : (
                    <Minus className="w-5 h-5 opacity-70 shrink-0" />
                  )}
                  <div className="flex sm:flex-col items-center sm:items-start gap-1.5 sm:gap-0.5 min-w-0">
                    <span className="font-sans text-base sm:text-xl font-black leading-none">
                      {Math.abs(weekComparison.percent).toFixed(1)}%
                    </span>
                    <span className="text-[10px] sm:text-[11px] uppercase tracking-wider opacity-85">
                      {weekComparison.diff > 0 ? 'Increase vs Last Week' : weekComparison.diff < 0 ? 'Decrease vs Last Week' : 'No Change vs Last Week'}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="relative z-10 text-indigo-200/80 text-xs sm:text-sm">
                Insufficient historical data to compare weekly performance.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 min-w-0">

            {/* 1. Rating Trend */}
            <div className={cardShellClass}>
              {loading && !data && <CardLoader />}
              <div className="flex items-start justify-between gap-2 mb-4 flex-wrap">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center shrink-0">
                    <Award className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-xs sm:text-sm tracking-tight text-slate-900 dark:text-white">
                      Contest Rating Trajectory
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {validation?.rating_scope === 'recent_fallback'
                        ? `Last ${ratingTrend.length} rated contests`
                        : 'Contest-by-contest rating curve'}
                    </p>
                  </div>
                </div>
                {data?.current_stats?.rating && (
                  <span className="text-[11px] font-black px-2.5 py-1 rounded-full bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 shrink-0">
                    Rating: {Math.round(Number(data.current_stats.rating)).toLocaleString()}
                  </span>
                )}
              </div>
              {ratingTrend.length > 0 ? (
                <div className="w-full h-[250px] sm:h-[270px] min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={ratingTrend} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
                      <defs>
                        <linearGradient id="ratingAreaGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#6366f1" stopOpacity={0.28} />
                          <stop offset="95%" stopColor="#6366f1" stopOpacity={0.01} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" opacity={0.18} />
                      <XAxis
                        dataKey="short_name"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: '#64748b', fontSize: 11 }}
                        dy={8}
                        minTickGap={22}
                      />
                      <YAxis
                        axisLine={false}
                        tickLine={false}
                        width={46}
                        tick={{ fill: '#64748b', fontSize: 11 }}
                        domain={['dataMin - 25', 'dataMax + 25']}
                        allowDecimals={false}
                      />
                      <Tooltip content={<RatingTooltip />} />
                      <Area
                        type="monotone"
                        dataKey="rating"
                        name="Contest Rating"
                        stroke="#6366f1"
                        strokeWidth={2.75}
                        fill="url(#ratingAreaGrad)"
                        dot={{ r: 3.5, fill: '#6366f1', strokeWidth: 2, stroke: '#ffffff' }}
                        activeDot={{ r: 6, strokeWidth: 0, fill: '#6366f1' }}
                        connectNulls
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState message="No rated LeetCode contests recorded for this student." />}
            </div>

            {/* 2. Problems Solved Trend */}
            <div className={cardShellClass}>
              {loading && !data && <CardLoader />}
              <div className="flex items-start justify-between gap-2 mb-4 flex-wrap">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                    <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-xs sm:text-sm tracking-tight text-slate-900 dark:text-white">
                      Cumulative Solve Growth
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Verified total solved over time
                    </p>
                  </div>
                </div>
                <span className={`text-[11px] font-black px-2.5 py-1 rounded-full border shrink-0 ${solvedInPeriod > 0
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}>
                  {solvedInPeriod > 0 ? `+${solvedInPeriod} in period` : '0 in period'}
                </span>
              </div>
              {trendData.length > 0 ? (
                <div className="w-full h-[250px] sm:h-[270px] min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={trendData} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
                      <defs>
                        <linearGradient id="colorSolvedGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10b981" stopOpacity={0.32} />
                          <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" opacity={0.18} />
                      <XAxis
                        dataKey="date"
                        tickFormatter={formatChartDate}
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: '#64748b', fontSize: 11 }}
                        dy={8}
                        minTickGap={28}
                      />
                      <YAxis axisLine={false} tickLine={false} width={44} tick={{ fill: '#64748b', fontSize: 11 }} domain={solvedDomain} allowDecimals={false} />
                      <Tooltip content={<SolvedTrendTooltip />} />
                      <Area
                        type="monotone"
                        dataKey="total_solved"
                        name="Total Solved"
                        stroke="#10b981"
                        strokeWidth={2.75}
                        fillOpacity={1}
                        fill="url(#colorSolvedGrad)"
                        activeDot={{ r: 5.5, strokeWidth: 2, stroke: '#ffffff', fill: '#10b981' }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState />}
            </div>

            {/* 3. Submission Activity */}
            <div className={`${cardShellClass} lg:col-span-2`}>
              {loading && !data && <CardLoader />}
              <div className="flex items-start justify-between gap-2 mb-4 flex-wrap">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center shrink-0">
                    <BarChart3 className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-xs sm:text-sm tracking-tight text-slate-900 dark:text-white">
                      Daily Submission Cadence
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Submissions logged per calendar day in selected window
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-500/20">
                    {submissionsInPeriod.toLocaleString()} Submissions
                  </span>
                  <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                    {activeDaysInPeriod} Active Days
                  </span>
                </div>
              </div>
              {activityData.length > 0 && submissionsInPeriod > 0 ? (
                <div className="w-full h-[250px] sm:h-[270px] min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={activityData} margin={{ top: 10, right: 12, left: 2, bottom: 0 }}>
                      <defs>
                        <linearGradient id="submissionBarGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#8b5cf6" stopOpacity={0.95} />
                          <stop offset="100%" stopColor="#6366f1" stopOpacity={0.65} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" opacity={0.18} />
                      <XAxis
                        dataKey="date"
                        tickFormatter={formatChartDate}
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: '#64748b', fontSize: 11 }}
                        dy={8}
                        minTickGap={28}
                      />
                      <YAxis axisLine={false} tickLine={false} width={40} tick={{ fill: '#64748b', fontSize: 11 }} allowDecimals={false} />
                      <Tooltip content={<ActivityTooltip />} cursor={{ fill: '#6366f1', opacity: 0.08 }} />
                      <Bar dataKey="submissions" name="Submissions" fill="url(#submissionBarGrad)" radius={[6, 6, 0, 0]} maxBarSize={28} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <EmptyState
                  message={
                    validation?.last_active_date
                      ? `No submissions recorded in this period (${validation.period_start} to ${validation.period_end}). Last active on LeetCode: ${validation.last_active_date}.`
                      : "No submission activity recorded in this period."
                  }
                />
              )}
            </div>

            {/* 4. Contest Performance */}
            <div className={`${cardShellClass} lg:col-span-2`}>
              {loading && !data && <CardLoader />}
              <div className="flex items-start justify-between gap-2 mb-4 flex-wrap">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center shrink-0">
                    <Trophy className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-xs sm:text-sm tracking-tight text-slate-900 dark:text-white">
                      Contest Solve &amp; Rank Breakdown
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Problems solved (bars) compared with global standing (line)
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                    <span className="w-2 h-2 rounded-xs bg-amber-500" />
                    Questions Solved
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20">
                    <span className="w-2 h-2 rounded-full bg-rose-500" />
                    Global Rank
                  </span>
                  {contestData.length > 0 && (
                    <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                      {validation?.contest_scope === 'recent_fallback'
                        ? `Last ${contestData.length} Contests`
                        : `${contestData.length} Contests`}
                    </span>
                  )}
                </div>
              </div>
              {contestData.length > 0 ? (
                <div className="w-full h-[250px] sm:h-[270px] min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={contestData} margin={{ top: 10, right: 8, left: 2, bottom: 0 }}>
                      <defs>
                        <linearGradient id="contestBarGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.95} />
                          <stop offset="100%" stopColor="#d97706" stopOpacity={0.65} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" opacity={0.18} />
                      <XAxis dataKey="short_name" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 11 }} dy={8} minTickGap={18} />
                      <YAxis yAxisId="left" axisLine={false} tickLine={false} width={32} tick={{ fill: '#64748b', fontSize: 11 }} domain={[0, 4]} allowDecimals={false} />
                      <YAxis
                        yAxisId="right"
                        orientation="right"
                        axisLine={false}
                        tickLine={false}
                        width={46}
                        tick={{ fill: '#64748b', fontSize: 10 }}
                        tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))}
                        reversed
                        allowDecimals={false}
                      />
                      <Tooltip content={<ContestPerfTooltip />} />
                      <Bar yAxisId="left" dataKey="solved" name="Questions Solved" fill="url(#contestBarGrad)" radius={[6, 6, 0, 0]} barSize={28} />
                      <Line
                        yAxisId="right"
                        type="monotone"
                        dataKey="rank"
                        name="Global Rank"
                        stroke="#f43f5e"
                        strokeWidth={2.75}
                        dot={{ r: 3.5, fill: '#f43f5e', strokeWidth: 2, stroke: '#ffffff' }}
                        activeDot={{ r: 6, strokeWidth: 0, fill: '#f43f5e' }}
                        connectNulls
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState message="No contest participation recorded for this student." />}
            </div>

            {/* 5. Difficulty Progression */}
            <div className={cardShellClass}>
              {loading && !data && <CardLoader />}
              <div className="flex items-start justify-between gap-2 mb-4 flex-wrap">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                    <Layers className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-xs sm:text-sm tracking-tight text-slate-900 dark:text-white">
                      Difficulty Progression
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Cumulative tier balance across period
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                    +{validation?.easy_in_period ?? 0} Easy
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                    +{validation?.medium_in_period ?? 0} Med
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20">
                    +{validation?.hard_in_period ?? 0} Hard
                  </span>
                </div>
              </div>
              {trendData.length > 0 ? (
                <>
                  <div className="w-full h-[225px] sm:h-[245px] min-w-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={trendData} margin={{ top: 8, right: 10, left: 2, bottom: 0 }}>
                        <defs>
                          <linearGradient id="diffEasyGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#10b981" stopOpacity={0.38} />
                            <stop offset="95%" stopColor="#10b981" stopOpacity={0.05} />
                          </linearGradient>
                          <linearGradient id="diffMedGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.38} />
                            <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.05} />
                          </linearGradient>
                          <linearGradient id="diffHardGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.42} />
                            <stop offset="95%" stopColor="#f43f5e" stopOpacity={0.06} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" opacity={0.18} />
                        <XAxis
                          dataKey="date"
                          tickFormatter={formatChartDate}
                          axisLine={false}
                          tickLine={false}
                          tick={{ fill: '#64748b', fontSize: 11 }}
                          dy={8}
                          minTickGap={28}
                        />
                        <YAxis axisLine={false} tickLine={false} width={42} tick={{ fill: '#64748b', fontSize: 11 }} allowDecimals={false} />
                        <Tooltip content={<DifficultyTooltip />} />
                        <Area type="monotone" dataKey="hard" stackId="1" name="Hard" stroke="#f43f5e" strokeWidth={2} fill="url(#diffHardGrad)" />
                        <Area type="monotone" dataKey="medium" stackId="1" name="Medium" stroke="#f59e0b" strokeWidth={2} fill="url(#diffMedGrad)" />
                        <Area type="monotone" dataKey="easy" stackId="1" name="Easy" stroke="#10b981" strokeWidth={2} fill="url(#diffEasyGrad)" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="flex items-center justify-center gap-4 pt-3 mt-2 border-t border-slate-100 dark:border-slate-800/80 flex-wrap text-xs font-bold">
                    <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                      Easy ({easyTotal.toLocaleString()})
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                      Medium ({mediumTotal.toLocaleString()})
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-300">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                      Hard ({hardTotal.toLocaleString()})
                    </span>
                  </div>
                </>
              ) : <EmptyState />}
            </div>

            {/* 6. Live Profile Summary */}
            <div className={cardShellClass}>
              {loading && !data && <CardLoader />}
              <div className="flex items-start justify-between gap-2 mb-4">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-xs sm:text-sm tracking-tight text-slate-900 dark:text-white">
                      Live Profile Summary
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Verified solved distribution &amp; consistency
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10.5px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 shrink-0">
                  <CheckCircle2 className="w-3 h-3" />
                  Verified
                </span>
              </div>

              <div className="flex-1 flex flex-col justify-between gap-3.5 min-w-0">
                {/* Hero Solved Counter & Stacked Progress Bar */}
                <div className="p-4 rounded-2xl bg-gradient-to-br from-slate-50 via-white to-slate-50/80 dark:from-slate-800/60 dark:via-slate-900/80 dark:to-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-3 min-w-0">
                  <div className="flex items-baseline justify-between gap-2 flex-wrap">
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Total Verified Solved
                      </span>
                      <div className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900 dark:text-white leading-none mt-1">
                        {totalVerifiedSolved.toLocaleString()}
                      </div>
                    </div>
                    <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-brand-500/10 text-brand-700 dark:text-brand-300 border border-brand-500/20">
                      {easyPct}% E · {mediumPct}% M · {hardPct}% H
                    </span>
                  </div>

                  {/* Proportional Distribution Bar */}
                  <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${easyPct}%` }}
                      title={`Easy: ${easyTotal} (${easyPct}%)`}
                    />
                    <div
                      className="h-full bg-amber-500 transition-all duration-300"
                      style={{ width: `${mediumPct}%` }}
                      title={`Medium: ${mediumTotal} (${mediumPct}%)`}
                    />
                    <div
                      className="h-full bg-rose-500 transition-all duration-300"
                      style={{ width: `${hardPct}%` }}
                      title={`Hard: ${hardTotal} (${hardPct}%)`}
                    />
                  </div>
                </div>

                {/* Responsive 3-Tile Difficulty Breakdown (Zero Right-Edge Clipping) */}
                <div className="grid grid-cols-3 gap-2 sm:gap-2.5 min-w-0">
                  <div className="min-w-0 p-2.5 sm:p-3 rounded-xl bg-emerald-500/8 dark:bg-emerald-500/10 border border-emerald-500/20">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300 truncate">Easy</span>
                      <span className="text-[10px] font-bold text-emerald-600/80 dark:text-emerald-400/80">{easyPct}%</span>
                    </div>
                    <div className="text-lg sm:text-xl font-black text-emerald-700 dark:text-emerald-300 mt-0.5 leading-tight">
                      {easyTotal.toLocaleString()}
                    </div>
                  </div>

                  <div className="min-w-0 p-2.5 sm:p-3 rounded-xl bg-amber-500/8 dark:bg-amber-500/10 border border-amber-500/20">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-300 truncate">Medium</span>
                      <span className="text-[10px] font-bold text-amber-600/80 dark:text-amber-400/80">{mediumPct}%</span>
                    </div>
                    <div className="text-lg sm:text-xl font-black text-amber-700 dark:text-amber-300 mt-0.5 leading-tight">
                      {mediumTotal.toLocaleString()}
                    </div>
                  </div>

                  <div className="min-w-0 p-2.5 sm:p-3 rounded-xl bg-rose-500/8 dark:bg-rose-500/10 border border-rose-500/20">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-black uppercase tracking-wider text-rose-700 dark:text-rose-300 truncate">Hard</span>
                      <span className="text-[10px] font-bold text-rose-600/80 dark:text-rose-400/80">{hardPct}%</span>
                    </div>
                    <div className="text-lg sm:text-xl font-black text-rose-700 dark:text-rose-300 mt-0.5 leading-tight">
                      {hardTotal.toLocaleString()}
                    </div>
                  </div>
                </div>

                {/* Bottom Consistency Metrics */}
                <div className="grid grid-cols-3 gap-2 sm:gap-2.5 min-w-0">
                  <div className="min-w-0 p-2.5 sm:p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 text-center">
                    <div className="inline-flex items-center justify-center gap-1 text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      <Calendar className="w-3 h-3 text-indigo-500 shrink-0" />
                      <span className="truncate">Active Days</span>
                    </div>
                    <div className="text-base sm:text-lg font-black text-slate-900 dark:text-white mt-0.5">
                      {Number(data?.current_stats?.active_days ?? 0).toLocaleString()}
                    </div>
                  </div>

                  <div className="min-w-0 p-2.5 sm:p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 text-center">
                    <div className="inline-flex items-center justify-center gap-1 text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      <Flame className="w-3 h-3 text-amber-500 shrink-0" />
                      <span className="truncate">Max Streak</span>
                    </div>
                    <div className="text-base sm:text-lg font-black text-slate-900 dark:text-white mt-0.5">
                      {data?.current_stats?.max_streak ?? 0}d
                    </div>
                  </div>

                  <div className="min-w-0 p-2.5 sm:p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 text-center">
                    <div className="inline-flex items-center justify-center gap-1 text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                      <Zap className="w-3 h-3 text-violet-500 shrink-0" />
                      <span className="truncate">1Y Subs</span>
                    </div>
                    <div className="text-base sm:text-lg font-black text-slate-900 dark:text-white mt-0.5">
                      {Number(data?.current_stats?.calendar_submissions_1y ?? 0).toLocaleString()}
                    </div>
                  </div>
                </div>
              </div>
            </div>

          </div>
        </div>
      )}
    </div>
  );
};
