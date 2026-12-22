import React, { useState, useEffect, useMemo, useDeferredValue } from 'react';
import { Shield, Users, TrendingUp, Award, ChevronLeft, ChevronRight, ExternalLink, Calendar, Building2, RotateCcw } from 'lucide-react';
import { GlobalFilter } from '../components/GlobalFilter';
import { ModernSearchInput } from '../components/ui/ModernSearchInput';
import { LeaderboardTable, StudentData } from '../components/LeaderboardTable';
import { useStudentsQuery } from '../hooks/useStudentsQuery';
import { deriveYearLevelFromRegNo, matchesDepartment, matchesAcademicYear, matchesNameSearch } from '../utils/filterUtils';
import { useFilters } from '../context/FilterContext';
import { useGlobalData } from '../context/GlobalDataContext';
import { useDepartments } from '../contexts/DepartmentContext';

import { clearAllStudentCaches } from '../utils/rosterCache';

interface PublicLeaderboardPageProps {
  onSelectStudent?: (student: StudentData) => void;
}

const getDeptBadgeStyle = (deptCode: string) => {
  const code = (deptCode || '').toUpperCase().trim();
  if (code.includes('IOT')) {
    return 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30';
  } else if (code.includes('CS') || code.includes('CYBER')) {
    return 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30';
  } else if (code === 'IT' || code.includes('INFORMATION')) {
    return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30';
  } else if (code.includes('AIDS') || code.includes('AI')) {
    return 'bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/30';
  } else if (code.includes('AGRI')) {
    return 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30';
  } else if (code.includes('EEE')) {
    return 'bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30';
  } else if (code.includes('ECE')) {
    return 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30';
  } else if (code.includes('CSE')) {
    return 'bg-brand-500/15 text-brand-600 dark:text-brand-400 border-brand-500/30';
  } else {
    return 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30';
  }
};

export const PublicLeaderboardPage: React.FC<PublicLeaderboardPageProps> = ({ onSelectStudent }) => {
  const { data: initialStudents = [], isLoading: loading, refetch: refetchStudents } = useStudentsQuery();
  const { refreshAllData } = useGlobalData();
  // NOTE: useLiveLeaderboard() is NOT called here — the global singleton in GlobalWebSocketProvider
  // already handles all WebSocket events for the whole app.

  // Pull-to-refresh listener: clear caches, refresh global data, and refetch students
  useEffect(() => {
    const handlePull = () => {
      clearAllStudentCaches();
      refreshAllData?.(true);
      refetchStudents();
    };
    window.addEventListener('pull_to_refresh', handlePull);
    return () => window.removeEventListener('pull_to_refresh', handlePull);
  }, [refetchStudents, refreshAllData]);

  // Global Roster context + Local Filter States
  const globalStudents = initialStudents;
  const filters = useFilters();
  const { departments } = useDepartments();

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [sortBy, setSortBy] = useState<'rank' | 'easy' | 'medium' | 'hard'>('rank');

  const deferredSearchQuery = useDeferredValue(filters.searchQuery);

  // Normalize current department filter:
  // For the Public Leaderboard, 'MY_DEPARTMENTS', 'all', or 'ALL' means show all departments.
  const effectiveDepartment = useMemo(() => {
    if (!filters.department || filters.department === 'ALL' || filters.department === 'all' || filters.department === 'MY_DEPARTMENTS') {
      return 'ALL';
    }
    return filters.department;
  }, [filters.department]);

  // Filter & Sort Logic using canonical matching predicates
  const filteredAndSorted = useMemo(() => {
    let result = [...globalStudents];

    if (deferredSearchQuery && deferredSearchQuery.trim()) {
      result = result.filter((s: any) => matchesNameSearch(s, deferredSearchQuery));
    }
    if (effectiveDepartment !== 'ALL') {
      result = result.filter((s: any) => matchesDepartment(s, effectiveDepartment));
    }
    if (filters.academicYear && filters.academicYear !== 'ALL' && filters.academicYear !== 'all') {
      result = result.filter((s: any) => matchesAcademicYear(s, filters.academicYear));
    }

    if (sortBy === 'easy') {
      result.sort((a, b) => (b.stats?.easy_solved || 0) - (a.stats?.easy_solved || 0));
    } else if (sortBy === 'medium') {
      result.sort((a, b) => (b.stats?.medium_solved || 0) - (a.stats?.medium_solved || 0));
    } else if (sortBy === 'hard') {
      result.sort((a, b) => (b.stats?.hard_solved || 0) - (a.stats?.hard_solved || 0));
    } else {
      result.sort((a, b) => {
        const diffSolved = (b.stats?.total_solved || 0) - (a.stats?.total_solved || 0);
        if (diffSolved !== 0) return diffSolved;
        const diffRating = Number(b.stats?.contest_rating || 0) - Number(a.stats?.contest_rating || 0);
        if (diffRating !== 0) return diffRating;
        return String(a.reg_no || '').localeCompare(String(b.reg_no || ''));
      });
    }

    return result;
  }, [globalStudents, deferredSearchQuery, effectiveDepartment, filters.academicYear, sortBy]);

  const total = filteredAndSorted.length;
  const top3 = filteredAndSorted.slice(0, 3);
  const totalPages = Math.max(1, Math.ceil(total / limit));

  // Enforce valid page bounds when filtering changes total count
  useEffect(() => {
    if (page > totalPages) {
      setPage(1);
    }
  }, [totalPages, page]);

  // Local Pagination
  const filtered = useMemo(() => {
    const start = (page - 1) * limit;
    return filteredAndSorted.slice(start, start + limit);
  }, [filteredAndSorted, page, limit]);

  const students = globalStudents;

  const totalSolved = students.reduce((acc, s) => acc + (s.stats?.total_solved || 0), 0);
  const avgSolved = students.length ? Math.round(totalSolved / students.length) : 0;

  const MEDAL_CONFIGS = [
    { rank: 2, color: 'from-slate-500 to-slate-600', borderColor: 'border-slate-300 dark:border-slate-600', textColor: 'text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 rounded-md border border-slate-300 dark:border-slate-700', label: 'SILVER', order: 'order-1' },
    { rank: 1, color: 'from-amber-400 to-amber-500', borderColor: 'border-amber-400 dark:border-amber-500', textColor: 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/80 px-2.5 py-0.5 rounded-md border border-amber-300 dark:border-amber-800', label: 'GOLD', order: 'order-2' },
    { rank: 3, color: 'from-amber-700 to-orange-700', borderColor: 'border-orange-400 dark:border-orange-600', textColor: 'text-orange-800 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/80 px-2.5 py-0.5 rounded-md border border-orange-300 dark:border-orange-800', label: 'BRONZE', order: 'order-3' },
  ];

  return (
    <div className="space-y-6 pb-36 sm:pb-16">

      {/* HERO BANNER */}
      <div className="rounded-xl bg-[#16191F] text-white p-5 sm:p-8 border border-white/[0.08]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2.5">
            <div className="inline-flex items-center px-3 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-slate-200 text-xs font-bold">
              <span>PUBLIC LEADERBOARD</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              LeetCode Performance <span className="text-brand-400">Leaderboard</span>
            </h1>
            <p className="text-sm text-slate-300 font-medium">
              Live institutional performance rankings across academic departments
            </p>
            <div className="flex items-center space-x-2 text-xs text-slate-400 font-mono">
              <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Read-only public view for college displays and placement showcases</span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 sm:gap-3 w-full md:w-auto shrink-0">
            <div className="p-3 sm:p-4 rounded-xl bg-[#1C2028] border border-white/[0.08] text-center min-w-0 flex flex-col items-center justify-center">
              <Users className="w-4 h-4 sm:w-5 sm:h-5 text-brand-400 mx-auto mb-1" />
              <div className="text-lg sm:text-2xl font-bold text-white font-mono tracking-tight truncate w-full">{students.length}</div>
              <div className="text-xs text-slate-400 font-semibold truncate w-full mt-0.5">Students</div>
            </div>
            <div className="p-3 sm:p-4 rounded-xl bg-[#1C2028] border border-white/[0.08] text-center min-w-0 flex flex-col items-center justify-center">
              <Award className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400 mx-auto mb-1" />
              <div className="text-lg sm:text-2xl font-bold text-emerald-400 font-mono tracking-tight truncate w-full" title={totalSolved.toLocaleString()}>{totalSolved.toLocaleString()}</div>
              <div className="text-xs text-slate-400 font-semibold truncate w-full mt-0.5">Total Solved</div>
            </div>
            <div className="p-3 sm:p-4 rounded-xl bg-[#1C2028] border border-white/[0.08] text-center min-w-0 flex flex-col items-center justify-center">
              <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5 text-brand-400 mx-auto mb-1" />
              <div className="text-lg sm:text-2xl font-bold text-brand-400 font-mono tracking-tight truncate w-full">{avgSolved}</div>
              <div className="text-xs text-slate-400 font-semibold truncate w-full mt-0.5">Avg / Student</div>
            </div>
          </div>
        </div>
      </div>

      {/* TOP 3 PODIUM */}
      {top3.length >= 3 && (
        <div className="p-4 sm:p-6 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#16191F] space-y-5">
          <h2 className="text-center font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center justify-center space-x-2">
            <Award className="w-4 h-4 sm:w-5 sm:h-5 text-amber-500 shrink-0" />
            <span className="truncate tracking-wider uppercase">Institution Top 3 Rankers</span>
          </h2>

          {/* Desktop & Tablet Podium (sm and up) */}
          <div className="hidden sm:grid grid-cols-3 items-end justify-items-center max-w-2xl mx-auto gap-4">
            {MEDAL_CONFIGS.map(cfg => {
              const s = top3[cfg.rank - 1];
              if (!s) return null;
              return (
                <div
                  key={`podium-desk-${s.id}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`View profile for rank ${cfg.rank} ${s.name}`}
                  onClick={() => onSelectStudent?.(s)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectStudent?.(s);
                    }
                  }}
                  className={`${cfg.order} w-full flex flex-col items-center space-y-2.5 cursor-pointer bg-slate-50 dark:bg-[#12151A] p-4 rounded-xl border border-slate-200 dark:border-white/[0.08] hover:border-brand-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors`}
                >
                  {/* Medal Label Pill */}
                  <div className={`text-xs font-bold inline-block tracking-wider uppercase ${cfg.textColor}`}>{cfg.label}</div>

                  {/* Avatar */}
                  <div className={`w-16 h-16 rounded-xl bg-gradient-to-br ${cfg.color} flex items-center justify-center text-white font-bold text-xl border-2 ${cfg.borderColor}`}>
                    {s.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2)}
                  </div>

                  {/* Info */}
                  <div className="text-center space-y-1 w-full px-1">
                    <div className="text-sm font-bold text-slate-900 dark:text-white break-words leading-snug w-full mx-auto" title={s.name}>{s.name}</div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 font-mono font-semibold break-all">{s.reg_no}</div>
                    <div className="pt-1 flex justify-center w-full">
                      {(() => {
                        const derivedYear = deriveYearLevelFromRegNo(s.reg_no, s.year_level);
                        const deptCode = s.department?.code || s.department?.name || 'DEPT';
                        return (
                          <span className={`inline-flex justify-center items-center px-2.5 py-0.5 rounded-md text-xs font-bold border max-w-full truncate ${getDeptBadgeStyle(deptCode)}`}>
                            {deptCode} - {derivedYear} Yr
                          </span>
                        );
                      })()}
                    </div>
                    <div className="pt-1 flex justify-center w-full">
                      <span className="px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold text-xs border border-emerald-500/20 inline-block whitespace-nowrap">
                        {s.stats?.total_solved || 0} Solved
                      </span>
                    </div>
                    {s.username && (
                      <div className="pt-1">
                        <a
                          href={`https://leetcode.com/u/${s.username}/`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center space-x-1 text-xs text-brand-600 dark:text-brand-400 hover:underline font-mono max-w-full font-semibold"
                          onClick={e => e.stopPropagation()}
                        >
                          <span className="break-all">@{s.username}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      </div>
                    )}
                  </div>

                  {/* Podium Stand */}
                  <div className={`w-full max-w-[110px] rounded-lg ${cfg.rank === 1 ? 'h-12 bg-amber-500' : cfg.rank === 2 ? 'h-9 bg-slate-500' : 'h-7 bg-orange-600'} flex items-center justify-center text-white font-bold text-sm mt-1`}>
                    #{cfg.rank}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Mobile Dedicated Stacked Cards View */}
          <div className="sm:hidden space-y-2.5">
            {[1, 2, 3].map(rankNum => {
              const cfg = MEDAL_CONFIGS.find(c => c.rank === rankNum) || MEDAL_CONFIGS[0];
              const s = top3[rankNum - 1];
              if (!s) return null;
              const derivedYear = deriveYearLevelFromRegNo(s.reg_no, s.year_level);
              const deptCode = s.department?.code || s.department?.name || 'DEPT';

              return (
                <button
                  type="button"
                  key={`podium-mob-${s.id}`}
                  onClick={() => onSelectStudent?.(s)}
                  className={`w-full text-left p-3.5 rounded-xl bg-slate-50 dark:bg-[#12151A] border ${rankNum === 1
                    ? 'border-amber-400/70'
                    : rankNum === 2
                      ? 'border-slate-300 dark:border-white/[0.12]'
                      : 'border-orange-300 dark:border-orange-500/40'
                    } cursor-pointer flex items-center justify-between gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500`}
                >
                  {/* Left: Rank Badge + Avatar */}
                  <div className="flex items-center space-x-3 min-w-0">
                    <div className="relative shrink-0">
                      <div className={`w-12 h-12 rounded-xl bg-gradient-to-br ${cfg.color} flex items-center justify-center text-white font-bold text-base border ${cfg.borderColor}`}>
                        {s.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2)}
                      </div>
                      <span className={`absolute -bottom-1 -right-1 w-5 h-5 rounded-full ${rankNum === 1 ? 'bg-amber-500 text-white' : rankNum === 2 ? 'bg-slate-500 text-white' : 'bg-orange-600 text-white'} text-xs font-bold flex items-center justify-center border border-white dark:border-slate-900`}>
                        {rankNum}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`text-xs font-bold px-2 py-0.5 rounded uppercase ${cfg.textColor}`}>
                          {cfg.label}
                        </span>
                        <span className={`px-2 py-0.5 rounded text-xs font-bold border ${getDeptBadgeStyle(deptCode)}`}>
                          {deptCode} - {derivedYear} Yr
                        </span>
                      </div>
                      <div className="font-bold text-sm text-slate-900 dark:text-white break-words leading-snug mt-0.5" title={s.name}>
                        {s.name}
                      </div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 font-semibold break-all">
                        {s.reg_no}
                      </div>
                    </div>
                  </div>

                  {/* Right: Solved Count & LeetCode Handle */}
                  <div className="text-right shrink-0 flex flex-col items-end justify-center">
                    <span className="text-base font-bold text-emerald-700 dark:text-emerald-400 font-mono tracking-tight bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-lg border border-emerald-200 dark:border-emerald-800">
                      {s.stats?.total_solved || 0}
                    </span>
                    <span className="text-xs font-semibold uppercase text-slate-500 dark:text-slate-400 mt-0.5">
                      Solved
                    </span>
                    {s.username && (
                      <span className="text-xs font-mono font-semibold text-brand-600 dark:text-brand-400 break-all block mt-0.5">
                        @{s.username}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* FILTER & SEARCH BAR */}
      <div className="p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center gap-3">
          {/* Search */}
          <div className="flex-1 w-full min-w-0">
            <ModernSearchInput
              placeholder="Search name, reg no..."
              value={filters.searchQuery}
              onChange={val => filters.setSearchQuery(val)}
              onSelectStudent={onSelectStudent}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:flex md:items-center gap-3">
            {/* Year Filter */}
            <GlobalFilter
              value={filters.academicYear}
              onChange={val => filters.setAcademicYear(val)}
              icon={<Calendar className="w-5 h-5" />}
              dropdownWidth="w-56"
              options={[
                { value: 'ALL', label: 'All Years', pillText: 'ALL' },
                { value: '1', label: '1st Year', pillText: '1ST' },
                { value: '2', label: '2nd Year', pillText: '2ND' },
                { value: '3', label: '3rd Year', pillText: '3RD' },
                { value: '4', label: '4th Year', pillText: '4TH' }
              ]}
            />

            {/* Dept Filter */}
            <GlobalFilter
              value={effectiveDepartment}
              onChange={val => filters.setDepartment(val)}
              icon={<Building2 className="w-5 h-5" />}
              dropdownWidth="w-72"
              options={[
                { value: 'ALL', label: 'All Departments', pillText: 'ALL' },
                ...departments.map(d => ({
                  value: d.code,
                  label: d.name,
                  pillText: d.pillText || (d.code === 'CSE(CS)' ? 'CSE(CS)' : d.code === 'CSE(IOT)' ? 'CSE(IOT)' : d.code)
                }))
              ]}
            />
          </div>

          {/* Sort By Tabs */}
          <div className="flex items-center space-x-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto max-w-full custom-scrollbar shrink-0">
            {(['rank', 'easy', 'medium', 'hard'] as const).map(s => {
              const isActive = sortBy === s;
              const label = s === 'rank' ? 'Overall Rank' : `Most ${s.charAt(0).toUpperCase() + s.slice(1)}`;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSortBy(s)}
                  className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center ${isActive
                    ? 'bg-brand-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-semibold">
          <span className="min-w-0 break-words">
            Showing {filtered.length} of {total} {total === 1 ? 'student' : 'students'} {total !== students.length ? `(filtered from ${students.length} total)` : ''}
          </span>
          {(effectiveDepartment !== 'ALL' || (filters.academicYear && filters.academicYear !== 'ALL') || filters.searchQuery) && (
            <button
              type="button"
              onClick={() => {
                filters.setDepartment('ALL');
                filters.setAcademicYear('ALL');
                filters.setSearchQuery('');
              }}
              className="shrink-0 text-brand-600 hover:text-brand-700 dark:text-brand-400 text-xs font-semibold hover:underline cursor-pointer flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          )}
        </div>
      </div>

      {/* FULL LEADERBOARD TABLE */}
      {loading && students.length === 0 ? (
        <div className="p-10 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
          <div className="w-8 h-8 border-2 border-brand-500/30 border-t-brand-600 rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">Loading public leaderboard rankings...</p>
        </div>
      ) : (
        <>
          <LeaderboardTable students={filtered} onSelectStudent={onSelectStudent} />

          {/* Pagination Controls */}
          {total > 0 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                <label htmlFor="pubLbLimit">Rows per page:</label>
                <select
                  id="pubLbLimit"
                  value={limit}
                  onChange={(e) => {
                    setLimit(Number(e.target.value));
                    setPage(1);
                  }}
                  className="h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                  <option value={250}>250</option>
                </select>
                <span>Page {page} of {totalPages}</span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="h-9 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                  className="h-9 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span>Next</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

    </div>
  );
};
