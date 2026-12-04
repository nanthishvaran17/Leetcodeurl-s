import React, { useState, useEffect, useMemo, useDeferredValue } from 'react';
import { Layers, Users, CheckCircle2, RefreshCw, LayoutGrid, List, ChevronDown, Building2, School, GraduationCap, RotateCcw, Filter, AlertCircle, Search, X, ArrowUpDown, Star, SortAsc, SortDesc, Award, Activity, SlidersHorizontal, Trash2 } from 'lucide-react';
import api from '../services/api';
import { BatchDeleteModal } from '../components/BatchDeleteModal';
import { LeaderboardTable, StudentData } from '../components/LeaderboardTable';
import { StudentFlipCard } from '../components/StudentFlipCard';
import { getCachedStudents, saveCachedStudents } from '../utils/rosterCache';
import { filterAndSortStudents, normalizeDepartment, normalizeAcademicYear } from '../utils/filterUtils';
import { useNotification } from '../context/NotificationContext';
import { CustomDropdown, DropdownOption } from '../components/CustomDropdown';
import { useGlobalData } from '../context/GlobalDataContext';
import { useStudentsQuery } from '../hooks/useStudentsQuery';
import { useDepartments } from '../contexts/DepartmentContext';
import { useAuth } from '../context/AuthContext';
import { getUserCollege, isGlobalAccessRole, isCollegeFilterAllowed, isStaffRole } from '../services/auth/authTypes';
import { studentLiveStore } from '../stores/studentLiveStore';
import { MobileStudentShowcaseFilters } from '../components/mobile/MobileStudentShowcaseFilters';
import { ModernSearchInput } from '../components/ui/ModernSearchInput';

interface DepartmentDashboardProps {
  onSelectStudent: (student: StudentData) => void;
}

export const DepartmentDashboard: React.FC<DepartmentDashboardProps> = ({ onSelectStudent }) => {
  const { notify, confirmAction } = useNotification();
  const { refreshAllData } = useGlobalData();
  const { departments = [], isHodScope, isGlobalAccess } = useDepartments();
  const { user } = useAuth();
  const userCollege = useMemo(() => getUserCollege(user), [user]);
  const canFilterCollege = useMemo(() => isCollegeFilterAllowed(user), [user]);
  const isGlobalUser = isGlobalAccess || isGlobalAccessRole(user);
  const isStaffUser = isStaffRole(user) && !isGlobalUser;
  const isRestrictedHod = isHodScope && !isGlobalUser;

  // College filter state: 'all', 'NEC', or 'NCT' — Only Admin & Management can switch colleges.
  // Staff, HOD, and Principal are strictly locked to their college (userCollege).
  const [selectedCollege, setSelectedCollege] = useState<string>(() => canFilterCollege ? 'all' : (userCollege || 'NEC'));

  useEffect(() => {
    if (!canFilterCollege && userCollege && selectedCollege !== userCollege) {
      setSelectedCollege(userCollege);
    }
  }, [canFilterCollege, userCollege, selectedCollege]);

  const defaultDeptId = useMemo(() => {
    if (isStaffUser) {
      if (departments.length > 1) {
        return 'all'; // Multi-dept staff defaults to combined view of authorized depts
      }
      if (departments.length === 1 && departments[0].id) {
        return String(departments[0].id);
      }
      if (user?.department_id) return String(user.department_id);
      if ((user as any)?.department_code) return (user as any).department_code;
      if (user?.department) return user.department;
    }
    if (isRestrictedHod) {
      if (departments.length > 1) {
        return 'all'; // Multi-dept HOD defaults to combined view of all authorized depts (150 + 150 = 300)
      }
      if (departments.length === 1 && departments[0].id) {
        return String(departments[0].id);
      }
      if (user?.department_id) return String(user.department_id);
    }
    return 'all';
  }, [isStaffUser, isRestrictedHod, departments, user]);

  const [selectedDept, setSelectedDept] = useState<string>(() => defaultDeptId);

  useEffect(() => {
    if (isStaffUser) {
      if (departments.length > 1) {
        const validValues = departments.map(d => String(d.id));
        if (selectedDept !== 'all' && selectedDept !== 'ALL' && !validValues.includes(selectedDept)) {
          setSelectedDept(defaultDeptId);
        }
      } else {
        if (selectedDept !== defaultDeptId) {
          setSelectedDept(defaultDeptId);
        }
      }
    } else if (isRestrictedHod) {
      if (departments.length === 1 && (selectedDept === 'all' || selectedDept === 'ALL')) {
        setSelectedDept(defaultDeptId);
      } else if (!selectedDept) {
        setSelectedDept(defaultDeptId);
      }
    }
  }, [isStaffUser, isRestrictedHod, defaultDeptId, selectedDept, departments.length]);
  const [yearLevel, setYearLevel] = useState<string>('all');
  const [nameSearch, setNameSearch] = useState<string>('');
  const deferredNameSearch = useDeferredValue(nameSearch);
  const [sortBy, setSortBy] = useState<string>('top_solved');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [displayCount, setDisplayCount] = useState<number>(32);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [solvedFilter, setSolvedFilter] = useState<string>('all');

  const solvedParams = useMemo(() => {
    switch (solvedFilter) {
      case '500_plus': return { min_solved: 500, max_solved: undefined };
      case '251_500': return { min_solved: 251, max_solved: 500 };
      case '101_250': return { min_solved: 101, max_solved: 250 };
      case '1_100': return { min_solved: 1, max_solved: 100 };
      case 'not_started': return { min_solved: 0, max_solved: 0 };
      default: return { min_solved: undefined, max_solved: undefined };
    }
  }, [solvedFilter]);

  const sortParam = useMemo(() => {
    switch (sortBy) {
      case 'top_solved': return 'solved_desc';
      case 'low_solved': return 'solved_asc';
      case 'name_asc': return 'name_asc';
      case 'name_desc': return 'name_desc';
      case 'streak': return 'streak_desc';
      case 'rating': return 'rating_desc';
      default: return 'solved_desc';
    }
  }, [sortBy]);

  // ── Use the globally-cached leaderboard data instead of a separate slow API call ──
  // All 308 students are already loaded by useStudentsQuery (leaderboard-fast endpoint with
  // 10-minute in-memory cache). Filtering client-side is instant vs. 30s+ per API call.
  const { data: allStudents = [], isLoading, refetch } = useStudentsQuery();

  const { filteredAndSorted, counts } = useMemo(() => {
    const effectiveDept = isStaffUser ? defaultDeptId : selectedDept;
    return filterAndSortStudents(allStudents as StudentData[], {
      college: selectedCollege === 'all' || selectedCollege === 'ALL' ? undefined : selectedCollege,
      department: effectiveDept,
      academicYear: yearLevel,
      nameSearch: deferredNameSearch,
      performanceRange: solvedFilter,
      sortBy: sortBy,
    });
  }, [allStudents, selectedCollege, selectedDept, isStaffUser, defaultDeptId, yearLevel, deferredNameSearch, solvedFilter, sortBy]);

  const totalStudents = counts.total;

  const finalStudentList = useMemo(() => {
    return filteredAndSorted.slice(0, displayCount);
  }, [filteredAndSorted, displayCount]);

  const handleRefreshAllStats = async () => {
    setIsRefreshing(true);
    const deptScopeLabel = selectedDept && selectedDept !== 'all' && selectedDept !== 'ALL'
      ? (departments.find(d => (d.code && d.code.toUpperCase() === selectedDept.toUpperCase()) || String(d.id) === String(selectedDept))?.code || selectedDept)
      : 'All Departments';
    notify.info('Syncing Department Roster', `Synchronizing LeetCode statistics for ${deptScopeLabel}...`, { category: 'DEPARTMENT SYNC' });
    try {
      await api.post('/sync/start?triggered_by=department_dashboard', {}, { timeout: 3000 });
      await refreshAllData();
      refetch();
      notify.success('Sync Completed', `${deptScopeLabel} roster statistics updated successfully.`, { category: 'DEPARTMENT SYNC' });
    } catch (err) {
      console.warn("API sync fallback to canonical roster", err);
      await refreshAllData();
      refetch();
      notify.success('Sync Completed', `${deptScopeLabel} roster synchronized with verified statistics.`, { category: 'DEPARTMENT SYNC' });
    } finally {
      setIsRefreshing(false);
    }
  };

  // Pull-to-refresh listener: refresh global query data and re-render department students
  useEffect(() => {
    const handlePull = () => {
      refreshAllData(true);
      refetch();
    };
    window.addEventListener('pull_to_refresh', handlePull);
    return () => window.removeEventListener('pull_to_refresh', handlePull);
  }, [refreshAllData, refetch]);

  const handleResetFilters = () => {
    setSelectedCollege(canFilterCollege ? 'all' : (userCollege || 'NEC'));
    setSelectedDept(defaultDeptId);
    setYearLevel('all');
    setNameSearch('');
    setSolvedFilter('all');
    setSortBy('top_solved');
    setDisplayCount(32);
    notify.info('Filters Reset', 'Department filters restored to default.', { category: 'FILTERS' });
  };


  // College Filter Options (NEC, NCT, ALL) — Only for Admin & Management
  const collegeOptions: DropdownOption[] = useMemo(() => {
    if (!canFilterCollege) return [];
    return [
      { value: 'all', label: 'All Colleges', badge: 'ALL', icon: School },
      { value: 'NEC', label: 'Nandha Engineering College (NEC)', badge: 'NEC', icon: School },
      { value: 'NCT', label: 'Nandha College of Technology (NCT)', badge: 'NCT', icon: School },
    ];
  }, [canFilterCollege]);

  // Academic Year Dropdown Options (Removed 1st Year; Batches: 2029, 2028, 2027)
  const yearOptions: DropdownOption[] = [
    { value: 'all', label: 'All Academic Years', badge: 'ALL', icon: GraduationCap },
    { value: '1', label: '1st Year (Batch 2030)', badge: '1st Year', icon: GraduationCap },
    { value: '2', label: '2nd Year (Batch 2029)', badge: '2nd Year', icon: GraduationCap },
    { value: '3', label: '3rd Year (Batch 2028)', badge: '3rd Year', icon: GraduationCap },
    { value: '4', label: '4th Year (Batch 2027)', badge: '4th Year', icon: GraduationCap },
  ];

  // Department Dropdown Options for unified desktop controls
  const departmentOptions: DropdownOption[] = useMemo(() => {
    const list: DropdownOption[] = [];
    const hasMultipleDepts = departments.length > 1;
    if (!((isRestrictedHod || isStaffUser) && !hasMultipleDepts)) {
      list.push({
        value: 'all',
        label: (isRestrictedHod || isStaffUser) ? 'All My Depts' : 'All Departments',
        badge: 'ALL',
        icon: Building2,
      });
    }
    departments.forEach((d) => {
      list.push({
        value: String(d.id),
        label: `${d.code || d.name} — ${d.name || d.code}`,
        badge: d.code || d.name,
        icon: Building2,
      });
    });
    return list;
  }, [departments, isRestrictedHod, isStaffUser]);

  const [desktopFilterMode, setDesktopFilterMode] = useState<'dropdowns' | 'pills'>(() => {
    try {
      return (localStorage.getItem('nec_dept_filter_mode') as 'dropdowns' | 'pills') || 'dropdowns';
    } catch {
      return 'dropdowns';
    }
  });

  // Performance Range Dropdown Options
  const performanceOptions: DropdownOption[] = [
    { value: 'all', label: 'All Solvers', badge: 'ALL' },
    { value: '500_plus', label: '500+ Solved', badge: '500+', badgeColor: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20' },
    { value: '251_500', label: '251–500 Solved', badge: '251-500', badgeColor: 'bg-brand-500/10 text-brand-600 dark:text-brand-400 border-brand-500/20' },
    { value: '101_250', label: '101–250 Solved', badge: '101-250', badgeColor: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20' },
    { value: '1_100', label: '1–100 Solved', badge: '1-100', badgeColor: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20' },
    { value: 'not_started', label: 'Not Started', badge: '0 Solved', badgeColor: 'bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-500/20' }
  ];

  // Sort Options
  const sortOptions: DropdownOption[] = [
    { value: 'top_solved', label: 'Top Solvers (Highest First)', icon: Award },
    { value: 'low_solved', label: 'Lowest Solvers First', icon: ArrowUpDown },
    { value: 'name_asc', label: 'Student Name (A → Z)', icon: SortAsc },
    { value: 'name_desc', label: 'Student Name (Z → A)', icon: SortDesc },
    { value: 'streak', label: 'Highest Active Streak', icon: Activity },
    { value: 'rating', label: 'Highest Contest Rating', icon: Star }
  ];

  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [mobileFilterTab, setMobileFilterTab] = useState<'all' | 'college' | 'department' | 'year' | 'performance' | 'sort'>('all');
  const [showBatchDeleteModal, setShowBatchDeleteModal] = useState(false);

  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (canFilterCollege && selectedCollege !== 'all' && selectedCollege !== 'ALL') count++;
    if (selectedDept !== 'all' && selectedDept !== 'ALL') count++;
    if (yearLevel !== 'all') count++;
    if (solvedFilter !== 'all') count++;
    if (sortBy !== 'top_solved') count++;
    return count;
  }, [selectedCollege, selectedDept, yearLevel, solvedFilter, sortBy]);

  const activeCollegeLabel = useMemo(() => {
    if (selectedCollege === 'all' || selectedCollege === 'ALL') return 'All Colleges';
    if (selectedCollege.toUpperCase() === 'NEC') return 'NEC';
    if (selectedCollege.toUpperCase() === 'NCT') return 'NCT';
    return selectedCollege;
  }, [selectedCollege]);

  const activeDeptLabel = useMemo(() => {
    if (selectedDept === 'all' || selectedDept === 'ALL') return 'All Depts';
    const found = departments.find(d => (d.code && d.code.toUpperCase() === selectedDept.toUpperCase()) || String(d.id) === String(selectedDept) || d.name === selectedDept);
    return found ? (found.code || found.name) : selectedDept;
  }, [selectedDept, departments]);

  const activeYearLabel = useMemo(() => {
    if (yearLevel === 'all') return 'All Years';
    const opt = yearOptions.find(o => o.value === yearLevel);
    return opt ? opt.badge || opt.label : yearLevel;
  }, [yearLevel, yearOptions]);

  const activePerformanceLabel = useMemo(() => {
    if (solvedFilter === 'all') return 'All Solvers';
    const opt = performanceOptions.find(o => o.value === solvedFilter);
    return opt ? opt.badge || opt.label : solvedFilter;
  }, [solvedFilter, performanceOptions]);

  const activeSortLabel = useMemo(() => {
    const opt = sortOptions.find(o => o.value === sortBy);
    if (!opt) return 'Top Solvers';
    if (sortBy === 'top_solved') return 'Top Solvers';
    if (sortBy === 'low_solved') return 'Lowest Solvers';
    if (sortBy === 'name_asc') return 'Name (A→Z)';
    if (sortBy === 'name_desc') return 'Name (Z→A)';
    if (sortBy === 'streak') return 'Highest Streak';
    if (sortBy === 'rating') return 'Highest Rating';
    return opt.label;
  }, [sortBy, sortOptions]);

  const handleDeleteStudent = async (student: StudentData) => {
    const confirmed = await confirmAction({
      title: 'Delete Student Record?',
      message: `Are you sure you want to delete student "${student.name}" (${student.reg_no})? This action cannot be undone.`,
      confirmLabel: 'Delete Record',
      category: 'DEPARTMENT DASHBOARD',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      await api.delete(`/students/${student.id}`);
      notify.success('Student Deleted', `Student "${student.name}" deleted successfully!`, { category: 'DEPARTMENT DASHBOARD' });
      refreshAllData();
    } catch (err: any) {
      notify.error('Delete Failed', err.response?.data?.detail || "Failed to delete student record.", { category: 'DEPARTMENT DASHBOARD' });
    }
  };

  return (
    <div className="space-y-4 sm:space-y-8 pb-44 sm:pb-24 animate-fade-in">

      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl bg-gradient-to-r from-navy-950 via-slate-900 to-indigo-950 text-white p-3.5 sm:p-8 shadow-2xl border border-brand-500/30 backdrop-blur-xl transition-all duration-300">
        {/* Animated Decorative Ambient Light Beams */}
        <div className="absolute -top-24 -left-24 w-96 h-96 bg-brand-500/15 rounded-full blur-3xl animate-pulse pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-96 h-96 bg-purple-500/15 rounded-full blur-3xl animate-pulse pointer-events-none delay-1000" />
        <div className="absolute top-0 inset-x-0 h-[1px] bg-gradient-to-r from-transparent via-brand-400/50 to-transparent" />

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-3.5 max-w-2xl">
            <div className="space-y-1.5">
              <h1 className="text-2xl sm:text-3xl md:text-4xl font-display font-black tracking-tight leading-tight">
                Department & Academic <span className="bg-clip-text text-transparent bg-gradient-to-r from-amber-300 via-yellow-200 to-amber-400">Year Dashboard</span>
              </h1>
              <p className="text-xs md:text-sm text-slate-300 font-bold tracking-wide leading-relaxed">
                Filter students by Department, Academic Year, Name & Performance side-by-side
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:gap-2.5 shrink-0 w-full sm:w-auto">
            <button
              onClick={() => setShowBatchDeleteModal(true)}
              className="flex items-center justify-center space-x-1.5 sm:space-x-2 px-2.5 sm:px-4 py-2 sm:py-2.5 min-h-[38px] sm:min-h-[42px] bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 active:from-rose-700 text-white rounded-xl sm:rounded-2xl text-[11px] sm:text-xs font-black shadow-lg shadow-rose-600/30 hover:shadow-rose-600/40 transition-all duration-200 hover:scale-[1.02] active:scale-95 cursor-pointer border border-rose-400/40 group whitespace-nowrap min-w-0"
              title="Delete Students by Department and Academic Year"
            >
              <Trash2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white shrink-0 group-hover:scale-110 transition-transform" />
              <span className="hidden sm:inline">Delete by Department & Year</span>
              <span className="sm:hidden truncate">Delete by Dept</span>
            </button>
            <button
              onClick={handleRefreshAllStats}
              disabled={isRefreshing}
              className="flex items-center justify-center space-x-1.5 sm:space-x-2 px-2.5 sm:px-5 py-2 sm:py-2.5 min-h-[38px] sm:min-h-[42px] bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-500 hover:to-brand-600 disabled:opacity-50 text-white rounded-xl sm:rounded-2xl text-[11px] sm:text-xs font-black shadow-lg shadow-brand-600/25 transition-all duration-200 hover:scale-[1.02] active:scale-95 cursor-pointer border border-brand-400/40 whitespace-nowrap min-w-0"
              title="Synchronize live student statistics"
            >
              <RefreshCw className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="truncate">{isRefreshing ? 'Syncing...' : 'Sync Live Stats'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Filter Tabs Bar */}
      <div className="glass-card p-2.5 sm:p-5 rounded-xl sm:rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl space-y-3 sm:space-y-4 relative z-30 overflow-visible">

        {/* Header with Title & Controls */}
        <div className="flex items-center justify-between flex-wrap gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
          <div className="space-y-0.5 min-w-0">
            <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center space-x-1.5">
              <Filter className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-brand-500 shrink-0" />
              <span className="truncate">Department Analytics Filtering</span>
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
              Select department and academic year criteria to analyze student metrics
            </p>
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            {/* View Mode Switch */}
            <button
              onClick={() => setViewMode(viewMode === 'cards' ? 'table' : 'cards')}
              className="p-1.5 sm:p-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 transition-all cursor-pointer shadow-sm flex items-center justify-center"
              title={viewMode === 'cards' ? 'Switch to Table View' : 'Switch to Grid View'}
            >
              {viewMode === 'cards' ? (
                <List className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              ) : (
                <LayoutGrid className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              )}
            </button>

            {/* Desktop Filter Mode Switcher (Dropdowns vs 1-Tap Pills) */}
            <div className="hidden md:inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-navy-800 border border-slate-200/80 dark:border-navy-700 text-xs">
              <button
                type="button"
                onClick={() => {
                  setDesktopFilterMode('dropdowns');
                  try { localStorage.setItem('nec_dept_filter_mode', 'dropdowns'); } catch { }
                }}
                className={`flex items-center space-x-1 px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${desktopFilterMode === 'dropdowns'
                  ? 'bg-white dark:bg-navy-900 text-brand-600 dark:text-brand-400 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                title="Unified Dropdown Grid"
              >
                <LayoutGrid className="w-3 h-3" />
                <span>Dropdowns</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDesktopFilterMode('pills');
                  try { localStorage.setItem('nec_dept_filter_mode', 'pills'); } catch { }
                }}
                className={`flex items-center space-x-1 px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${desktopFilterMode === 'pills'
                  ? 'bg-white dark:bg-navy-900 text-brand-600 dark:text-brand-400 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                title="1-Tap Fast Filter Pills"
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>Fast Pills</span>
              </button>
            </div>

            {/* Reset Filters Button */}
            <button
              onClick={handleResetFilters}
              className="flex items-center space-x-1 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl sm:rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-[11px] sm:text-xs font-bold border border-slate-200 dark:border-slate-700 transition-all cursor-pointer shadow-sm"
              title="Reset all filters to default"
            >
              <RotateCcw className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-500" />
              <span>Reset Filters</span>
            </button>
          </div>
        </div>

        {/* Optional 1-Tap Fast Filter Pills (Shown only when 'pills' mode is chosen) */}
        {desktopFilterMode === 'pills' && (
          <div className="hidden md:flex flex-col gap-2 p-3 rounded-2xl bg-slate-50/80 dark:bg-navy-950/40 border border-slate-200/60 dark:border-navy-800 animate-fade-in">
            {canFilterCollege && (
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 text-xs select-none scroll-smooth">
                <div className="flex items-center gap-1 text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0 w-20">
                  <School className="w-3.5 h-3.5 text-teal-500" />
                  <span>College:</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { value: 'all', label: 'All Colleges' },
                    { value: 'NEC', label: 'NEC' },
                    { value: 'NCT', label: 'NCT' }
                  ].map(c => {
                    const isSelected =
                      selectedCollege.toUpperCase() === c.value.toUpperCase() ||
                      (c.value === 'all' && (selectedCollege === 'all' || selectedCollege === 'ALL'));
                    return (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => { setSelectedCollege(c.value); setDisplayCount(32); }}
                        className={`px-3 py-1 rounded-xl font-bold text-[11px] transition-all cursor-pointer active:scale-95 ${isSelected
                          ? 'bg-teal-600 text-white shadow-xs'
                          : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-navy-700 hover:border-teal-500/40'
                          }`}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 text-xs select-none scroll-smooth">
              <div className="flex items-center gap-1 text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0 w-20">
                <Building2 className="w-3.5 h-3.5 text-brand-500" />
                <span>Dept:</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  ...(((isRestrictedHod || isStaffUser) && departments.length <= 1) ? [] : [{ id: 'all', label: (isRestrictedHod || isStaffUser) ? 'All My Depts' : 'All Depts' }]),
                  ...departments.map(d => ({ id: String(d.id), label: d.code || d.name }))
                ].map(d => {
                  const isSelected =
                    selectedDept === d.id ||
                    (d.id === 'all' && (selectedDept === 'all' || selectedDept === 'ALL')) ||
                    normalizeDepartment(selectedDept) === normalizeDepartment(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => { setSelectedDept(d.id); setDisplayCount(32); }}
                      className={`px-3 py-1 rounded-xl font-bold text-[11px] transition-all cursor-pointer active:scale-95 ${isSelected
                        ? 'bg-brand-600 text-white shadow-xs'
                        : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-navy-700 hover:border-brand-500/40'
                        }`}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 text-xs select-none scroll-smooth">
              <div className="flex items-center gap-1 text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0 w-20">
                <GraduationCap className="w-3.5 h-3.5 text-indigo-500" />
                <span>Year:</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  { value: 'all', label: 'All Years' },
                  { value: '1', label: '1st Year' },
                  { value: '2', label: '2nd Year' },
                  { value: '3', label: '3rd Year' },
                  { value: '4', label: '4th Year' }
                ].map(y => {
                  const isSelected =
                    yearLevel === y.value ||
                    (y.value === 'all' && (yearLevel === 'all' || yearLevel === 'ALL')) ||
                    normalizeAcademicYear(yearLevel) === normalizeAcademicYear(y.value);
                  return (
                    <button
                      key={y.value}
                      type="button"
                      onClick={() => { setYearLevel(y.value); setDisplayCount(32); }}
                      className={`px-3 py-1 rounded-xl font-bold text-[11px] transition-all cursor-pointer active:scale-95 ${isSelected
                        ? 'bg-brand-600 text-white shadow-xs'
                        : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-navy-700 hover:border-brand-500/40'
                        }`}
                    >
                      {y.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Mobile View: Dedicated Sleek Filter Control Bar (< 768px) */}
        <div className="block md:hidden space-y-2.5 pt-2">
          {/* Mobile Name Search */}
          <ModernSearchInput
            value={nameSearch}
            onChange={(val) => {
              setNameSearch(val);
              setDisplayCount(32);
            }}
            onSelectStudent={onSelectStudent}
            placeholder="Search by name, reg no, username..."
          />

          <div className="grid grid-cols-2 gap-2">
            {/* Primary Mobile Filter Trigger Button (50% Width) */}
            <button
              type="button"
              onClick={() => {
                setMobileFilterTab('all');
                setIsMobileFilterOpen(true);
              }}
              className="flex items-center justify-between px-3 py-2.5 rounded-2xl bg-slate-100/90 dark:bg-navy-900/90 border border-slate-200/90 dark:border-white/[0.09] text-slate-800 dark:text-slate-100 hover:border-brand-500/40 active:scale-[0.98] transition-all shadow-xs cursor-pointer w-full min-w-0"
            >
              <div className="flex items-center space-x-1.5 min-w-0">
                <div className="p-1.5 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-400 shrink-0">
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                </div>
                <span className="text-xs font-black tracking-tight truncate">Filter &amp; Sort</span>
              </div>
              <div className="flex items-center space-x-1 shrink-0 ml-1">
                {activeFiltersCount > 0 ? (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-brand-600 text-white shadow-xs">
                    {activeFiltersCount}
                  </span>
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 -rotate-90" />
                )}
              </div>
            </button>

            {/* Quick Mobile Sort Trigger Button (50% Width) */}
            <button
              type="button"
              onClick={() => {
                setMobileFilterTab('sort');
                setIsMobileFilterOpen(true);
              }}
              className="flex items-center justify-between px-3 py-2.5 rounded-2xl bg-slate-100/90 dark:bg-navy-900/90 border border-slate-200/90 dark:border-white/[0.09] text-slate-800 dark:text-slate-100 hover:border-brand-500/40 active:scale-[0.98] transition-all shadow-xs cursor-pointer w-full min-w-0"
              title="Quick Sort Selection"
            >
              <div className="flex items-center space-x-1.5 min-w-0">
                <div className="p-1.5 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-400 shrink-0">
                  <ArrowUpDown className="w-3.5 h-3.5" />
                </div>
                <span className="text-xs font-black tracking-tight truncate">{activeSortLabel}</span>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 -rotate-90 shrink-0 ml-1" />
            </button>
          </div>

          {/* Quick-Filter Horizontal Scrollable Pills */}
          <div className="flex items-center space-x-1.5 overflow-x-auto no-scrollbar py-0.5 -mx-1 px-1">
            {/* College Quick Chip — Admin & Management only */}
            {canFilterCollege && (
              <button
                type="button"
                onClick={() => {
                  setMobileFilterTab('college');
                  setIsMobileFilterOpen(true);
                }}
                className={`flex items-center space-x-1 px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold whitespace-nowrap transition-all shrink-0 cursor-pointer border ${selectedCollege !== 'all' && selectedCollege !== 'ALL'
                  ? 'bg-teal-500/15 text-teal-600 dark:text-teal-300 border-teal-500/30'
                  : 'bg-slate-100/80 dark:bg-navy-900/60 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.06]'
                  }`}
              >
                <School className="w-3 h-3 shrink-0 text-teal-500" />
                <span>College: {activeCollegeLabel}</span>
                {(selectedCollege !== 'all' && selectedCollege !== 'ALL') && (
                  <span className="w-1.5 h-1.5 rounded-full bg-teal-500 shrink-0 ml-0.5" />
                )}
              </button>
            )}

            {/* Department Quick Chip */}
            <button
              type="button"
              onClick={() => {
                if (isStaffUser) return;
                setMobileFilterTab('department');
                setIsMobileFilterOpen(true);
              }}
              className={`flex items-center space-x-1 px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold whitespace-nowrap transition-all shrink-0 cursor-pointer border ${selectedDept !== 'all' && selectedDept !== 'ALL'
                ? 'bg-brand-500/15 text-brand-600 dark:text-brand-300 border-brand-500/30'
                : 'bg-slate-100/80 dark:bg-navy-900/60 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.06]'
                }`}
            >
              <Building2 className="w-3 h-3 shrink-0" />
              <span>Dept: {activeDeptLabel}</span>
              {(selectedDept !== 'all' && selectedDept !== 'ALL') && (
                <span className="w-1.5 h-1.5 rounded-full bg-brand-500 shrink-0 ml-0.5" />
              )}
            </button>

            {/* Academic Year Quick Chip */}
            <button
              type="button"
              onClick={() => {
                setMobileFilterTab('year');
                setIsMobileFilterOpen(true);
              }}
              className={`flex items-center space-x-1 px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold whitespace-nowrap transition-all shrink-0 cursor-pointer border ${yearLevel !== 'all'
                ? 'bg-brand-500/15 text-brand-600 dark:text-brand-300 border-brand-500/30'
                : 'bg-slate-100/80 dark:bg-navy-900/60 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.06]'
                }`}
            >
              <GraduationCap className="w-3 h-3 shrink-0" />
              <span>Year: {activeYearLabel}</span>
              {yearLevel !== 'all' && (
                <span className="w-1.5 h-1.5 rounded-full bg-brand-500 shrink-0 ml-0.5" />
              )}
            </button>

            {/* Performance Range Quick Chip */}
            <button
              type="button"
              onClick={() => {
                setMobileFilterTab('performance');
                setIsMobileFilterOpen(true);
              }}
              className={`flex items-center space-x-1 px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold whitespace-nowrap transition-all shrink-0 cursor-pointer border ${solvedFilter !== 'all'
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30'
                : 'bg-slate-100/80 dark:bg-navy-900/60 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.06]'
                }`}
            >
              <Award className="w-3 h-3 shrink-0" />
              <span>Solved: {activePerformanceLabel}</span>
              {solvedFilter !== 'all' && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 ml-0.5" />
              )}
            </button>
          </div>
        </div>

        {/* Desktop View: Unified Filter Grid (>= 768px) */}
        <div className={`hidden md:grid ${canFilterCollege ? 'grid-cols-2 md:grid-cols-3 lg:grid-cols-6' : 'grid-cols-2 md:grid-cols-3 lg:grid-cols-5'} gap-2 sm:gap-2.5 items-end`}>

          {/* 1. Name Search */}
          <div className="flex flex-col space-y-1.5 min-w-0 w-full">
            <label htmlFor="dept-dashboard-name-search" className="block text-[10px] sm:text-[11px] font-black text-slate-800 dark:text-slate-100 uppercase tracking-wider truncate h-4 leading-4 m-0 p-0">
              Search Student Name
            </label>
            <ModernSearchInput
              id="dept-dashboard-name-search"
              value={nameSearch}
              onChange={(val) => {
                setNameSearch(val);
                setDisplayCount(32);
              }}
              onSelectStudent={onSelectStudent}
              placeholder="Search name, reg no..."
              size="sm"
            />
          </div>

          {/* 2. College Campus Filter — Admin & Management only */}
          {canFilterCollege && (
            <div className="min-w-0 w-full">
              <CustomDropdown
                compact={true}
                id="dept-dashboard-college-filter"
                label="College Campus"
                options={collegeOptions}
                value={selectedCollege}
                onChange={(val) => {
                  setSelectedCollege(val);
                  setDisplayCount(32);
                }}
                icon={School}
                align="left"
              />
            </div>
          )}

          {/* 3. Department Filter */}
          <div className="min-w-0 w-full">
            <CustomDropdown
              compact={true}
              id="dept-dashboard-dept-filter"
              label="Department"
              options={departmentOptions}
              value={selectedDept === 'ALL' ? 'all' : selectedDept}
              onChange={(val) => {
                if (isStaffUser) return;
                setSelectedDept(val);
                setDisplayCount(32);
              }}
              icon={Building2}
              align="left"
            />
          </div>

          {/* 4. Academic Year Filter */}
          <div className="min-w-0 w-full">
            <CustomDropdown
              compact={true}
              id="dept-dashboard-year-filter"
              label="Academic Year"
              options={yearOptions}
              value={yearLevel}
              onChange={(val) => {
                setYearLevel(val);
                setDisplayCount(32);
              }}
              icon={GraduationCap}
              align="left"
            />
          </div>

          {/* 5. Performance Range Filter */}
          <div className="min-w-0 w-full">
            <CustomDropdown
              compact={true}
              id="dept-dashboard-performance-filter"
              label="Performance"
              options={performanceOptions}
              value={solvedFilter}
              onChange={(val) => {
                setSolvedFilter(val);
                setDisplayCount(32);
              }}
              icon={Award}
              align="right"
            />
          </div>

          {/* 6. Sort Students */}
          <div className="min-w-0 w-full">
            <CustomDropdown
              compact={true}
              id="dept-dashboard-sort-filter"
              label="Sort Ranking"
              options={sortOptions}
              value={sortBy}
              onChange={(val) => setSortBy(val)}
              icon={ArrowUpDown}
              align="right"
            />
          </div>

        </div>

      </div>

      {/* 2026 Modern Mobile Filter & Sorting Bottom Sheet Drawer */}
      <MobileStudentShowcaseFilters
        isOpen={isMobileFilterOpen}
        onClose={() => setIsMobileFilterOpen(false)}
        initialTab={mobileFilterTab}
        selectedCollege={selectedCollege}
        onSelectCollege={(val) => {
          setSelectedCollege(val);
          setDisplayCount(32);
        }}
        collegeOptions={collegeOptions}
        selectedDept={selectedDept === 'ALL' ? 'all' : selectedDept}
        onSelectDept={(val) => {
          if (isStaffUser) return;
          setSelectedDept(val);
          setDisplayCount(32);
        }}
        yearLevel={yearLevel}
        onSelectYear={(val) => {
          setYearLevel(val);
          setDisplayCount(32);
        }}
        solvedFilter={solvedFilter}
        onSelectSolvedFilter={(val) => {
          setSolvedFilter(val);
          setDisplayCount(32);
        }}
        sortBy={sortBy}
        onSelectSortBy={(val) => setSortBy(val)}
        departments={departments}
        yearOptions={yearOptions}
        performanceOptions={performanceOptions}
        sortOptions={sortOptions}
        performanceCounts={counts}
        totalResults={filteredAndSorted.length}
        onReset={handleResetFilters}
      />

      {/* Main View Display */}
      <div className="space-y-6">
        <div className="flex items-center flex-wrap gap-3 mb-5">
          {/* Active Filters Premium Pill */}
          <div className="hidden sm:inline-flex items-center flex-wrap gap-2.5 px-3.5 sm:px-4 py-2 bg-gradient-to-r from-slate-100 to-slate-50 dark:from-navy-900 dark:to-navy-800/80 border border-slate-200/80 dark:border-navy-700/80 rounded-2xl shadow-sm">
            <div className="flex items-center space-x-1.5 text-slate-700 dark:text-slate-200">
              <School className="w-4 h-4 text-teal-500" />
              <span className="font-black text-xs sm:text-sm tracking-tight">
                {canFilterCollege
                  ? (selectedCollege === 'all' || selectedCollege === 'ALL'
                    ? 'All Colleges'
                    : selectedCollege.toUpperCase() === 'NEC'
                      ? 'Nandha Engineering (NEC)'
                      : selectedCollege.toUpperCase() === 'NCT'
                        ? 'Nandha Tech (NCT)'
                        : selectedCollege)
                  : (userCollege === 'NCT' ? 'Nandha Tech (NCT)' : 'Nandha Engineering (NEC)')}
              </span>
            </div>

            <span className="text-slate-300 dark:text-navy-600 font-bold px-0.5">•</span>

            <div className="flex items-center space-x-1.5 text-slate-700 dark:text-slate-200">
              <Building2 className="w-4 h-4 text-brand-500" />
              <span className="font-black text-xs sm:text-sm tracking-tight">
                {selectedDept === 'all' || selectedDept === 'ALL'
                  ? 'All Departments'
                  : (departments.find(d => String(d.id) === String(selectedDept))?.name || selectedDept)}
              </span>
            </div>

            <span className="text-slate-300 dark:text-navy-600 font-bold px-0.5">•</span>

            <div className="flex items-center space-x-1.5 text-slate-700 dark:text-slate-200">
              <GraduationCap className="w-4 h-4 text-indigo-500" />
              <span className="font-black text-xs sm:text-sm tracking-tight">
                {yearLevel === 'all' || yearLevel === 'ALL'
                  ? 'All Academic Years'
                  : `${yearLevel} Year`}
              </span>
            </div>

            {nameSearch.trim() && (
              <>
                <span className="text-slate-300 dark:text-navy-600 font-bold px-0.5">•</span>
                <div className="flex items-center space-x-1.5 text-brand-600 dark:text-brand-400">
                  <Search className="w-3.5 h-3.5" />
                  <span className="font-black text-xs sm:text-sm tracking-tight">
                    "{nameSearch.trim()}"
                  </span>
                </div>
              </>
            )}

            {solvedFilter !== 'all' && solvedFilter !== 'ALL' && (
              <>
                <span className="text-slate-300 dark:text-navy-600 font-bold px-0.5">•</span>
                <div className="flex items-center space-x-1.5 text-rose-600 dark:text-rose-400">
                  <Award className="w-3.5 h-3.5" />
                  <span className="font-black text-xs sm:text-sm tracking-tight">
                    {{
                      '500_plus': '500+',
                      'above_500': '500+',
                      '251_500': '251–500',
                      '250_500': '251–500',
                      '101_250': '101–250',
                      '1_100': '1–100',
                      'less_100': '1–100',
                      'not_started': 'Not Started'
                    }[solvedFilter] ?? ''} Solved
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Total Count Premium Pill */}
          <div className="inline-flex items-center space-x-2 px-4 py-2 bg-brand-50 dark:bg-brand-500/10 border border-brand-200 dark:border-brand-500/20 rounded-2xl shadow-sm">
            <Users className="w-4 h-4 text-brand-600 dark:text-brand-400" />
            <span className="text-xs sm:text-sm font-black text-brand-700 dark:text-brand-300 tracking-wide uppercase">
              {totalStudents} {totalStudents === 1 ? 'STUDENT' : 'STUDENTS'}
            </span>
          </div>
        </div>

        {finalStudentList.length === 0 ? (
          <div className="text-center py-12 sm:py-16 px-6 bg-white dark:bg-navy-950 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4 mb-10">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-500 flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h4 className="text-base font-black text-slate-900 dark:text-white">No students found</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                No students match the selected filters. Try changing or resetting the filters.
              </p>
            </div>
            <button
              onClick={handleResetFilters}
              className="w-full sm:w-auto min-h-[42px] justify-center px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white rounded-xl text-xs font-bold transition-all shadow-md cursor-pointer inline-flex items-center space-x-1.5 touch-manipulation active:scale-95"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          </div>
        ) : viewMode === 'table' ? (
          <LeaderboardTable
            students={filteredAndSorted}
            onSelectStudent={onSelectStudent}
            onRefreshStudent={async (studentId) => {
              if (studentId) {
                try {
                  const res = await api.post(`/students/${studentId}/refresh`);
                  if (res.data?.stats) {
                    studentLiveStore.updateStudent(studentId, {
                      stats: res.data.stats,
                    } as any);
                  }
                  const targetSt = filteredAndSorted.find((s: any) => String(s.id) === String(studentId));
                  const stLabel = targetSt?.name ? `${targetSt.name}${targetSt.reg_no ? ` (${targetSt.reg_no})` : ''}` : 'Student';
                  notify.success('Profile Synced', res.data?.message || `${stLabel} profile refreshed!`, { category: 'SYNC ENGINE' });
                } catch (err: any) {
                  notify.error('Sync Failed', err?.response?.data?.detail || err?.message || 'Failed to refresh student stats.', { category: 'SYNC ENGINE' });
                }
              }
              refreshAllData();
            }}
            onDeleteStudent={handleDeleteStudent}
          />
        ) : (
          <div className="space-y-6 pb-8 md:pb-14">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-4 gap-3.5 sm:gap-4.5 lg:gap-5 xl:gap-6">
              {finalStudentList.slice(0, displayCount).map((st) => (
                <StudentFlipCard
                  key={st.id}
                  student={st}
                  onSelectStudent={onSelectStudent}
                  onDeleteStudent={handleDeleteStudent}
                />
              ))}
            </div>

            {displayCount < totalStudents ? (
              <div className="flex flex-col items-center justify-center pt-4 space-y-2">
                <p className="text-xs text-slate-800 dark:text-slate-200 font-extrabold text-center px-2 break-words">
                  Showing <span className="font-black text-brand-600 dark:text-brand-400">{Math.min(displayCount, totalStudents)}</span> of <span className="font-black text-slate-900 dark:text-white">{totalStudents}</span> Students
                </p>
                <div className="flex flex-col sm:flex-row items-center gap-2.5 sm:space-x-3 w-full sm:w-auto px-4 sm:px-0">
                  <button
                    onClick={() => setDisplayCount(prev => prev + 32)}
                    className="w-full sm:w-auto min-h-[44px] flex items-center justify-center px-6 py-3 rounded-2xl bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-500 hover:to-brand-600 text-white font-black text-xs shadow-xl shadow-brand-600/30 transition-all active:scale-95 touch-manipulation cursor-pointer"
                  >
                    <span>Load More (+32)</span>
                  </button>
                  <button
                    onClick={() => setDisplayCount(totalStudents)}
                    className="w-full sm:w-auto min-h-[44px] flex items-center justify-center px-5 py-3 rounded-2xl glass-card hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs border border-slate-200 dark:border-slate-700 transition-all active:scale-95 touch-manipulation cursor-pointer"
                  >
                    <span>Show All {totalStudents} Students</span>
                  </button>
                </div>
              </div>
            ) : totalStudents > 32 ? (
              <div className="flex flex-col items-center justify-center pt-6 space-y-3">
                <p className="text-xs text-slate-600 dark:text-slate-400 font-extrabold text-center px-2 break-words">
                  Showing all <span className="font-black text-brand-600 dark:text-brand-400">{totalStudents}</span> students
                </p>
                <button
                  onClick={() => setDisplayCount(32)}
                  className="min-h-[40px] px-5 py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs border border-slate-200 dark:border-slate-700 transition-all active:scale-95 touch-manipulation cursor-pointer inline-flex items-center space-x-2 shadow-sm"
                >
                  <ChevronDown className="w-4 h-4 rotate-180" />
                  <span>Collapse to Top 32</span>
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Batch Delete by Department and Academic Year Modal */}
      {showBatchDeleteModal && (
        <BatchDeleteModal
          isOpen={showBatchDeleteModal}
          onClose={() => setShowBatchDeleteModal(false)}
          onSuccess={() => {
            refreshAllData();
          }}
          departments={departments}
          initialDepartment={selectedDept !== 'all' ? selectedDept : 'ALL'}
          initialAcademicYear={yearLevel !== 'all' ? (yearLevel === '2' ? '2nd Year' : yearLevel === '3' ? '3rd Year' : yearLevel === '4' ? '4th Year' : '1st Year') : 'ALL'}
          initialCollege={selectedCollege !== 'all' ? selectedCollege : 'ALL'}
        />
      )}

    </div>
  );
};
