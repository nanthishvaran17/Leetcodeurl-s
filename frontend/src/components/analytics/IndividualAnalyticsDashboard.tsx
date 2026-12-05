import React, { useState, useEffect, useMemo } from 'react';
import { GlobalAnalyticsFilter, AnalyticsPeriod } from './GlobalAnalyticsFilter';
import api, { getCachedData, setCachedData, clearApiCache } from '../../services/api';
import {
  Loader2, TrendingUp, TrendingDown, Minus, RefreshCw,
  CheckCircle2, AlertTriangle, Clock, Calendar, ShieldCheck
} from 'lucide-react';
import {
  LineChart, Line, AreaChart, Area, BarChart, Bar, ComposedChart,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend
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

export const IndividualAnalyticsDashboard: React.FC<{ studentId: number }> = ({ studentId }) => {
  const [period, setPeriod] = useState<AnalyticsPeriod>('30d');
  const [loading, setLoading] = useState(true);
  const [syncingLive, setSyncingLive] = useState(false);
  const [data, setData] = useState<any>(null);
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
    const handleSyncEvent = (e: any) => {
      if (syncingLive) return;
      const targetId = e?.detail?.studentId;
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

  // Derived Data Calculations
  const rawTrendData = data?.trend_data || [];
  const trendData = useMemo(() => {
    if (rawTrendData.length === 1) {
      const pt = rawTrendData[0];
      const prevDate = new Date(new Date(pt.date).getTime() - 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      return [{ ...pt, date: prevDate }, pt];
    }
    return rawTrendData;
  }, [rawTrendData]);

  const rawRatingTrend = data?.rating_trend || [];
  const ratingTrend = useMemo(() => {
    if (rawRatingTrend.length > 0) return rawRatingTrend;
    // Graceful fallback if talking to older cached payload
    return (data?.contest_data || []).filter((c: any) => c.rating != null && c.rating > 0);
  }, [rawRatingTrend, data]);

  const rawContestData = data?.contest_data || [];
  const contestData = useMemo(() => {
    return rawContestData.map((c: any) => ({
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
    const vals = trendData.map((d: any) => Number(d.total_solved ?? 0));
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

  const submissionsInPeriod = validation?.submissions_in_period ?? activityData.reduce((acc: number, d: any) => acc + (d.submissions || 0), 0);
  const activeDaysInPeriod = validation?.active_days_in_period ?? activityData.filter((d: any) => (d.submissions || 0) > 0).length;
  const solvedInPeriod = validation?.solved_in_period ?? Math.max(0, solvedRange.span);

  const EmptyState = ({ message = "No historical data available for this period." }) => (
    <div className="w-full flex items-center justify-center bg-slate-50 dark:bg-navy-900 rounded-xl border border-slate-100 dark:border-navy-700 h-[280px] px-4 text-center">
      <p className="text-slate-500 dark:text-slate-400 text-xs sm:text-sm font-medium">{message}</p>
    </div>
  );

  const tooltipStyle = {
    backgroundColor: '#0f172a',
    border: '1px solid rgba(148,163,184,0.2)',
    borderRadius: '10px',
    color: '#f8fafc',
    boxShadow: '0 10px 25px -5px rgb(0 0 0 / 0.35)'
  };

  const RatingTooltip = ({ active, payload }: any) => {
    if (!active || !payload || !payload.length) return null;
    const item = payload[0].payload;
    const delta = item.rating_change;
    return (
      <div className="bg-slate-900/95 border border-slate-700/80 p-3 rounded-xl shadow-2xl text-white text-xs space-y-1.5 min-w-[190px]">
        <div className="border-b border-slate-800 pb-1.5">
          <p className="font-bold text-slate-100 leading-snug">{item.name || 'LeetCode Contest'}</p>
          <p className="text-[10px] text-slate-400 font-mono">{item.date}</p>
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

  const ContestPerfTooltip = ({ active, payload }: any) => {
    if (!active || !payload || !payload.length) return null;
    const item = payload[0].payload;
    return (
      <div className="bg-slate-900/95 border border-slate-700/80 p-3 rounded-xl shadow-2xl text-white text-xs space-y-1.5 min-w-[195px]">
        <div className="border-b border-slate-800 pb-1.5">
          <p className="font-bold text-slate-100 leading-snug">{item.name || 'LeetCode Contest'}</p>
          <p className="text-[10px] text-slate-400 font-mono">{item.date}</p>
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

  return (
    <div className="space-y-4 sm:space-y-6 animate-fade-in mt-4 sm:mt-6">
      {/* Header + Filter + Live Sync */}
      <div className="flex flex-col gap-3 bg-white dark:bg-navy-950 p-3.5 sm:p-5 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-sm">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4">
          <div className="space-y-0.5">
            <h2 className="text-base sm:text-lg font-display font-black text-slate-900 dark:text-white">Performance Analytics</h2>
            <p className="text-slate-600 dark:text-slate-300 text-[11px] sm:text-xs font-medium">
              Verified API telemetry & historical progression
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
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-navy-800 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              {validation.is_verified && !validation.is_stale && !validation.contest_stale ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 font-bold">
                  <CheckCircle2 className="w-3 h-3" />
                  API Verified
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25 font-bold">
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
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-navy-900 text-slate-700 dark:text-slate-200 font-bold">
                +{solvedInPeriod} solved in period
              </span>
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-navy-900 text-slate-700 dark:text-slate-200 font-bold">
                {submissionsInPeriod} submissions · {activeDaysInPeriod} active days
              </span>
            </div>
          </div>
        )}

        {validation?.refresh_error && (
          <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-lg px-3 py-1.5">
            Live sync note: {validation.refresh_error} (showing verified database values)
          </div>
        )}
      </div>

      {error || data?.error ? (
        <div className="flex items-center justify-center h-48 sm:h-64 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 rounded-2xl border border-red-200 dark:border-red-800">
          <p className="text-xs sm:text-sm font-bold">{error || data?.error}</p>
        </div>
      ) : (
        <div className="space-y-4 sm:space-y-6 pb-6">

          {/* Week Comparison Summary Card */}
          <div className="relative overflow-hidden bg-gradient-to-br from-indigo-900/90 via-slate-900 to-slate-950 p-4 sm:p-6 rounded-2xl sm:rounded-3xl text-white shadow-xl sm:shadow-2xl shadow-indigo-950/50 border border-indigo-500/20 backdrop-blur-xl">
            <div className="absolute -top-24 -right-24 w-80 h-80 bg-brand-500/20 blur-3xl rounded-full pointer-events-none"></div>
            <div className="absolute -bottom-24 -left-24 w-80 h-80 bg-indigo-500/15 blur-3xl rounded-full pointer-events-none"></div>

            {loading && !data && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/60 backdrop-blur-md rounded-2xl sm:rounded-3xl">
                <Loader2 className="w-8 h-8 animate-spin text-brand-400" />
              </div>
            )}

            <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 mb-3.5 sm:mb-4">
              <div className="flex items-center space-x-2">
                <div className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></div>
                <h3 className="font-mono text-[10px] sm:text-[11px] font-black uppercase tracking-widest text-indigo-300">
                  Weekly Cadence Benchmark
                </h3>
              </div>
              <span className="text-[9px] sm:text-[10px] font-mono font-bold px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full bg-white/10 text-indigo-200 border border-white/10">
                7-Day Rolling Delta
              </span>
            </div>

            {weekComparison ? (
              <div className="relative z-10 grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4">
                {/* Solved This Week */}
                <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md flex flex-col justify-between">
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

                {/* Solved Last Week */}
                <div className="p-3 sm:p-4 rounded-xl sm:rounded-2xl bg-white/5 border border-white/10 backdrop-blur-md flex flex-col justify-between">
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

                {/* Delta Badge */}
                <div className={`col-span-2 sm:col-span-1 p-3 sm:p-4 rounded-xl sm:rounded-2xl font-black border backdrop-blur-md flex items-center justify-center sm:justify-start gap-2.5 sm:gap-3 shadow-lg ${weekComparison.diff > 0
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
                  <div className="flex sm:flex-col items-center sm:items-start gap-1.5 sm:gap-0.5">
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

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">

            {/* 1. Rating Trend (Contest-by-Contest Progression) */}
            <div className="bg-white/80 dark:bg-slate-900/70 p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-xl shadow-slate-200/50 dark:shadow-black/40 flex flex-col relative backdrop-blur-xl">
              {loading && !data && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/50 dark:bg-slate-950/50 backdrop-blur-sm rounded-3xl">
                  <Loader2 className="w-8 h-8 animate-spin text-brand-500" />
                </div>
              )}
              <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
                <div className="flex items-center space-x-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-brand-500"></div>
                  <h3 className="font-bold text-sm tracking-wide text-slate-900 dark:text-white uppercase">Rating Trend</h3>
                </div>
                <div className="flex items-center gap-2">
                  {data?.current_stats?.rating && (
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border border-indigo-500/20">
                      Current: {data.current_stats.rating}
                    </span>
                  )}
                  <span className="text-[10px] font-mono font-bold text-slate-600 dark:text-slate-300">
                    {validation?.rating_scope === 'recent_fallback'
                      ? `LAST ${ratingTrend.length} CONTESTS`
                      : 'LEETCODE CONTESTS'}
                  </span>
                </div>
              </div>
              {ratingTrend.length > 0 ? (
                <div className="flex-1 min-h-[280px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={ratingTrend} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" opacity={0.15} />
                      <XAxis
                        dataKey="short_name"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: '#64748b', fontSize: 11 }}
                        dy={8}
                        minTickGap={20}
                      />
                      <YAxis
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: '#64748b', fontSize: 11 }}
                        domain={['dataMin - 25', 'dataMax + 25']}
                        allowDecimals={false}
                      />
                      <Tooltip content={<RatingTooltip />} />
                      <Line
                        type="monotone"
                        dataKey="rating"
                        name="Contest Rating"
                        stroke="#6366f1"
                        strokeWidth={3}
                        dot={{ r: 3.5, fill: '#6366f1', strokeWidth: 2, stroke: '#ffffff' }}
                        activeDot={{ r: 6, strokeWidth: 0, fill: '#6366f1' }}
                        connectNulls
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState message="No rated LeetCode contests recorded for this student." />}
            </div>

            {/* 2. Problems Solved Trend */}
            <div className="bg-white/80 dark:bg-slate-900/70 p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-xl shadow-slate-200/50 dark:shadow-black/40 flex flex-col relative backdrop-blur-xl">
              {loading && !data && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/50 dark:bg-slate-950/50 backdrop-blur-sm rounded-2xl sm:rounded-3xl">
                  <Loader2 className="w-8 h-8 animate-spin text-brand-500" />
                </div>
              )}
              <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
                <div className="flex items-center space-x-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-emerald-500"></div>
                  <h3 className="font-bold text-xs sm:text-sm tracking-wide text-slate-900 dark:text-white uppercase">Problems Solved Trend</h3>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${solvedInPeriod > 0
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20'
                      : 'bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-navy-700'
                    }`}>
                    {solvedInPeriod > 0 ? `+${solvedInPeriod} in period` : '0 solved in period'}
                  </span>
                  <span className="text-[10px] font-mono font-bold text-slate-600 dark:text-slate-300">CUMULATIVE</span>
                </div>
              </div>
              {trendData.length > 0 ? (
                <div className="flex-1 min-h-[250px] sm:min-h-[280px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={trendData} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
                      <defs>
                        <linearGradient id="colorSolved" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" opacity={0.15} />
                      <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 11 }} dy={10} minTickGap={30} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 11 }} domain={solvedDomain} allowDecimals={false} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Area type="monotone" dataKey="total_solved" name="Total Solved" stroke="#10b981" strokeWidth={3} fillOpacity={1} fill="url(#colorSolved)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState />}
            </div>

            {/* 3. Submission Activity */}
            <div className="bg-white dark:bg-navy-950 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-navy-700 shadow-sm flex flex-col lg:col-span-2 relative">
              {loading && !data && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/50 dark:bg-navy-950/50 backdrop-blur-sm rounded-2xl">
                  <Loader2 className="w-8 h-8 animate-spin text-brand-500" />
                </div>
              )}
              <div className="flex items-center justify-between gap-2 mb-3 sm:mb-4 flex-wrap">
                <h3 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-white">Submission Activity (Submissions per Day)</h3>
                <span className="text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-500/20">
                  {submissionsInPeriod} Submissions · {activeDaysInPeriod} Active Days
                </span>
              </div>
              {activityData.length > 0 && submissionsInPeriod > 0 ? (
                <div className="flex-1 min-h-[250px] sm:min-h-[280px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={activityData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" opacity={0.2} />
                      <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 11 }} dy={10} minTickGap={30} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 11 }} allowDecimals={false} />
                      <Tooltip contentStyle={tooltipStyle} cursor={{ fill: '#334155', opacity: 0.1 }} />
                      <Bar dataKey="submissions" name="Submissions" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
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
            <div className="bg-white dark:bg-navy-950 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-navy-700 shadow-sm flex flex-col lg:col-span-2 relative">
              {loading && !data && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/50 dark:bg-navy-950/50 backdrop-blur-sm rounded-2xl">
                  <Loader2 className="w-8 h-8 animate-spin text-brand-500" />
                </div>
              )}
              <div className="flex items-center justify-between gap-2 mb-3 sm:mb-4 flex-wrap">
                <h3 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-white">Contest Performance</h3>
                {contestData.length > 0 && (
                  <span className="text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                    {validation?.contest_scope === 'recent_fallback'
                      ? `Last ${contestData.length} Contests (None in Period)`
                      : `${contestData.length} Contests in Period`}
                  </span>
                )}
              </div>
              {contestData.length > 0 ? (
                <div className="flex-1 min-h-[250px] sm:min-h-[280px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={contestData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" opacity={0.2} />
                      <XAxis dataKey="short_name" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 11 }} dy={10} />
                      <YAxis yAxisId="left" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 11 }} domain={[0, 4]} allowDecimals={false} />
                      <YAxis yAxisId="right" orientation="right" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 11 }} reversed allowDecimals={false} />
                      <Tooltip content={<ContestPerfTooltip />} />
                      <Legend wrapperStyle={{ paddingTop: '20px' }} />
                      <Bar yAxisId="left" dataKey="solved" name="Questions Solved" fill="#f59e0b" radius={[4, 4, 0, 0]} barSize={36} />
                      <Line yAxisId="right" type="monotone" dataKey="rank" name="Global Rank" stroke="#ef4444" strokeWidth={3} dot={{ r: 4 }} activeDot={{ r: 6 }} connectNulls />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState message="No contest participation recorded for this student." />}
            </div>

            {/* 5. Difficulty Progression */}
            <div className="bg-white dark:bg-navy-950 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-navy-700 shadow-sm flex flex-col relative">
              {loading && !data && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/50 dark:bg-navy-950/50 backdrop-blur-sm rounded-2xl">
                  <Loader2 className="w-8 h-8 animate-spin text-brand-500" />
                </div>
              )}
              <div className="flex items-center justify-between gap-2 mb-3 sm:mb-4 flex-wrap">
                <h3 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-white">Difficulty Progression</h3>
                <span className="text-[10px] font-mono font-bold text-slate-600 dark:text-slate-300">
                  +{validation?.easy_in_period ?? 0}E · +{validation?.medium_in_period ?? 0}M · +{validation?.hard_in_period ?? 0}H
                </span>
              </div>
              {trendData.length > 0 ? (
                <div className="flex-1 min-h-[250px] sm:min-h-[280px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={trendData} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" opacity={0.2} />
                      <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 11 }} dy={10} minTickGap={30} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontSize: 11 }} allowDecimals={false} />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend wrapperStyle={{ paddingTop: '20px' }} />
                      <Area type="monotone" dataKey="hard" stackId="1" name="Hard" stroke="#ef4444" fill="#ef4444" fillOpacity={0.6} />
                      <Area type="monotone" dataKey="medium" stackId="1" name="Medium" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.6} />
                      <Area type="monotone" dataKey="easy" stackId="1" name="Easy" stroke="#10b981" fill="#10b981" fillOpacity={0.6} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState />}
            </div>

            {/* 6. Live Profile Summary & API Validation */}
            <div className="bg-white dark:bg-navy-950 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-navy-700 shadow-sm flex flex-col relative">
              {loading && !data && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/50 dark:bg-navy-950/50 backdrop-blur-sm rounded-2xl">
                  <Loader2 className="w-8 h-8 animate-spin text-brand-500" />
                </div>
              )}
              <div className="flex items-center justify-between gap-2 mb-3 sm:mb-4">
                <h3 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-white">Live Profile Summary</h3>
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="flex-1 flex flex-col justify-center p-4 sm:p-5 bg-slate-50 dark:bg-navy-900 rounded-xl border border-slate-100 dark:border-navy-800 text-center space-y-3">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Total Verified Solved
                  </span>
                  <div className="text-3xl sm:text-4xl font-black text-slate-900 dark:text-white mt-0.5">
                    {(data?.current_stats?.total_solved ?? 0).toLocaleString()}
                  </div>
                </div>

                <div className="flex items-center gap-2 text-xs font-bold flex-wrap justify-center">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                    Easy: {data?.current_stats?.easy ?? 0}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                    Medium: {data?.current_stats?.medium ?? 0}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                    Hard: {data?.current_stats?.hard ?? 0}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/80 dark:border-navy-800 text-center">
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Active Days</div>
                    <div className="text-sm font-black text-slate-800 dark:text-white">{data?.current_stats?.active_days ?? 0}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Max Streak</div>
                    <div className="text-sm font-black text-slate-800 dark:text-white">{data?.current_stats?.max_streak ?? 0}d</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">1Y Subs</div>
                    <div className="text-sm font-black text-slate-800 dark:text-white">{(data?.current_stats?.calendar_submissions_1y ?? 0).toLocaleString()}</div>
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
