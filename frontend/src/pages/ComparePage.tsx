import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Swords, Award, ChevronRight, ChevronDown, Check, User, CheckCircle2, Search, Filter, RefreshCw, Building2, Users, BarChart3, TrendingUp, ArrowRightLeft, GraduationCap, School, Layers, X } from "lucide-react";
import PremiumDepartmentSelect from '../components/ui/PremiumDepartmentSelect';
import { GlobalFilter } from '../components/GlobalFilter';
import { SwipeHandle } from '../components/SwipeHandle';
import { useEscapeKey } from '../hooks/useEscapeKey';
import api, { clearApiCache } from '../services/api';
import { StudentData } from '../components/LeaderboardTable';
import { getCachedStudents, clearAllStudentCaches } from '../utils/rosterCache';
import { formatContestRating, getValidContestRating } from '../utils/ratingUtils';
import { useDepartments } from '../contexts/DepartmentContext';
import { useAuth } from '../context/AuthContext';
import { getUserCollege, isCollegeFilterAllowed } from '../services/auth/authTypes';
import {
  deriveYearLevelFromRegNo,
  matchesCollege,
  matchesDepartment,
  matchesAcademicYear,
  matchesNameSearch,
  normalizeDepartment,
  formatDepartmentCode,
  formatDepartmentName
} from '../utils/filterUtils';

export const ComparePage: React.FC = () => {
  // Mode: STUDENT vs GROUP
  const [compareMode, setCompareMode] = useState<'STUDENT' | 'GROUP'>('STUDENT');

  // Group Comparison Sub-Dimension: DEPT | DEPT_YEAR | YEAR | SECTION
  const [groupDimension, setGroupDimension] = useState<'DEPT' | 'DEPT_YEAR' | 'YEAR' | 'SECTION'>('DEPT_YEAR');

  // Custom Dropdown Open States
  const [fighterAOpen, setFighterAOpen] = useState<boolean>(false);
  const [fighterBOpen, setFighterBOpen] = useState<boolean>(false);

  useEscapeKey(() => setFighterAOpen(false), fighterAOpen);
  useEscapeKey(() => setFighterBOpen(false), fighterBOpen);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 1024);
  const touchStartY = useRef<number | null>(null);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 1024);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (isMobile && (fighterAOpen || fighterBOpen)) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [isMobile, fighterAOpen, fighterBOpen]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY;
  };
  const handleTouchMove = (e: React.TouchEvent, closeFn: () => void) => {
    if (touchStartY.current !== null) {
      const diffY = e.touches[0].clientY - touchStartY.current;
      if (diffY > 60) {
        closeFn();
        touchStartY.current = null;
      }
    }
  };
  const handleTouchEnd = () => {
    touchStartY.current = null;
  };

  const { departments, allDepartments } = useDepartments();
  const { user } = useAuth();
  const userCollege = useMemo(() => getUserCollege(user), [user]);
  const isGlobalAccess = isCollegeFilterAllowed(user);
  const [selectedCollege, setSelectedCollege] = useState<'ALL' | 'NEC' | 'NCT'>(() => isGlobalAccess ? 'ALL' : userCollege);

  useEffect(() => {
    if (!isGlobalAccess && selectedCollege !== userCollege) {
      setSelectedCollege(userCollege);
    }
  }, [isGlobalAccess, userCollege, selectedCollege]);
  const [selectedDept, setSelectedDept] = useState<string>('ALL');
  const [selectedYear, setSelectedYear] = useState<string>('ALL');

  const [allStudents, setAllStudents] = useState<StudentData[]>(() => getCachedStudents());
  const [loading, setLoading] = useState<boolean>(false);

  // Student Battle Selection
  const [studentAId, setStudentAId] = useState<number | null>(null);
  const [studentBId, setStudentBId] = useState<number | null>(null);

  const [studentA, setStudentA] = useState<StudentData | null>(null);
  const [studentB, setStudentB] = useState<StudentData | null>(null);
  const [peerTopicsMap, setPeerTopicsMap] = useState<Record<number, { topics: { topic_slug: string; topic_name: string; problems_solved: number }[]; global_rank?: number | null }>>({});

  // Search states for Fighter A & Fighter B dropdowns
  const [searchA, setSearchA] = useState<string>('');
  const [searchB, setSearchB] = useState<string>('');

  // Mobile Viewport Tabs
  const [mobileStudentTab, setMobileStudentTab] = useState<'MATRIX' | 'FIGHTER_A' | 'FIGHTER_B'>('MATRIX');
  const [mobileGroupTab, setMobileGroupTab] = useState<'MATRIX' | 'GROUP_A' | 'GROUP_B'>('MATRIX');

  // Keyboard Escape listener to close dropdowns
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFighterAOpen(false);
        setFighterBOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Group Comparison Selection keys
  const [groupAKey, setGroupAKey] = useState<string>('');
  const [groupBKey, setGroupBKey] = useState<string>('');

  // Fetch full authorized student cohort so both Student vs Student and Group & Batch filter accurately
  const fetchFullCohort = async () => {
    setLoading(true);
    try {
      const res = await api.get('/students');
      const rawList = Array.isArray(res.data) ? res.data : (res.data?.items || []);
      const sorted = [...rawList].sort((a: StudentData, b: StudentData) => (b.stats?.total_solved || 0) - (a.stats?.total_solved || 0));
      setAllStudents(sorted);
    } catch (err) {
      console.error('Failed to fetch student cohort:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchFullCohort();
    const handleRealtime = () => {
      clearApiCache();
      fetchFullCohort();
    };
    window.addEventListener('refresh_students_data', handleRealtime);
    window.addEventListener('nec_realtime_sync', handleRealtime);
    return () => {
      window.removeEventListener('refresh_students_data', handleRealtime);
      window.removeEventListener('nec_realtime_sync', handleRealtime);
    };
  }, []);

  // Fetch real topic proficiencies & verified global ranks for the two selected fighters
  useEffect(() => {
    if (compareMode !== 'STUDENT' || !studentAId || !studentBId) return;
    let active = true;
    api.get('/analytics/compare-students', { params: { ids: `${studentAId},${studentBId}` } })
      .then(res => {
        if (!active || !Array.isArray(res.data)) return;
        const map: Record<number, { topics: { topic_slug: string; topic_name: string; problems_solved: number }[]; global_rank?: number | null }> = {};
        for (const item of res.data) {
          const sid = Number(item.id || item.student_id);
          if (sid) {
            map[sid] = {
              topics: Array.isArray(item.topics) ? item.topics : [],
              global_rank: item.stats?.global_rank ?? null,
            };
          }
        }
        setPeerTopicsMap(map);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [compareMode, studentAId, studentBId]);

  // Pull-to-refresh listener: clear caches and reload comparison datasets
  useEffect(() => {
    const handlePull = () => {
      clearApiCache();
      clearAllStudentCaches();
      fetchFullCohort();
    };
    window.addEventListener('pull_to_refresh', handlePull);
    return () => window.removeEventListener('pull_to_refresh', handlePull);
  }, []);

  // Reactive Student vs Student cohort filtered by College Campus, Department, and Academic Year
  const students = useMemo(() => {
    return allStudents.filter(s =>
      matchesCollege(s, selectedCollege) &&
      matchesDepartment(s, selectedDept) &&
      matchesAcademicYear(s, selectedYear)
    );
  }, [allStudents, selectedCollege, selectedDept, selectedYear]);

  // Keep Fighter A and Fighter B synchronized with the currently filtered candidate list
  useEffect(() => {
    if (students.length === 0) {
      setStudentAId(null);
      setStudentA(null);
      setStudentBId(null);
      setStudentB(null);
      return;
    }

    if (students.length === 1) {
      setStudentAId(Number(students[0].id));
      setStudentA(students[0]);
      setStudentBId(null);
      setStudentB(null);
      return;
    }

    const existingA = studentAId ? students.find(s => Number(s.id) === studentAId) : null;
    const nextA = existingA || students[0];
    const nextAId = Number(nextA.id);

    const existingB = studentBId && studentBId !== nextAId ? students.find(s => Number(s.id) === studentBId) : null;
    const nextB = existingB || students.find(s => Number(s.id) !== nextAId) || students[1];
    const nextBId = Number(nextB.id);

    if (nextAId !== studentAId || Number(studentA?.id) !== nextAId) {
      setStudentAId(nextAId);
      setStudentA(nextA);
    }
    if (nextBId !== studentBId || Number(studentB?.id) !== nextBId) {
      setStudentBId(nextBId);
      setStudentB(nextB);
    }
  }, [students]);

  const handleCollegeChange = (col: 'ALL' | 'NEC' | 'NCT') => {
    setSelectedCollege(col);
    if (selectedDept !== 'ALL') {
      const hasDeptInCollege = allStudents.some(
        s => matchesCollege(s, col) && matchesDepartment(s, selectedDept)
      );
      if (!hasDeptInCollege) {
        setSelectedDept('ALL');
      }
    }
    if (selectedYear !== 'ALL') {
      const hasYearInCollege = allStudents.some(
        s => matchesCollege(s, col) && matchesAcademicYear(s, selectedYear)
      );
      if (!hasYearInCollege) {
        setSelectedYear('ALL');
      }
    }
  };

  const resetCohortFilters = () => {
    setSelectedCollege(isGlobalAccess ? 'ALL' : userCollege);
    setSelectedDept('ALL');
    setSelectedYear('ALL');
    setSearchA('');
    setSearchB('');
  };

  // Helper to reliably extract student canonical academic year ('I' | 'II' | 'III' | 'IV')
  const getStudentYear = (s: StudentData): 'I' | 'II' | 'III' | 'IV' => {
    return deriveYearLevelFromRegNo(s.reg_no, s.year_level || (s as any).year);
  };

  // Cohort used for Group & Batch respects the active Scope: Cohort Filter
  const groupCohort = useMemo(() => {
    return allStudents.filter(s => {
      if (!matchesCollege(s, selectedCollege)) return false;
      if (groupDimension !== 'DEPT' && !matchesDepartment(s, selectedDept)) return false;
      if (groupDimension !== 'YEAR' && !matchesAcademicYear(s, selectedYear)) return false;
      return true;
    });
  }, [allStudents, selectedCollege, selectedDept, selectedYear, groupDimension]);

  // Complete list of active departments across scoped/global context plus any department present in the filtered cohort
  const groupDepartments = useMemo(() => {
    const baseDepts = (departments && departments.length > 0) ? departments : (allDepartments || []);
    const deptMap = new Map<string, { id: number; code: string; name: string }>();

    baseDepts.forEach(d => {
      const normKey = normalizeDepartment(d);
      const code = formatDepartmentCode(d) || d.code || '';
      const name = formatDepartmentName(d) || d.name || code;
      if (normKey && normKey !== 'all' && !deptMap.has(normKey)) {
        deptMap.set(normKey, {
          id: Number(d.id || 0),
          code,
          name
        });
      }
    });

    groupCohort.forEach(s => {
      const dId = Number(s.department_id || s.department?.id || 0);
      const normKey = normalizeDepartment(s.department ?? dId);
      if (normKey && normKey !== 'all' && normKey !== 'unknown' && !deptMap.has(normKey)) {
        deptMap.set(normKey, {
          id: dId,
          code: formatDepartmentCode(s.department ?? dId) || s.department?.code || String(dId),
          name: formatDepartmentName(s.department ?? dId) || s.department?.name || String(dId)
        });
      }
    });

    return Array.from(deptMap.values());
  }, [isGlobalAccess, allDepartments, departments, groupCohort]);

  const matchesExactDept = (s: StudentData, dept: { id: number; code: string; name: string }) => {
    const sDeptId = Number(s.department_id || s.department?.id || 0);
    if (dept.id > 0 && sDeptId > 0 && sDeptId === dept.id) return true;
    const sNorm = normalizeDepartment(s.department ?? sDeptId);
    const dNorm = normalizeDepartment(dept);
    return sNorm !== 'unknown' && sNorm === dNorm;
  };

  // Build unique Group options dynamically based on current dimension and filtered groupCohort
  const groupOptions = useMemo(() => {
    if (groupDimension === 'DEPT') {
      return groupDepartments.map(d => {
        const count = groupCohort.filter(s => matchesExactDept(s, d)).length;
        const deptKey = d.id > 0 ? String(d.id) : normalizeDepartment(d);
        return {
          key: deptKey,
          label: `${d.name} (${d.code}) — ${count} Students`,
          pillText: d.code,
          cleanLabel: `${d.name} (${d.code})`,
          studentCount: count
        };
      }).filter(item => item.studentCount > 0);
    } else if (groupDimension === 'DEPT_YEAR') {
      // Combined Department & Year Combo (1st through Final Year)
      const list: { key: string; label: string; pillText: string; cleanLabel: string; studentCount: number }[] = [];
      const yearLabels: Record<string, string> = {
        'I': '1st Yr',
        'II': '2nd Yr',
        'III': '3rd Yr',
        'IV': 'Final Yr'
      };
      const years: ('I' | 'II' | 'III' | 'IV')[] = ['I', 'II', 'III', 'IV'];

      groupDepartments.forEach(d => {
        const deptKey = d.id > 0 ? String(d.id) : normalizeDepartment(d);
        years.forEach(yr => {
          const count = groupCohort.filter(s => matchesExactDept(s, d) && getStudentYear(s) === yr).length;

          if (count > 0) {
            list.push({
              key: `${deptKey}__${yr}`,
              label: `${d.code} | ${yearLabels[yr]} (${count} Students)`,
              pillText: `${d.code} | ${yr}`,
              cleanLabel: `${d.code} | ${yearLabels[yr]} (${d.name})`,
              studentCount: count
            });
          }
        });
      });
      return list;
    } else if (groupDimension === 'YEAR') {
      const yearDefs: { key: 'I' | 'II' | 'III' | 'IV'; label: string; pillText: string; cleanLabel: string }[] = [
        { key: 'I', label: '1st Year (Batch 2026 – 2030)', pillText: '1ST YR', cleanLabel: '1st Year (Batch 2026 – 2030)' },
        { key: 'II', label: '2nd Year (Batch 2025 – 2029)', pillText: '2ND YR', cleanLabel: '2nd Year (Batch 2025 – 2029)' },
        { key: 'III', label: '3rd Year (Batch 2024 – 2028)', pillText: '3RD YR', cleanLabel: '3rd Year (Batch 2024 – 2028)' },
        { key: 'IV', label: '4th Year (Batch 2023 – 2027)', pillText: '4TH YR', cleanLabel: '4th Year (Batch 2023 – 2027)' },
      ];
      return yearDefs.map(y => {
        const count = groupCohort.filter(s => getStudentYear(s) === y.key).length;
        return {
          ...y,
          label: `${y.cleanLabel} — ${count} Students`,
          studentCount: count
        };
      }).filter(y => y.studentCount > 0);
    } else {
      // SECTION
      const secMap = new Map<string, { label: string; pillText: string; cleanLabel: string; studentCount: number }>();
      groupCohort.forEach(s => {
        const dId = s.department_id || s.department?.id || normalizeDepartment(s.department);
        const dCode = formatDepartmentCode(s.department ?? dId) || s.department?.code || 'DEPT';
        const dName = formatDepartmentName(s.department ?? dId) || s.department?.name || dCode;
        const yr = getStudentYear(s);
        const secName = (s.section?.name || '').toUpperCase().trim();
        if (!secName) return;
        const key = `${dId}__${yr}__${secName}`;
        const existing = secMap.get(key);
        if (existing) {
          existing.studentCount += 1;
        } else {
          secMap.set(key, {
            label: `${dCode} - ${yr} Year (${secName})`,
            pillText: `${dCode} | ${yr} ${secName}`,
            cleanLabel: `${dCode} | ${yr} Year - Sec ${secName} (${dName})`,
            studentCount: 1
          });
        }
      });
      return Array.from(secMap.entries())
        .map(([key, item]) => ({
          key,
          ...item,
          label: `${item.label} — ${item.studentCount} Students`
        }))
        .sort((a, b) => a.cleanLabel.localeCompare(b.cleanLabel));
    }
  }, [groupDimension, groupDepartments, groupCohort]);

  // Default Group A and Group B selection when options or dimension changes
  useEffect(() => {
    if (!groupOptions || groupOptions.length === 0) {
      setGroupAKey('');
      setGroupBKey('');
      return;
    }

    if (groupOptions.length === 1) {
      setGroupAKey(groupOptions[0].key);
      setGroupBKey(groupOptions[0].key);
      return;
    }

    const hasA = groupOptions.some(g => g.key === groupAKey);
    const nextA = hasA ? groupAKey : groupOptions[0].key;
    const hasB = groupOptions.some(g => g.key === groupBKey) && groupBKey !== nextA;
    const nextB = hasB ? groupBKey : (groupOptions.find(g => g.key !== nextA)?.key || groupOptions[1].key);

    if (nextA !== groupAKey) setGroupAKey(nextA);
    if (nextB !== groupBKey) setGroupBKey(nextB);
  }, [groupDimension, groupOptions]);

  const handleDimensionChange = (dim: 'DEPT' | 'DEPT_YEAR' | 'YEAR' | 'SECTION') => {
    setGroupDimension(dim);
  };

  // Filtered lists for Student Search using canonical multi-token search
  const filteredStudentsA = useMemo(() => {
    if (!searchA.trim()) return students;
    return students.filter(s => matchesNameSearch(s, searchA));
  }, [students, searchA]);

  const filteredStudentsB = useMemo(() => {
    if (!searchB.trim()) return students;
    return students.filter(s => matchesNameSearch(s, searchB));
  }, [students, searchB]);

  const handleSelectA = (id: number) => {
    setStudentAId(id);
    const found = students.find(s => s.id === id) || null;
    setStudentA(found);
  };

  const handleSelectB = (id: number) => {
    setStudentBId(id);
    const found = students.find(s => s.id === id) || null;
    setStudentB(found);
  };

  const getWinner = () => {
    if (!studentA || !studentB) return null;
    const solvedA = studentA.stats?.total_solved || 0;
    const solvedB = studentB.stats?.total_solved || 0;
    if (solvedA > solvedB) return { winner: 'A', margin: solvedA - solvedB };
    if (solvedB > solvedA) return { winner: 'B', margin: solvedB - solvedA };
    return { winner: 'TIE', margin: 0 };
  };

  const battleResult = getWinner();
  const roundOne = (num: number) => Math.round(num * 10) / 10;

  // Calculate stats for any Group (Dept, Dept+Year Combo, Year, Section) on filtered groupCohort
  const getGroupMetrics = (key: string) => {
    if (!key) return null;
    let groupStudents: StudentData[] = [];

    if (groupDimension === 'DEPT') {
      const targetDept = groupDepartments.find(d => (d.id > 0 ? String(d.id) : normalizeDepartment(d)) === key);
      if (targetDept) {
        groupStudents = groupCohort.filter(s => matchesExactDept(s, targetDept));
      } else {
        const dId = Number(key);
        groupStudents = groupCohort.filter(s => Number(s.department_id || s.department?.id) === dId);
      }
    } else if (groupDimension === 'DEPT_YEAR') {
      const [deptKey, yr] = key.split('__');
      const targetDept = groupDepartments.find(d => (d.id > 0 ? String(d.id) : normalizeDepartment(d)) === deptKey);
      if (targetDept) {
        groupStudents = groupCohort.filter(s => matchesExactDept(s, targetDept) && getStudentYear(s) === yr);
      } else {
        const dId = Number(deptKey);
        groupStudents = groupCohort.filter(s => Number(s.department_id || s.department?.id) === dId && getStudentYear(s) === yr);
      }
    } else if (groupDimension === 'YEAR') {
      groupStudents = groupCohort.filter(s => getStudentYear(s) === key);
    } else {
      // SECTION
      const [deptKey, yr, secName] = key.split('__');
      groupStudents = groupCohort.filter(s => {
        const sDeptKey = String(s.department_id || s.department?.id || normalizeDepartment(s.department));
        return (
          sDeptKey === deptKey &&
          getStudentYear(s) === yr &&
          (s.section?.name || 'A').toUpperCase().trim() === (secName || 'A').toUpperCase().trim()
        );
      });
    }

    const total_students = groupStudents.length;
    if (total_students === 0) return null;

    const total_solved = groupStudents.reduce((acc, s) => acc + (s.stats?.total_solved || 0), 0);
    const avg_solved = roundOne(total_solved / total_students);

    const active_students = groupStudents.filter(s => (s.weekly_progress || 0) > 0 || (s.stats?.total_solved || 0) > 0).length;
    const participation_rate = roundOne((active_students / total_students) * 100);

    const top_students = [...groupStudents]
      .sort((a, b) => (b.stats?.total_solved || 0) - (a.stats?.total_solved || 0))
      .slice(0, 5);

    const top_student_name = top_students.length > 0 ? top_students[0].name : 'N/A';
    const labelObj = groupOptions.find(g => g.key === key);

    return {
      key,
      label: labelObj ? (labelObj.cleanLabel || labelObj.label) : key,
      total_students,
      total_solved,
      avg_solved,
      active_students,
      participation_rate,
      top_students,
      top_student_name
    };
  };

  const groupAData = getGroupMetrics(groupAKey);
  const groupBData = getGroupMetrics(groupBKey);

  const getGroupWinner = () => {
    if (!groupAData || !groupBData) return null;
    if (groupAData.avg_solved > groupBData.avg_solved) return { winner: 'A', margin: roundOne(groupAData.avg_solved - groupBData.avg_solved) };
    if (groupBData.avg_solved > groupAData.avg_solved) return { winner: 'B', margin: roundOne(groupBData.avg_solved - groupAData.avg_solved) };
    return { winner: 'TIE', margin: 0 };
  };

  const groupWinner = getGroupWinner();
  const isDeptFilterActive = !(compareMode === 'GROUP' && groupDimension === 'DEPT') && selectedDept !== 'ALL';
  const isYearFilterActive = !(compareMode === 'GROUP' && groupDimension === 'YEAR') && selectedYear !== 'ALL';
  const hasActiveCohortFilter = (isGlobalAccess && selectedCollege !== 'ALL') || isDeptFilterActive || isYearFilterActive;

  return (
    <div className="space-y-5 sm:space-y-8 py-1 sm:py-2 pb-32 sm:pb-20 w-full max-w-full overflow-x-hidden animate-fade-in">

      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl bg-[#111622] text-white p-4 sm:p-7 md:p-8 shadow-sm border border-white/[0.08]">

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] border border-white/10 text-slate-300 text-[11px] font-bold uppercase tracking-wider">
                <Swords className="w-3.5 h-3.5 text-slate-400" />
                <span>Comparison Arena</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] text-slate-200 text-[11px] font-semibold border border-white/10">
                <span>{compareMode === 'STUDENT' ? 'Student Head-to-Head' : 'Cohort & Batch Telemetry'}</span>
              </span>
            </div>

            <h1 className="text-lg sm:text-2xl md:text-3xl lg:text-4xl font-display font-black tracking-tight text-white uppercase leading-tight">
              {compareMode === 'STUDENT' ? (
                <>STUDENT <span className="text-slate-300 font-bold">VERSUS ARENA</span></>
              ) : (
                <>GROUP & BATCH <span className="text-slate-300 font-bold">ANALYTICS</span></>
              )}
            </h1>
            <p className="text-xs sm:text-sm text-slate-200 font-medium max-w-2xl">
              Side-by-side metric comparison, difficulty distribution, contest ratings, and weekly consistency streaks.
            </p>
          </div>

          {/* Mode Switcher Buttons */}
          <div className="w-full sm:w-auto grid grid-cols-2 gap-1 p-1 bg-white/[0.06] rounded-2xl border border-white/10 shrink-0 self-stretch sm:self-auto sm:min-w-[330px]">
            <button
              onClick={() => setCompareMode('STUDENT')}
              className={`min-h-[42px] min-w-0 flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 rounded-xl text-[11px] sm:text-xs font-bold whitespace-nowrap transition-colors cursor-pointer touch-manipulation active:scale-95 select-none ${compareMode === 'STUDENT'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                }`}
            >
              <User className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Student vs Student</span>
            </button>

            <button
              onClick={() => setCompareMode('GROUP')}
              className={`min-h-[42px] min-w-0 flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 rounded-xl text-[11px] sm:text-xs font-bold whitespace-nowrap transition-colors cursor-pointer touch-manipulation active:scale-95 select-none ${compareMode === 'GROUP'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                }`}
            >
              <Building2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Group & Batch</span>
            </button>
          </div>
        </div>
      </div>

      {/* Unified Scope: Cohort Filter Bar (Applies to both Student vs Student and Group & Batch) */}
      <div className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/[0.08] shadow-sm space-y-4 relative z-20">
        <div className="flex items-center justify-between flex-wrap gap-2 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
          <h3 className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white flex items-center space-x-2 uppercase tracking-wide">
            <Filter className="w-4 h-4 text-blue-500" />
            <span>Scope: Cohort Filter</span>
          </h3>
          <div className="flex items-center gap-2.5 flex-wrap">
            {hasActiveCohortFilter && (
              <button
                type="button"
                onClick={resetCohortFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 text-[11px] font-bold transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Reset Filters</span>
              </button>
            )}
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 font-mono">
              {loading && allStudents.length === 0
                ? 'Loading candidates...'
                : compareMode === 'STUDENT'
                  ? `${students.length} Candidates Available`
                  : `${groupCohort.length} Students | ${groupOptions.length} Groups`}
            </span>
          </div>
        </div>

        <div className={`grid grid-cols-1 ${isGlobalAccess ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3 sm:gap-4`}>

          {/* College Filter — Admin & Management only (Select Dropdown matching Dept & Year) */}
          {isGlobalAccess && (
            <div className="z-30">
              <label className="block text-xs font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-2">College Campus</label>
              <GlobalFilter
                value={selectedCollege}
                onChange={(val) => handleCollegeChange(val as 'ALL' | 'NEC' | 'NCT')}
                options={[
                  { value: 'ALL', pillText: 'ALL', label: 'All Colleges' },
                  { value: 'NEC', pillText: 'NEC', label: 'Nandha Engineering College (NEC)' },
                  { value: 'NCT', pillText: 'NCT', label: 'Nandha College of Technology (NCT)' },
                ]}
                icon={<School className="w-4 h-4 text-brand-500" />}
                dropdownWidth="w-full sm:w-80"
                placeholder="All Colleges"
              />
            </div>
          )}

          {/* Department Filter — Premium Custom Dropdown */}
          <div className="z-20">
            {compareMode === 'GROUP' && groupDimension === 'DEPT' ? (
              <div>
                <label className="block text-xs font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-2">Select Department</label>
                <div className="h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-navy-900/70 border border-slate-200 dark:border-navy-700 flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-2 truncate">
                    <Building2 className="w-4 h-4 text-brand-500 shrink-0" />
                    <span className="truncate">All Departments (Comparing Dept vs Dept)</span>
                  </span>
                </div>
              </div>
            ) : (
              <PremiumDepartmentSelect
                selectedDept={selectedDept}
                onChange={setSelectedDept}
                label="Select Department"
                showAllDepartments={isGlobalAccess}
              />
            )}
          </div>

          {/* Year Filter — Premium GlobalFilter with Mobile Bottom Sheet */}
          <div>
            <label className="block text-xs font-black text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-2">Academic Year Level</label>
            {compareMode === 'GROUP' && groupDimension === 'YEAR' ? (
              <div className="h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-navy-900/70 border border-slate-200 dark:border-navy-700 flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-2 truncate">
                  <GraduationCap className="w-4 h-4 text-brand-500 shrink-0" />
                  <span className="truncate">All Academic Years (Comparing Year vs Year)</span>
                </span>
              </div>
            ) : (
              <GlobalFilter
                value={selectedYear}
                onChange={setSelectedYear}
                options={[
                  { value: 'ALL', pillText: 'ALL', label: 'All Academic Years' },
                  { value: '1', pillText: '1ST', label: '1st Year (Batch 2026 - 2030)' },
                  { value: '2', pillText: '2ND', label: '2nd Year (Batch 2025 - 2029)' },
                  { value: '3', pillText: '3RD', label: '3rd Year (Batch 2024 - 2028)' },
                  { value: '4', pillText: '4TH', label: '4th Year (Batch 2023 - 2027)' },
                ]}
                icon={<GraduationCap className="w-4 h-4 text-brand-500" />}
                dropdownWidth="w-full sm:w-80"
                placeholder="All Academic Years"
              />
            )}
          </div>
        </div>
      </div>

      {/* Mode 1: STUDENT VS STUDENT */}
      {compareMode === 'STUDENT' && (
        <div className="space-y-6">

          {/* Student Selectors (With Search Box for Fighter A & Fighter B) */}
          <div className={`grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 relative ${fighterAOpen || fighterBOpen ? 'z-40' : 'z-10'}`}>

            {/* Select Student A */}
            <div className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#16191F] space-y-3">
              <div className="flex items-center justify-between text-xs font-black text-brand-600 dark:text-brand-400 uppercase tracking-wider">
                <span className="flex items-center gap-1.5">
                  Select Fighter 1 (Student A)
                </span>
                <span className="bg-brand-500/15 text-brand-600 dark:text-brand-300 px-2.5 py-0.5 rounded-full border border-brand-500/25 font-black text-[10px]">
                  FIGHTER A
                </span>
              </div>

              {/* Search Box Input */}
              <div className="relative flex items-center rounded-2xl bg-white dark:bg-[#12151A] border border-slate-300 hover:border-slate-400 dark:border-white/[0.12] dark:hover:border-white/[0.2] focus-within:border-brand-500 transition-colors">
                <Search className="w-4 h-4 absolute left-3.5 text-slate-400 pointer-events-none stroke-[2.25]" />
                <input
                  type="text"
                  placeholder="Search Student A..."
                  value={searchA}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearchA(val);
                    if (!isMobile && val.trim().length > 0) {
                      setFighterAOpen(true);
                      setFighterBOpen(false);
                    }
                  }}
                  className="w-full pl-10 pr-9 py-2.5 rounded-2xl text-xs font-bold bg-transparent text-slate-900 dark:text-white placeholder:text-slate-400 outline-none"
                />
                {searchA && (
                  <button
                    type="button"
                    onClick={() => setSearchA('')}
                    className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5 stroke-[2.5]" />
                  </button>
                )}
              </div>

              {/* Custom Dropdown Fighter A */}
              <div className={`relative ${fighterAOpen ? 'z-30' : 'z-10'}`}>
                <button
                  type="button"
                  onClick={() => { setFighterAOpen(p => !p); setFighterBOpen(false); }}
                  className={`w-full min-h-[44px] flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white dark:bg-navy-900 border text-left transition-all focus:outline-none shadow-xs cursor-pointer touch-manipulation active:scale-98 ${fighterAOpen ? 'border-brand-500 ring-2 ring-brand-500/20' : 'border-slate-200 dark:border-navy-700 hover:border-brand-400'
                    }`}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <User className="w-4 h-4 text-brand-500 shrink-0" />
                    {studentA ? (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2 min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0 truncate">
                          <span className="px-2 py-0.5 rounded-md bg-brand-500/10 text-brand-600 dark:text-brand-300 font-mono font-black text-[10px] shrink-0">
                            #{studentA.college_rank || '—'}
                          </span>
                          <span className="text-xs font-black text-slate-900 dark:text-white break-words">{studentA.name}</span>
                          <span className="text-[10px] text-slate-600 dark:text-slate-300 font-mono shrink-0">({studentA.reg_no})</span>
                        </div>
                        <div className="shrink-0 self-start sm:self-auto">
                          <span className="text-[10px] font-black px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 whitespace-nowrap">
                            {studentA.stats?.total_solved || 0} Solved
                          </span>
                        </div>
                      </div>
                    ) : (
                      <span className="text-xs font-extrabold text-slate-400">Select Fighter A</span>
                    )}
                  </div>
                  <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform shrink-0 ${fighterAOpen ? 'rotate-180' : ''}`} />
                </button>

                {/* Desktop Dropdown Fighter A */}
                {fighterAOpen && !isMobile && (
                  <div className="absolute z-[200] top-full left-0 right-0 mt-1 bg-white dark:bg-navy-950 border border-brand-200 dark:border-navy-700 rounded-xl shadow-xl max-h-72 overflow-y-auto divide-y divide-gray-100 dark:divide-navy-800">
                    {filteredStudentsA.length === 0 ? (
                      <div className="p-4 text-center text-xs font-bold text-slate-600 dark:text-slate-300">No matching student found</div>
                    ) : (
                      filteredStudentsA.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => { handleSelectA(Number(s.id)); setFighterAOpen(false); }}
                          className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${studentAId === s.id ? 'bg-brand-50/70 dark:bg-brand-950/60' : 'hover:bg-slate-50 dark:hover:bg-navy-900'
                            }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span className="px-2 py-0.5 rounded-md bg-brand-500/10 text-brand-600 dark:text-brand-300 font-mono font-black text-[10px] shrink-0">
                              #{s.college_rank || '—'}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className={`text-xs break-words ${studentAId === s.id ? 'font-black text-brand-700 dark:text-brand-300' : 'font-bold text-slate-900 dark:text-white'}`}>
                                {s.name}
                              </p>
                              <p className="text-[10px] text-slate-400 font-mono truncate">
                                {s.reg_no} - {s.department?.code || 'DEPT'}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[10px] font-black px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                              {s.stats?.total_solved || 0} Solved
                            </span>
                            {studentAId === s.id && <Check className="w-3.5 h-3.5 text-brand-500 shrink-0" />}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}

                {/* Mobile Bottom Sheet Drawer for Fighter A */}
                {fighterAOpen && isMobile && createPortal(
                  <div className="fixed inset-0 z-[10000000] flex flex-col justify-end isolate">
                    <div
                      className="fixed inset-0 bg-slate-950/85 dark:bg-black/90 backdrop-blur-md transition-opacity animate-fade-in"
                      onClick={() => setFighterAOpen(false)}
                    />
                    <div
                      className="relative z-10 w-full max-h-[85dvh] bg-white dark:bg-navy-950 rounded-t-[32px] border-t border-slate-200/90 dark:border-navy-800 shadow-[0_-12px_45px_rgba(0,0,0,0.35)] flex flex-col animate-slide-up-drawer overflow-hidden"
                      style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom, 20px))' }}
                      role="dialog"
                      aria-modal="true"
                      data-bottom-sheet="true"
                    >
                      <SwipeHandle onClose={() => setFighterAOpen(false)} className="pt-3 pb-1" pillClassName="bg-slate-300 dark:bg-navy-700" />

                      <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100 dark:border-navy-800/80 shrink-0">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-2xl bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0 border border-brand-100 dark:border-brand-900/50">
                            <User size={18} />
                          </div>
                          <div className="min-w-0">
                            <h3 className="font-black text-base text-slate-900 dark:text-white truncate">
                              Select Fighter 1 (Student A)
                            </h3>
                            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              {studentA ? `Current: ${studentA.name}` : `${filteredStudentsA.length} students available`}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setFighterAOpen(false)}
                          className="w-8 h-8 rounded-full bg-slate-100 dark:bg-navy-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                        >
                          <X size={18} />
                        </button>
                      </div>

                      <div className="px-4 pt-3 pb-2 shrink-0">
                        <div className="relative flex items-center">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                          <input
                            type="text"
                            value={searchA}
                            onChange={(e) => setSearchA(e.target.value)}
                            placeholder="Search Student A..."
                            className="w-full pl-9 pr-8 py-2.5 text-xs font-semibold rounded-2xl bg-slate-100 dark:bg-navy-900 border border-slate-200 dark:border-navy-800 text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:outline-none focus:border-brand-500"
                          />
                          {searchA && (
                            <button
                              type="button"
                              onClick={() => setSearchA('')}
                              className="absolute right-3 text-slate-400 hover:text-slate-600 p-0.5"
                            >
                              <X size={14} />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="overflow-y-auto px-4 py-2 space-y-2 overscroll-contain flex-1">
                        {filteredStudentsA.length === 0 ? (
                          <div className="p-8 text-center text-xs font-bold text-slate-600 dark:text-slate-300">No matching student found</div>
                        ) : (
                          filteredStudentsA.map((s) => {
                            const isSelected = studentAId === s.id;
                            return (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => { handleSelectA(Number(s.id)); setFighterAOpen(false); }}
                                className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl text-sm font-bold transition-all cursor-pointer ${isSelected
                                  ? 'bg-gradient-to-r from-brand-600 to-brand-700 text-white shadow-lg shadow-brand-600/30'
                                  : 'text-slate-800 dark:text-slate-200 bg-slate-50/80 dark:bg-navy-900/60 border border-slate-200/70 dark:border-navy-800'
                                  }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span className={`px-2 py-0.5 rounded-md font-mono font-black text-[10px] shrink-0 ${isSelected ? 'bg-white/20 text-white' : 'bg-brand-500/15 text-brand-600 dark:text-brand-300'
                                    }`}>
                                    #{s.college_rank || '—'}
                                  </span>
                                  <div className="min-w-0 text-left">
                                    <p className="break-words font-extrabold text-xs">{s.name}</p>
                                    <p className={`text-[10px] font-mono ${isSelected ? 'text-brand-100' : 'text-slate-400'}`}>
                                      {s.reg_no} - {s.department?.code || 'DEPT'}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className={`text-[10px] font-black px-2 py-0.5 rounded ${isSelected ? 'bg-white/20 text-white' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                                    }`}>
                                    {s.stats?.total_solved || 0} Solved
                                  </span>
                                  {isSelected && <Check size={18} strokeWidth={3} />}
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>,
                  document.body
                )}
              </div>

              {/* Quick Select Preset Buttons */}
              <div className="flex items-center gap-1.5 pt-1 overflow-x-auto custom-scrollbar max-w-full pb-0.5">
                <span className="text-[10px] text-slate-400 font-bold shrink-0">Quick Select:</span>
                {filteredStudentsA.slice(0, 3).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleSelectA(Number(s.id))}
                    className="px-2.5 py-1 rounded-lg bg-brand-500/10 text-brand-600 dark:text-brand-400 text-[10px] font-black border border-brand-500/20 hover:bg-brand-500 hover:text-white transition-all cursor-pointer flex items-center space-x-1 whitespace-nowrap shrink-0"
                  >
                    <span>{s.name} (#{s.college_rank || '—'})</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Select Student B */}
            <div className="p-4 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#16191F] space-y-3">
              <div className="flex items-center justify-between text-xs font-bold text-teal-600 dark:text-teal-400 uppercase tracking-wider">
                <span className="flex items-center gap-1.5">
                  Select Fighter 2 (Student B)
                </span>
                <span className="bg-teal-500/10 text-teal-600 dark:text-teal-300 px-2.5 py-0.5 rounded-full border border-teal-500/20 font-bold text-[10px]">
                  FIGHTER B
                </span>
              </div>

              {/* Search Box Input */}
              <div className="relative flex items-center rounded-2xl bg-white dark:bg-[#12151A] border border-slate-300 hover:border-slate-400 dark:border-white/[0.12] dark:hover:border-white/[0.2] focus-within:border-brand-500 transition-colors">
                <Search className="w-4 h-4 absolute left-3.5 text-slate-400 pointer-events-none stroke-[2.25]" />
                <input
                  type="text"
                  placeholder="Search Student B..."
                  value={searchB}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearchB(val);
                    if (!isMobile && val.trim().length > 0) {
                      setFighterBOpen(true);
                      setFighterAOpen(false);
                    }
                  }}
                  className="w-full pl-10 pr-9 py-2.5 rounded-2xl text-xs font-bold bg-transparent text-slate-900 dark:text-white placeholder:text-slate-400 outline-none"
                />
                {searchB && (
                  <button
                    type="button"
                    onClick={() => setSearchB('')}
                    className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5 stroke-[2.5]" />
                  </button>
                )}
              </div>

              {/* Custom Dropdown Fighter B */}
              <div className={`relative ${fighterBOpen ? 'z-30' : 'z-10'}`}>
                <button
                  type="button"
                  onClick={() => { setFighterBOpen(p => !p); setFighterAOpen(false); }}
                  className={`w-full min-h-[44px] flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white dark:bg-navy-900 border text-left transition-all focus:outline-none shadow-xs cursor-pointer touch-manipulation active:scale-98 ${fighterBOpen ? 'border-indigo-500 ring-2 ring-indigo-500/20' : 'border-slate-200 dark:border-navy-700 hover:border-indigo-400'
                    }`}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <User className="w-4 h-4 text-indigo-500 shrink-0" />
                    {studentB ? (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2 min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0 truncate">
                          <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-mono font-black text-[10px] shrink-0">
                            #{studentB.college_rank || '—'}
                          </span>
                          <span className="text-xs font-black text-slate-900 dark:text-white break-words">{studentB.name}</span>
                          <span className="text-[10px] text-slate-600 dark:text-slate-300 font-mono shrink-0">({studentB.reg_no})</span>
                        </div>
                        <div className="shrink-0 self-start sm:self-auto">
                          <span className="text-[10px] font-black px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 whitespace-nowrap">
                            {studentB.stats?.total_solved || 0} Solved
                          </span>
                        </div>
                      </div>
                    ) : (
                      <span className="text-xs font-extrabold text-slate-400">Select Fighter B</span>
                    )}
                  </div>
                  <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform shrink-0 ${fighterBOpen ? 'rotate-180' : ''}`} />
                </button>

                {/* Desktop Dropdown Fighter B */}
                {fighterBOpen && !isMobile && (
                  <div className="absolute z-[200] top-full left-0 right-0 mt-1 bg-white dark:bg-navy-950 border border-indigo-200 dark:border-navy-700 rounded-xl shadow-xl max-h-72 overflow-y-auto divide-y divide-gray-100 dark:divide-navy-800">
                    {filteredStudentsB.length === 0 ? (
                      <div className="p-4 text-center text-xs font-bold text-slate-600 dark:text-slate-300">No matching student found</div>
                    ) : (
                      filteredStudentsB.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => { handleSelectB(Number(s.id)); setFighterBOpen(false); }}
                          className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${studentBId === s.id ? 'bg-indigo-50/70 dark:bg-indigo-950/60' : 'hover:bg-slate-50 dark:hover:bg-navy-900'
                            }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-mono font-black text-[10px] shrink-0">
                              #{s.college_rank || '—'}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className={`text-xs break-words ${studentBId === s.id ? 'font-black text-indigo-700 dark:text-indigo-300' : 'font-bold text-slate-900 dark:text-white'}`}>
                                {s.name}
                              </p>
                              <p className="text-[10px] text-slate-400 font-mono truncate">
                                {s.reg_no} - {s.department?.code || 'DEPT'}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[10px] font-black px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                              {s.stats?.total_solved || 0} Solved
                            </span>
                            {studentBId === s.id && <Check className="w-3.5 h-3.5 text-indigo-500 shrink-0" />}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}

                {/* Mobile Bottom Sheet Drawer for Fighter B */}
                {fighterBOpen && isMobile && createPortal(
                  <div className="fixed inset-0 z-[10000000] flex flex-col justify-end isolate">
                    <div
                      className="fixed inset-0 bg-slate-950/85 dark:bg-black/90 backdrop-blur-md transition-opacity animate-fade-in"
                      onClick={() => setFighterBOpen(false)}
                    />
                    <div
                      className="relative z-10 w-full max-h-[85dvh] bg-white dark:bg-navy-950 rounded-t-[32px] border-t border-slate-200/90 dark:border-navy-800 shadow-[0_-12px_45px_rgba(0,0,0,0.35)] flex flex-col animate-slide-up-drawer overflow-hidden"
                      style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom, 20px))' }}
                      role="dialog"
                      aria-modal="true"
                      data-bottom-sheet="true"
                    >
                      <SwipeHandle onClose={() => setFighterBOpen(false)} className="pt-3 pb-1" pillClassName="bg-slate-300 dark:bg-navy-700" />

                      <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100 dark:border-navy-800/80 shrink-0">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 border border-indigo-100 dark:border-indigo-900/50">
                            <User size={18} />
                          </div>
                          <div className="min-w-0">
                            <h3 className="font-black text-base text-slate-900 dark:text-white truncate">
                              Select Fighter 2 (Student B)
                            </h3>
                            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              {studentB ? `Current: ${studentB.name}` : `${filteredStudentsB.length} students available`}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setFighterBOpen(false)}
                          className="w-8 h-8 rounded-full bg-slate-100 dark:bg-navy-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                        >
                          <X size={18} />
                        </button>
                      </div>

                      <div className="px-4 pt-3 pb-2 shrink-0">
                        <div className="relative flex items-center">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                          <input
                            type="text"
                            value={searchB}
                            onChange={(e) => setSearchB(e.target.value)}
                            placeholder="Search Student B..."
                            className="w-full pl-9 pr-8 py-2.5 text-xs font-semibold rounded-2xl bg-slate-100 dark:bg-navy-900 border border-slate-200 dark:border-navy-800 text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:outline-none focus:border-indigo-500"
                          />
                          {searchB && (
                            <button
                              type="button"
                              onClick={() => setSearchB('')}
                              className="absolute right-3 text-slate-400 hover:text-slate-600 p-0.5"
                            >
                              <X size={14} />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="overflow-y-auto px-4 py-2 space-y-2 overscroll-contain flex-1">
                        {filteredStudentsB.length === 0 ? (
                          <div className="p-8 text-center text-xs font-bold text-slate-600 dark:text-slate-300">No matching student found</div>
                        ) : (
                          filteredStudentsB.map((s) => {
                            const isSelected = studentBId === s.id;
                            return (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => { handleSelectB(Number(s.id)); setFighterBOpen(false); }}
                                className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl text-sm font-bold transition-all cursor-pointer ${isSelected
                                  ? 'bg-brand-600 text-white'
                                  : 'text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-[#1C2029] border border-slate-200 dark:border-white/[0.08]'
                                  }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span className={`px-2 py-0.5 rounded-md font-mono font-black text-[10px] shrink-0 ${isSelected ? 'bg-white/20 text-white' : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                                    }`}>
                                    #{s.college_rank || '—'}
                                  </span>
                                  <div className="min-w-0 text-left">
                                    <p className="break-words font-extrabold text-xs">{s.name}</p>
                                    <p className={`text-[10px] font-mono ${isSelected ? 'text-indigo-100' : 'text-slate-400'}`}>
                                      {s.reg_no} - {s.department?.code || 'DEPT'}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className={`text-[10px] font-black px-2 py-0.5 rounded ${isSelected ? 'bg-white/20 text-white' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                                    }`}>
                                    {s.stats?.total_solved || 0} Solved
                                  </span>
                                  {isSelected && <Check size={18} strokeWidth={3} />}
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>,
                  document.body
                )}
              </div>

              {/* Quick Select Preset Buttons */}
              <div className="flex items-center gap-1.5 pt-1 overflow-x-auto custom-scrollbar max-w-full pb-0.5">
                <span className="text-[10px] text-slate-400 font-bold shrink-0">Quick Select:</span>
                {(filteredStudentsB.filter(s => s.id !== studentAId).length > 0
                  ? filteredStudentsB.filter(s => s.id !== studentAId)
                  : filteredStudentsB
                ).slice(0, 3).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleSelectB(Number(s.id))}
                    className="px-2.5 py-1 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-[10px] font-black border border-indigo-500/20 hover:bg-indigo-500 hover:text-white transition-all cursor-pointer flex items-center space-x-1 whitespace-nowrap shrink-0"
                  >
                    <span>{s.name} (#{s.college_rank || '—'})</span>
                  </button>
                ))}
              </div>
            </div>

          </div>

          {/* Head-to-Head Visual Battle Cards */}
          {studentA && studentB ? (
            <div className="space-y-5 sm:space-y-8">

              {/* Winner Banner */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/[0.08] text-center shadow-sm">
                <div className="flex items-center justify-center space-x-2 text-slate-900 dark:text-white font-bold text-xs sm:text-sm tracking-tight">
                  <Award className="w-4 h-4 sm:w-5 sm:h-5 text-amber-500 shrink-0" />
                  <span>
                    {battleResult?.winner === 'A'
                      ? `${studentA.name} leads by +${battleResult.margin} Solved`
                      : battleResult?.winner === 'B'
                        ? `${studentB.name} leads by +${battleResult.margin} Solved`
                        : 'Equal Total Solved Count'}
                  </span>
                </div>
              </div>

              {/* Mobile View: Clean Matte Head-to-Head Comparison (< lg) */}
              <div className="block lg:hidden space-y-4">
                {/* Compact Matchup Bar */}
                <div className="p-3.5 rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/[0.08] shadow-sm space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    {/* Student A Mini Pill */}
                    <div className={`flex items-center gap-2 min-w-0 flex-1 min-h-[54px] p-2 rounded-xl transition-colors ${battleResult?.winner === 'A'
                      ? 'bg-slate-50 dark:bg-[#1C2029] border border-slate-300 dark:border-white/20'
                      : 'bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]'
                      }`}>
                      <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-xs text-white shrink-0">
                        {studentA.name.split(' ').map(n => n[0]).join('').slice(0, 2)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-xs text-slate-900 dark:text-white truncate">{studentA.name}</p>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono block truncate">#{studentA.college_rank || '—'} · {studentA.department?.code}</span>
                      </div>
                    </div>

                    {/* VS Emblem */}
                    <div className="shrink-0 w-7 h-7 rounded-full bg-slate-100 dark:bg-[#1C2029] border border-slate-200 dark:border-white/10 flex items-center justify-center text-slate-500 dark:text-slate-300 font-bold text-[10px]">
                      VS
                    </div>

                    {/* Student B Mini Pill */}
                    <div className={`flex items-center gap-2 min-w-0 flex-1 min-h-[54px] p-2 rounded-xl transition-colors ${battleResult?.winner === 'B'
                      ? 'bg-slate-50 dark:bg-[#1C2029] border border-slate-300 dark:border-white/20'
                      : 'bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]'
                      }`}>
                      <div className="min-w-0 flex-1 text-right">
                        <p className="font-bold text-xs text-slate-900 dark:text-white truncate">{studentB.name}</p>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono block truncate">#{studentB.college_rank || '—'} · {studentB.department?.code}</span>
                      </div>
                      <div className="w-8 h-8 rounded-lg bg-teal-600 flex items-center justify-center font-bold text-xs text-white shrink-0">
                        {studentB.name.split(' ').map(n => n[0]).join('').slice(0, 2)}
                      </div>
                    </div>
                  </div>

                  {/* Segmented View Switcher */}
                  <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-slate-100 dark:border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => setMobileStudentTab('MATRIX')}
                      className={`min-h-[36px] flex items-center justify-center py-1.5 px-2 rounded-xl text-[11px] font-bold transition-colors cursor-pointer truncate ${mobileStudentTab === 'MATRIX'
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-[#1C2029] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                    >
                      Side-by-Side
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileStudentTab('FIGHTER_A')}
                      className={`min-h-[36px] flex items-center justify-center py-1.5 px-2 rounded-xl text-[11px] font-bold transition-colors cursor-pointer truncate ${mobileStudentTab === 'FIGHTER_A'
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 dark:bg-[#1C2029] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                    >
                      {studentA.name.split(' ')[0]} Card
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileStudentTab('FIGHTER_B')}
                      className={`min-h-[36px] flex items-center justify-center py-1.5 px-2 rounded-xl text-[11px] font-bold transition-colors cursor-pointer truncate ${mobileStudentTab === 'FIGHTER_B'
                        ? 'bg-teal-600 text-white'
                        : 'bg-slate-100 dark:bg-[#1C2029] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                    >
                      {studentB.name.split(' ')[0]} Card
                    </button>
                  </div>
                </div>

                {/* Mobile Tab 1: Clean Side-by-Side Comparison Matrix */}
                {mobileStudentTab === 'MATRIX' && (
                  <div className="p-4 rounded-2xl sm:rounded-3xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/[0.08] shadow-sm space-y-2.5">
                    <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-white/[0.06] text-[10px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5 text-slate-800 dark:text-slate-200 truncate max-w-[38%]">
                        <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                        <span className="truncate">{studentA.name.split(' ')[0]}</span>
                      </span>
                      <span>METRIC BREAKDOWN</span>
                      <span className="inline-flex items-center justify-end gap-1.5 text-slate-800 dark:text-slate-200 truncate max-w-[38%]">
                        <span className="truncate">{studentB.name.split(' ')[0]}</span>
                        <span className="w-2 h-2 rounded-full bg-teal-500 shrink-0" />
                      </span>
                    </div>

                    {/* Metric 1: Total Solved */}
                    <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className={`font-mono text-sm ${(studentA.stats?.total_solved || 0) >= (studentB.stats?.total_solved || 0) ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                          {studentA.stats?.total_solved || 0}
                        </span>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Total Solved</span>
                        <span className={`font-mono text-sm ${(studentB.stats?.total_solved || 0) >= (studentA.stats?.total_solved || 0) ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                          {studentB.stats?.total_solved || 0}
                        </span>
                      </div>
                      <div className="flex h-2 gap-0.5 rounded-full overflow-hidden bg-slate-200 dark:bg-white/[0.06]">
                        <div style={{ width: `${((studentA.stats?.total_solved || 0) / Math.max((studentA.stats?.total_solved || 0) + (studentB.stats?.total_solved || 0), 1)) * 100}%` }} className="bg-blue-500 rounded-l-full" />
                        <div style={{ width: `${((studentB.stats?.total_solved || 0) / Math.max((studentA.stats?.total_solved || 0) + (studentB.stats?.total_solved || 0), 1)) * 100}%` }} className="bg-teal-500 rounded-r-full" />
                      </div>
                    </div>

                    {/* Metric 2: Contest Rating & Global Rank */}
                    <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-xs">
                      <span className="text-slate-900 dark:text-white font-mono font-bold">
                        {formatContestRating(studentA.stats?.contest_rating, 'Unrated', (studentA.stats as any)?.attended_contests_count)}
                      </span>
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">Contest Rating</span>
                      <span className="text-slate-900 dark:text-white font-mono font-bold">
                        {formatContestRating(studentB.stats?.contest_rating, 'Unrated', (studentB.stats as any)?.attended_contests_count)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-xs">
                      <span className="text-slate-900 dark:text-white font-mono font-bold">
                        {(() => {
                          const gr = peerTopicsMap[Number(studentA.id)]?.global_rank ?? (studentA as any).global_rank ?? studentA.stats?.contest_global_ranking ?? studentA.stats?.public_profile_ranking;
                          return gr && Number(gr) > 0 ? `#${Number(gr).toLocaleString()}` : 'Unranked';
                        })()}
                      </span>
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">LeetCode Rank</span>
                      <span className="text-slate-900 dark:text-white font-mono font-bold">
                        {(() => {
                          const gr = peerTopicsMap[Number(studentB.id)]?.global_rank ?? (studentB as any).global_rank ?? studentB.stats?.contest_global_ranking ?? studentB.stats?.public_profile_ranking;
                          return gr && Number(gr) > 0 ? `#${Number(gr).toLocaleString()}` : 'Unranked';
                        })()}
                      </span>
                    </div>

                    {/* Metric 3: Easy / Medium / Hard Breakdown */}
                    <div className="grid grid-cols-3 gap-2 text-center text-xs">
                      {[
                        { label: 'Easy', dot: 'bg-emerald-500', a: studentA.stats?.easy_solved || 0, b: studentB.stats?.easy_solved || 0 },
                        { label: 'Medium', dot: 'bg-amber-500', a: studentA.stats?.medium_solved || 0, b: studentB.stats?.medium_solved || 0 },
                        { label: 'Hard', dot: 'bg-rose-500', a: studentA.stats?.hard_solved || 0, b: studentB.stats?.hard_solved || 0 },
                      ].map((tier) => (
                        <div key={tier.label} className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                          <p className="inline-flex items-center justify-center gap-1 text-[9px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">
                            <span className={`w-1.5 h-1.5 rounded-full ${tier.dot}`} />
                            <span>{tier.label}</span>
                          </p>
                          <div className="flex items-center justify-between font-mono text-xs mt-1">
                            <span className={tier.a >= tier.b ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}>{tier.a}</span>
                            <span className="text-slate-400 dark:text-slate-600 text-[10px]">/</span>
                            <span className={tier.b >= tier.a ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}>{tier.b}</span>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Metric 4: College Rank */}
                    <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-xs">
                      <span className="px-2 py-0.5 rounded-md bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 font-mono font-bold text-[11px]">
                        #{studentA.college_rank || '—'}
                      </span>
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">College Rank</span>
                      <span className="px-2 py-0.5 rounded-md bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 font-mono font-bold text-[11px]">
                        #{studentB.college_rank || '—'}
                      </span>
                    </div>

                    {/* Metric 5: Weekly Solved Progress */}
                    <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-xs">
                      <span className="text-slate-900 dark:text-white font-mono font-bold">
                        +{studentA.weekly_progress || 0}
                      </span>
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">Weekly Progress</span>
                      <span className="text-slate-900 dark:text-white font-mono font-bold">
                        +{studentB.weekly_progress || 0}
                      </span>
                    </div>
                  </div>
                )}

                {/* Mobile Tab 2: Fighter A Card */}
                {mobileStudentTab === 'FIGHTER_A' && (
                  <div className={`bg-white dark:bg-[#16191F] rounded-2xl sm:rounded-3xl border p-5 flex flex-col space-y-5 shadow-sm ${battleResult?.winner === 'A'
                    ? 'border-amber-500/40 ring-1 ring-amber-500/20'
                    : 'border-slate-200 dark:border-white/[0.08]'
                    }`}>
                    <div className="flex items-center justify-between">
                      <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-600 text-white">
                        Rank #{studentA.college_rank || '—'}
                      </span>
                      <span className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-[#1C2029] text-slate-600 dark:text-slate-300 font-mono font-semibold text-xs border border-slate-200 dark:border-white/[0.08]">
                        {studentA.department?.code} · {String(studentA.year_level || '').replace(/\s*Year$/i, '')} Year
                      </span>
                    </div>

                    <div className="text-center space-y-2.5">
                      <div className="w-20 h-20 mx-auto rounded-full bg-blue-600 text-white font-bold text-2xl flex items-center justify-center border-2 border-white/15">
                        {studentA.name.split(' ').map(n => n[0]).join('').slice(0, 2)}
                      </div>
                      <div>
                        <h3 className="font-bold text-lg text-slate-900 dark:text-white break-words max-w-[260px] mx-auto">
                          {studentA.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono font-semibold mt-0.5">
                          {studentA.reg_no}
                        </p>
                      </div>
                    </div>

                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-center">
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">Total Problems Solved</p>
                      <h4 className="text-3xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
                        {studentA.stats?.total_solved || 0}
                      </h4>
                    </div>

                    {/* Difficulty Stats Breakdown */}
                    <div className="grid grid-cols-3 gap-2 text-center text-xs">
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[9px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          <span>Easy</span>
                        </p>
                        <p className="text-base font-bold text-slate-900 dark:text-white mt-0.5 font-mono">{studentA.stats?.easy_solved || 0}</p>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[9px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                          <span>Medium</span>
                        </p>
                        <p className="text-base font-bold text-slate-900 dark:text-white mt-0.5 font-mono">{studentA.stats?.medium_solved || 0}</p>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[9px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                          <span>Hard</span>
                        </p>
                        <p className="text-base font-bold text-slate-900 dark:text-white mt-0.5 font-mono">{studentA.stats?.hard_solved || 0}</p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Mobile Tab 3: Fighter B Card */}
                {mobileStudentTab === 'FIGHTER_B' && (
                  <div className={`bg-white dark:bg-[#16191F] rounded-2xl sm:rounded-3xl border p-5 flex flex-col space-y-5 shadow-sm ${battleResult?.winner === 'B'
                    ? 'border-amber-500/40 ring-1 ring-amber-500/20'
                    : 'border-slate-200 dark:border-white/[0.08]'
                    }`}>
                    <div className="flex items-center justify-between">
                      <span className="px-3 py-1 rounded-full text-xs font-bold bg-teal-600 text-white">
                        Rank #{studentB.college_rank || '—'}
                      </span>
                      <span className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-[#1C2029] text-slate-600 dark:text-slate-300 font-mono font-semibold text-xs border border-slate-200 dark:border-white/[0.08]">
                        {studentB.department?.code} · {String(studentB.year_level || '').replace(/\s*Year$/i, '')} Year
                      </span>
                    </div>

                    <div className="text-center space-y-2.5">
                      <div className="w-20 h-20 mx-auto rounded-full bg-teal-600 text-white font-bold text-2xl flex items-center justify-center border-2 border-white/15">
                        {studentB.name.split(' ').map(n => n[0]).join('').slice(0, 2)}
                      </div>
                      <div>
                        <h3 className="font-bold text-lg text-slate-900 dark:text-white break-words max-w-[260px] mx-auto">
                          {studentB.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono font-semibold mt-0.5">
                          {studentB.reg_no}
                        </p>
                      </div>
                    </div>

                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-center">
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">Total Problems Solved</p>
                      <h4 className="text-3xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
                        {studentB.stats?.total_solved || 0}
                      </h4>
                    </div>

                    {/* Difficulty Stats Breakdown */}
                    <div className="grid grid-cols-3 gap-2 text-center text-xs">
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[9px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          <span>Easy</span>
                        </p>
                        <p className="text-base font-bold text-slate-900 dark:text-white mt-0.5 font-mono">{studentB.stats?.easy_solved || 0}</p>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[9px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                          <span>Medium</span>
                        </p>
                        <p className="text-base font-bold text-slate-900 dark:text-white mt-0.5 font-mono">{studentB.stats?.medium_solved || 0}</p>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[9px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                          <span>Hard</span>
                        </p>
                        <p className="text-base font-bold text-slate-900 dark:text-white mt-0.5 font-mono">{studentB.stats?.hard_solved || 0}</p>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Desktop Cards Comparison Grid (Hidden on Mobile) */}
              <div className="hidden lg:grid grid-cols-1 lg:grid-cols-7 gap-4 lg:gap-6 items-center relative">

                {/* Student A Card (3 cols) */}
                <div className={`lg:col-span-3 relative z-10 h-full bg-white dark:bg-[#16191F] rounded-3xl border p-6 lg:p-8 flex flex-col justify-between space-y-8 shadow-sm ${battleResult?.winner === 'A'
                  ? 'border-amber-500/40 ring-1 ring-amber-500/20'
                  : 'border-slate-200 dark:border-white/[0.08]'
                  }`}>
                    <div className="flex items-center justify-between relative z-10">
                      <span className="px-3.5 py-1 rounded-full text-xs font-bold tracking-wide bg-blue-600 text-white">
                        Rank #{studentA.college_rank || '—'}
                      </span>
                      <span className="px-3 py-1 rounded-xl bg-slate-100 dark:bg-[#1C2029] text-slate-600 dark:text-slate-300 font-mono font-semibold text-xs border border-slate-200 dark:border-white/[0.08]">
                        {studentA.department?.code} · {String(studentA.year_level || '').replace(/\s*Year$/i, '')} Year
                      </span>
                    </div>

                    <div className="text-center space-y-3.5 relative z-10">
                      <div className="relative w-24 h-24 mx-auto">
                        <div className="w-full h-full rounded-full bg-blue-600 text-white font-bold text-3xl flex items-center justify-center border-2 border-white/15">
                          {studentA.name.split(' ').map(n => n[0]).join('').slice(0, 2)}
                        </div>
                      </div>
                      <div>
                        <h3 className="font-bold text-xl text-slate-900 dark:text-white break-words max-w-[280px] mx-auto tracking-tight">
                          {studentA.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono font-semibold mt-1">
                          {studentA.reg_no}
                        </p>
                      </div>
                      {studentA.username && (
                        <a
                          href={`https://leetcode.com/u/${studentA.username}/`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center justify-center space-x-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-blue-500 transition-colors font-mono font-semibold bg-slate-50 dark:bg-[#1C2029] px-3 py-1 rounded-full border border-slate-200 dark:border-white/[0.08]"
                        >
                          <span>@{studentA.username}</span>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        </a>
                      )}
                    </div>

                    <div className="relative z-10">
                      <div className="p-5 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-center">
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-bold uppercase tracking-widest">Total Problems Solved</p>
                        <h4 className="text-4xl font-black text-slate-900 dark:text-white mt-1.5 tracking-tight tabular-nums">
                          {studentA.stats?.total_solved || 0}
                        </h4>
                      </div>
                    </div>

                    {/* Difficulty Stats Breakdown */}
                    <div className="grid grid-cols-3 gap-3 text-center text-xs relative z-10">
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold mb-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          <span>Easy</span>
                        </p>
                        <p className="text-lg font-bold text-slate-900 dark:text-white font-mono">{studentA.stats?.easy_solved || 0}</p>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold mb-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                          <span>Medium</span>
                        </p>
                        <p className="text-lg font-bold text-slate-900 dark:text-white font-mono">{studentA.stats?.medium_solved || 0}</p>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold mb-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                          <span>Hard</span>
                        </p>
                        <p className="text-lg font-bold text-slate-900 dark:text-white font-mono">{studentA.stats?.hard_solved || 0}</p>
                      </div>
                    </div>

                    {/* Extended Metrics: Contest Rating & Global Rank */}
                    <div className="grid grid-cols-3 gap-2.5 text-center text-xs relative z-10">
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] flex flex-col justify-center">
                        <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Contest Rating</p>
                        <p className="text-base font-bold mt-1 text-slate-900 dark:text-white font-mono flex justify-center items-center gap-1">
                          <Award className="w-3.5 h-3.5 text-amber-500" />
                          {formatContestRating(studentA.stats?.contest_rating, 'Unrated', (studentA.stats as any)?.attended_contests_count)}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] flex flex-col justify-center">
                        <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Global Rank</p>
                        <p className="text-sm font-bold mt-1 text-slate-900 dark:text-white font-mono truncate">
                          {(() => {
                            const gr = peerTopicsMap[Number(studentA.id)]?.global_rank ?? (studentA as any).global_rank ?? studentA.stats?.contest_global_ranking ?? studentA.stats?.public_profile_ranking;
                            return gr && Number(gr) > 0 ? `#${Number(gr).toLocaleString()}` : 'Unranked';
                          })()}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] flex flex-col justify-center">
                        <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Weekly Delta</p>
                        <p className="text-base font-bold mt-1 text-slate-900 dark:text-white font-mono flex justify-center items-center gap-1">
                          <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
                          +{studentA.weekly_progress || 0}
                        </p>
                      </div>
                    </div>
                </div>

                {/* VS Center Emblem (1 col) */}
                <div className="lg:col-span-1 flex flex-col items-center justify-center space-y-3 py-6 lg:py-0 relative z-20">
                  <div className="w-16 h-16 rounded-full bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/10 flex items-center justify-center shadow-sm">
                    <span className="text-slate-700 dark:text-slate-200 font-black text-xl tracking-tight">
                      VS
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-px bg-slate-300 dark:bg-white/10" />
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-[0.2em]">Matchup</span>
                    <div className="w-8 h-px bg-slate-300 dark:bg-white/10" />
                  </div>
                </div>

                {/* Student B Card (3 cols) */}
                <div className={`lg:col-span-3 relative z-10 h-full bg-white dark:bg-[#16191F] rounded-3xl border p-6 lg:p-8 flex flex-col justify-between space-y-8 shadow-sm ${battleResult?.winner === 'B'
                  ? 'border-amber-500/40 ring-1 ring-amber-500/20'
                  : 'border-slate-200 dark:border-white/[0.08]'
                  }`}>
                    <div className="flex items-center justify-between relative z-10">
                      <span className="px-3.5 py-1 rounded-full text-xs font-bold tracking-wide bg-teal-600 text-white">
                        Rank #{studentB.college_rank || '—'}
                      </span>
                      <span className="px-3 py-1 rounded-xl bg-slate-100 dark:bg-[#1C2029] text-slate-600 dark:text-slate-300 font-mono font-semibold text-xs border border-slate-200 dark:border-white/[0.08]">
                        {studentB.department?.code} · {String(studentB.year_level || '').replace(/\s*Year$/i, '')} Year
                      </span>
                    </div>

                    <div className="text-center space-y-3.5 relative z-10">
                      <div className="relative w-24 h-24 mx-auto">
                        <div className="w-full h-full rounded-full bg-teal-600 text-white font-bold text-3xl flex items-center justify-center border-2 border-white/15">
                          {studentB.name.split(' ').map(n => n[0]).join('').slice(0, 2)}
                        </div>
                      </div>
                      <div>
                        <h3 className="font-bold text-xl text-slate-900 dark:text-white break-words max-w-[280px] mx-auto tracking-tight">
                          {studentB.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono font-semibold mt-1">
                          {studentB.reg_no}
                        </p>
                      </div>
                      {studentB.username && (
                        <a
                          href={`https://leetcode.com/u/${studentB.username}/`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center justify-center space-x-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-teal-500 transition-colors font-mono font-semibold bg-slate-50 dark:bg-[#1C2029] px-3 py-1 rounded-full border border-slate-200 dark:border-white/[0.08]"
                        >
                          <span>@{studentB.username}</span>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        </a>
                      )}
                    </div>

                    <div className="relative z-10">
                      <div className="p-5 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-center">
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-bold uppercase tracking-widest">Total Problems Solved</p>
                        <h4 className="text-4xl font-black text-slate-900 dark:text-white mt-1.5 tracking-tight tabular-nums">
                          {studentB.stats?.total_solved || 0}
                        </h4>
                      </div>
                    </div>

                    {/* Difficulty Stats Breakdown */}
                    <div className="grid grid-cols-3 gap-3 text-center text-xs relative z-10">
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold mb-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          <span>Easy</span>
                        </p>
                        <p className="text-lg font-bold text-slate-900 dark:text-white font-mono">{studentB.stats?.easy_solved || 0}</p>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold mb-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                          <span>Medium</span>
                        </p>
                        <p className="text-lg font-bold text-slate-900 dark:text-white font-mono">{studentB.stats?.medium_solved || 0}</p>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold mb-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                          <span>Hard</span>
                        </p>
                        <p className="text-lg font-bold text-slate-900 dark:text-white font-mono">{studentB.stats?.hard_solved || 0}</p>
                      </div>
                    </div>

                    {/* Extended Metrics: Contest Rating & Global Rank */}
                    <div className="grid grid-cols-3 gap-2.5 text-center text-xs relative z-10">
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] flex flex-col justify-center">
                        <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Contest Rating</p>
                        <p className="text-base font-bold mt-1 text-slate-900 dark:text-white font-mono flex justify-center items-center gap-1">
                          <Award className="w-3.5 h-3.5 text-amber-500" />
                          {formatContestRating(studentB.stats?.contest_rating, 'Unrated', (studentB.stats as any)?.attended_contests_count)}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] flex flex-col justify-center">
                        <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Global Rank</p>
                        <p className="text-sm font-bold mt-1 text-slate-900 dark:text-white font-mono truncate">
                          {(() => {
                            const gr = peerTopicsMap[Number(studentB.id)]?.global_rank ?? (studentB as any).global_rank ?? studentB.stats?.contest_global_ranking ?? studentB.stats?.public_profile_ranking;
                            return gr && Number(gr) > 0 ? `#${Number(gr).toLocaleString()}` : 'Unranked';
                          })()}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] flex flex-col justify-center">
                        <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Weekly Delta</p>
                        <p className="text-base font-bold mt-1 text-slate-900 dark:text-white font-mono flex justify-center items-center gap-1">
                          <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
                          +{studentB.weekly_progress || 0}
                        </p>
                      </div>
                    </div>
                </div>

              </div>

              {/* Side-by-Side Metric Comparison Bars */}
              <div className="bg-white dark:bg-[#16191F] p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.08] space-y-4 sm:space-y-5 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
                  <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center space-x-2">
                    <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500" />
                    <span>Head-to-Head Metric Distribution</span>
                  </h3>
                  <div className="flex items-center gap-4 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                      <span className="truncate max-w-[120px]">{studentA.name}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-teal-500 shrink-0" />
                      <span className="truncate max-w-[120px]">{studentB.name}</span>
                    </span>
                  </div>
                </div>

                <div className="space-y-4 text-xs">

                  {/* Total Solved Bar */}
                  <div className="space-y-1.5">
                    <div className="flex justify-between gap-2">
                      <span className={`font-mono ${(studentA.stats?.total_solved || 0) >= (studentB.stats?.total_solved || 0) ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                        {studentA.stats?.total_solved || 0}
                      </span>
                      <span className="uppercase text-slate-500 dark:text-slate-400 font-bold text-[10px] tracking-wider">Total Solved</span>
                      <span className={`font-mono ${(studentB.stats?.total_solved || 0) >= (studentA.stats?.total_solved || 0) ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                        {studentB.stats?.total_solved || 0}
                      </span>
                    </div>
                    <div className="flex h-2.5 gap-0.5 rounded-full overflow-hidden bg-slate-100 dark:bg-white/[0.06]">
                      <div
                        style={{ width: `${((studentA.stats?.total_solved || 0) / Math.max((studentA.stats?.total_solved || 0) + (studentB.stats?.total_solved || 0), 1)) * 100}%` }}
                        className="bg-blue-500 rounded-l-full"
                      />
                      <div
                        style={{ width: `${((studentB.stats?.total_solved || 0) / Math.max((studentA.stats?.total_solved || 0) + (studentB.stats?.total_solved || 0), 1)) * 100}%` }}
                        className="bg-teal-500 rounded-r-full"
                      />
                    </div>
                  </div>

                  {/* Contest Rating Bar */}
                  {(() => {
                    const ratA = getValidContestRating(studentA.stats?.contest_rating, (studentA.stats as any)?.attended_contests_count) ?? 0;
                    const ratB = getValidContestRating(studentB.stats?.contest_rating, (studentB.stats as any)?.attended_contests_count) ?? 0;
                    const sumRat = ratA + ratB;
                    return (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex justify-between gap-2">
                          <span className={`font-mono ${ratA >= ratB ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                            {formatContestRating(studentA.stats?.contest_rating, 'Unrated', (studentA.stats as any)?.attended_contests_count)}
                          </span>
                          <span className="uppercase text-slate-500 dark:text-slate-400 font-bold text-[10px] tracking-wider">Contest Rating</span>
                          <span className={`font-mono ${ratB >= ratA ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                            {formatContestRating(studentB.stats?.contest_rating, 'Unrated', (studentB.stats as any)?.attended_contests_count)}
                          </span>
                        </div>
                        <div className="flex h-2.5 gap-0.5 rounded-full overflow-hidden bg-slate-100 dark:bg-white/[0.06]">
                          <div
                            style={{ width: `${sumRat > 0 ? (ratA / sumRat) * 100 : 50}%` }}
                            className="bg-blue-500 rounded-l-full"
                          />
                          <div
                            style={{ width: `${sumRat > 0 ? (ratB / sumRat) * 100 : 50}%` }}
                            className="bg-teal-500 rounded-r-full"
                          />
                        </div>
                      </div>
                    );
                  })()}

                  {/* Difficulty Tier Breakdown Bars (Easy / Medium / Hard) */}
                  {[
                    { key: 'easy_solved' as const, label: 'Easy Solved' },
                    { key: 'medium_solved' as const, label: 'Medium Solved' },
                    { key: 'hard_solved' as const, label: 'Hard Solved' },
                  ].map((tier) => {
                    const vA = studentA.stats?.[tier.key] || 0;
                    const vB = studentB.stats?.[tier.key] || 0;
                    const sumV = vA + vB;
                    return (
                      <div key={tier.key} className="space-y-1.5 pt-1">
                        <div className="flex justify-between gap-2">
                          <span className={`font-mono ${vA >= vB ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>{vA}</span>
                          <span className="uppercase text-slate-500 dark:text-slate-400 font-bold text-[10px] tracking-wider">{tier.label}</span>
                          <span className={`font-mono ${vB >= vA ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>{vB}</span>
                        </div>
                        <div className="flex h-2.5 gap-0.5 rounded-full overflow-hidden bg-slate-100 dark:bg-white/[0.06]">
                          <div style={{ width: `${sumV > 0 ? (vA / sumV) * 100 : 50}%` }} className="bg-blue-500 rounded-l-full" />
                          <div style={{ width: `${sumV > 0 ? (vB / sumV) * 100 : 50}%` }} className="bg-teal-500 rounded-r-full" />
                        </div>
                      </div>
                    );
                  })}

                  {/* Official DSA Topic Proficiency Head-to-Head (Real LeetCodeTopicStats) */}
                  {(() => {
                    const tA = peerTopicsMap[Number(studentA.id)]?.topics || [];
                    const tB = peerTopicsMap[Number(studentB.id)]?.topics || [];
                    const topicSet = new Map<string, { name: string; a: number; b: number }>();
                    tA.forEach(t => topicSet.set(t.topic_name, { name: t.topic_name, a: t.problems_solved, b: 0 }));
                    tB.forEach(t => {
                      const prev = topicSet.get(t.topic_name);
                      if (prev) prev.b = t.problems_solved;
                      else topicSet.set(t.topic_name, { name: t.topic_name, a: 0, b: t.problems_solved });
                    });
                    const merged = Array.from(topicSet.values())
                      .sort((x, y) => (y.a + y.b) - (x.a + x.b))
                      .slice(0, 6);
                    if (merged.length === 0) return null;
                    return (
                      <div className="pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-2.5">
                        <p className="uppercase text-slate-500 dark:text-slate-400 font-bold text-[10px] text-center tracking-wider">
                          Verified DSA Topic Proficiency
                        </p>
                        {merged.map((t) => {
                          const sSum = t.a + t.b;
                          return (
                            <div key={t.name} className="space-y-1">
                              <div className="flex justify-between text-[11px]">
                                <span className={`font-mono ${t.a >= t.b ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>{t.a}</span>
                                <span className="font-semibold text-slate-700 dark:text-slate-300">{t.name}</span>
                                <span className={`font-mono ${t.b >= t.a ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>{t.b}</span>
                              </div>
                              <div className="flex h-2 gap-0.5 rounded-full overflow-hidden bg-slate-100 dark:bg-white/[0.06]">
                                <div style={{ width: `${sSum > 0 ? (t.a / sSum) * 100 : 50}%` }} className="bg-blue-500 rounded-l-full" />
                                <div style={{ width: `${sSum > 0 ? (t.b / sSum) * 100 : 50}%` }} className="bg-teal-500 rounded-r-full" />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}

                </div>
              </div>

            </div>
          ) : (
            <div className="glass-card p-8 sm:p-10 rounded-3xl border border-slate-200 dark:border-slate-800 text-center space-y-3 shadow-lg">
              <Users className="w-10 h-10 text-brand-500 mx-auto opacity-80" />
              <h4 className="text-base font-black text-slate-800 dark:text-slate-100">
                {students.length === 0
                  ? 'No Candidates Match the Selected Filters'
                  : 'At Least 2 Candidates Needed for Head-to-Head Comparison'}
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {students.length === 0
                  ? 'No students matched the selected Campus, Department, or Academic Year filter. Adjust or reset the cohort filter above.'
                  : `Only 1 candidate (${students[0].name}) matched this filter. Widen the Campus, Department, or Year filter to compare two fighters.`}
              </p>
              {hasActiveCohortFilter && (
                <button
                  type="button"
                  onClick={resetCohortFilters}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black shadow-sm transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reset Cohort Filters</span>
                </button>
              )}
            </div>
          )}

        </div>
      )}

      {/* MULTI-LEVEL GROUP COMPARISON MODE (DEPT + YEAR COMBO, DEPT, YEAR & SECTION) */}
      {compareMode === 'GROUP' && (
        <div className="space-y-6">

          {/* Group Dimension & Selector Bar */}
          <div className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#16191F] space-y-4 sm:space-y-6 shadow-sm relative z-10">

            {/* Dimension Sub-Tabs (Department & Year Combo vs Department vs Year Level vs Section) */}
            <div className="flex items-center justify-between flex-wrap gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div className="min-w-0">
                <h3 className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-white flex items-center space-x-2">
                  <Building2 className="w-4 h-4 sm:w-5 sm:h-5 text-brand-500 shrink-0" />
                  <span>Choose Group Comparison Dimension</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">Compare aggregate metrics across Departments, Academic Years, Batches, and Cohort Sections.</p>
              </div>

              {/* Sub-Dimension Tabs */}
              <div className="w-full sm:w-auto grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 bg-slate-100 dark:bg-[#1C2029] p-1.5 rounded-2xl border border-slate-200 dark:border-white/[0.08]">

                <button
                  type="button"
                  onClick={() => handleDimensionChange('DEPT_YEAR')}
                  className={`min-h-[38px] flex items-center justify-center sm:justify-start gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-colors cursor-pointer ${groupDimension === 'DEPT_YEAR'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/[0.06]'
                    }`}
                >
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">By Dept & Year Batch</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleDimensionChange('DEPT')}
                  className={`min-h-[38px] flex items-center justify-center sm:justify-start gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-colors cursor-pointer ${groupDimension === 'DEPT'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/[0.06]'
                    }`}
                >
                  <Building2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">By Dept (All Years)</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleDimensionChange('YEAR')}
                  className={`min-h-[38px] flex items-center justify-center sm:justify-start gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-colors cursor-pointer ${groupDimension === 'YEAR'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/[0.06]'
                    }`}
                >
                  <GraduationCap className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">By Academic Year</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleDimensionChange('SECTION')}
                  className={`min-h-[38px] flex items-center justify-center sm:justify-start gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-colors cursor-pointer ${groupDimension === 'SECTION'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/[0.06]'
                    }`}
                >
                  <School className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">By Section</span>
                </button>
              </div>
            </div>

            {/* Select Group A vs Group B Dropdowns */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">

              {/* Group A Selector — Premium Institutional GlobalFilter */}
              <div className="space-y-1.5 min-w-0">
                <label className="block text-[11px] font-black text-brand-600 dark:text-brand-400 uppercase tracking-wide">
                  Select {groupDimension === 'DEPT_YEAR' ? 'Dept & Year Batch' : groupDimension === 'DEPT' ? 'Department' : groupDimension === 'YEAR' ? 'Academic Year' : 'Section'} A
                </label>
                <GlobalFilter
                  value={groupAKey}
                  onChange={(val) => setGroupAKey(val)}
                  dropdownWidth="w-full sm:w-[440px]"
                  searchPlaceholder={`Search ${groupDimension === 'DEPT_YEAR' ? 'Dept & Year' : 'Group A'}...`}
                  options={groupOptions.map(g => ({
                    value: g.key,
                    label: g.label,
                    pillText: g.pillText || 'GRP'
                  }))}
                  icon={<Building2 className="w-4 h-4 text-brand-500" />}
                />

                {groupOptions.length > 0 && (
                  <div className="flex items-center gap-1.5 pt-1 flex-wrap">
                    <span className="text-[10px] text-slate-400 font-bold">Quick Pick:</span>
                    {groupOptions.slice(0, 3).map(opt => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setGroupAKey(opt.key)}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${groupAKey === opt.key
                          ? 'bg-brand-500 text-white shadow-xs'
                          : 'bg-brand-500/10 text-brand-600 dark:text-brand-300 hover:bg-brand-500 hover:text-white'
                          }`}
                      >
                        {opt.pillText}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Group B Selector — Premium Institutional GlobalFilter */}
              <div className="space-y-1.5 min-w-0">
                <label className="block text-[11px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wide">
                  Select {groupDimension === 'DEPT_YEAR' ? 'Dept & Year Batch' : groupDimension === 'DEPT' ? 'Department' : groupDimension === 'YEAR' ? 'Academic Year' : 'Section'} B
                </label>
                <GlobalFilter
                  value={groupBKey}
                  onChange={(val) => setGroupBKey(val)}
                  dropdownWidth="w-full sm:w-[440px]"
                  searchPlaceholder={`Search ${groupDimension === 'DEPT_YEAR' ? 'Dept & Year' : 'Group B'}...`}
                  options={groupOptions.map(g => ({
                    value: g.key,
                    label: g.label,
                    pillText: g.pillText || 'GRP'
                  }))}
                  icon={<Building2 className="w-4 h-4 text-indigo-500" />}
                />

                {groupOptions.length > 0 && (
                  <div className="flex items-center gap-1.5 pt-1 flex-wrap">
                    <span className="text-[10px] text-slate-400 font-bold">Quick Pick:</span>
                    {(groupOptions.filter(opt => opt.key !== groupAKey).length > 0
                      ? groupOptions.filter(opt => opt.key !== groupAKey)
                      : groupOptions
                    ).slice(0, 3).map(opt => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setGroupBKey(opt.key)}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${groupBKey === opt.key
                          ? 'bg-indigo-500 text-white shadow-xs'
                          : 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500 hover:text-white'
                          }`}
                      >
                        {opt.pillText}
                      </button>
                    ))}
                  </div>
                )}
              </div>

            </div>
          </div>

          {/* Group Victory Banner & Cards */}
          {groupAData && groupBData ? (
            <div className="space-y-5 sm:space-y-8">

              <div className="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/[0.08] text-center shadow-sm">
                <div className="flex items-center justify-center space-x-2 text-slate-900 dark:text-white font-bold text-xs sm:text-sm tracking-tight">
                  <Award className="w-4 h-4 sm:w-5 sm:h-5 text-amber-500 shrink-0" />
                  <span>
                    {groupWinner?.winner === 'A'
                      ? `${groupAData.label} leads by +${groupWinner.margin} avg / student`
                      : groupWinner?.winner === 'B'
                        ? `${groupBData.label} leads by +${groupWinner.margin} avg / student`
                        : 'Equal Group Average Solved Performance'}
                  </span>
                </div>
              </div>

              {/* Mobile View: Clean Matte Group Matrix & Tabs (< lg) */}
              <div className="block lg:hidden space-y-4">
                {/* Compact Matchup Bar */}
                <div className="p-3.5 rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/[0.08] shadow-sm space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    {/* Group A Mini Pill */}
                    <div className={`flex items-center gap-2 min-w-0 flex-1 min-h-[54px] p-2 rounded-xl transition-colors ${groupWinner?.winner === 'A'
                      ? 'bg-slate-50 dark:bg-[#1C2029] border border-slate-300 dark:border-white/20'
                      : 'bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]'
                      }`}>
                      <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-xs text-white shrink-0">
                        A
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-xs text-slate-900 dark:text-white truncate">{groupAData.label}</p>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono block truncate">{groupAData.total_students} Students</span>
                      </div>
                    </div>

                    {/* VS Emblem */}
                    <div className="shrink-0 w-7 h-7 rounded-full bg-slate-100 dark:bg-[#1C2029] border border-slate-200 dark:border-white/10 flex items-center justify-center text-slate-500 dark:text-slate-300 font-bold text-[10px]">
                      VS
                    </div>

                    {/* Group B Mini Pill */}
                    <div className={`flex items-center gap-2 min-w-0 flex-1 min-h-[54px] p-2 rounded-xl transition-colors ${groupWinner?.winner === 'B'
                      ? 'bg-slate-50 dark:bg-[#1C2029] border border-slate-300 dark:border-white/20'
                      : 'bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]'
                      }`}>
                      <div className="min-w-0 flex-1 text-right">
                        <p className="font-bold text-xs text-slate-900 dark:text-white truncate">{groupBData.label}</p>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono block truncate">{groupBData.total_students} Students</span>
                      </div>
                      <div className="w-8 h-8 rounded-lg bg-teal-600 flex items-center justify-center font-bold text-xs text-white shrink-0">
                        B
                      </div>
                    </div>
                  </div>

                  {/* Segmented View Switcher */}
                  <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-slate-100 dark:border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => setMobileGroupTab('MATRIX')}
                      className={`min-h-[36px] flex items-center justify-center py-1.5 px-2 rounded-xl text-[11px] font-bold transition-colors cursor-pointer truncate ${mobileGroupTab === 'MATRIX'
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-[#1C2029] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                    >
                      Side-by-Side
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileGroupTab('GROUP_A')}
                      className={`min-h-[36px] flex items-center justify-center py-1.5 px-2 rounded-xl text-[11px] font-bold transition-colors cursor-pointer truncate ${mobileGroupTab === 'GROUP_A'
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 dark:bg-[#1C2029] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                    >
                      {groupAData.label.length > 9 ? groupAData.label.slice(0, 8) + '…' : groupAData.label} Card
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileGroupTab('GROUP_B')}
                      className={`min-h-[36px] flex items-center justify-center py-1.5 px-2 rounded-xl text-[11px] font-bold transition-colors cursor-pointer truncate ${mobileGroupTab === 'GROUP_B'
                        ? 'bg-teal-600 text-white'
                        : 'bg-slate-100 dark:bg-[#1C2029] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                    >
                      {groupBData.label.length > 9 ? groupBData.label.slice(0, 8) + '…' : groupBData.label} Card
                    </button>
                  </div>
                </div>

                {/* Mobile Tab 1: Clean Side-by-Side Group Comparison Matrix */}
                {mobileGroupTab === 'MATRIX' && (
                  <div className="p-4 rounded-2xl sm:rounded-3xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/[0.08] shadow-sm space-y-2.5">
                    <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-white/[0.06] text-[10px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5 text-slate-800 dark:text-slate-200 truncate max-w-[38%]">
                        <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                        <span className="truncate">{groupAData.label}</span>
                      </span>
                      <span>GROUP METRICS</span>
                      <span className="inline-flex items-center justify-end gap-1.5 text-slate-800 dark:text-slate-200 truncate max-w-[38%]">
                        <span className="truncate">{groupBData.label}</span>
                        <span className="w-2 h-2 rounded-full bg-teal-500 shrink-0" />
                      </span>
                    </div>

                    {/* Metric 1: Avg Solved / Student */}
                    <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className={`font-mono text-sm ${groupAData.avg_solved >= groupBData.avg_solved ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                          {groupAData.avg_solved} <span className="text-[10px] font-medium text-slate-400">/stud</span>
                        </span>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Avg Solved</span>
                        <span className={`font-mono text-sm ${groupBData.avg_solved >= groupAData.avg_solved ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                          {groupBData.avg_solved} <span className="text-[10px] font-medium text-slate-400">/stud</span>
                        </span>
                      </div>
                      <div className="flex h-2 gap-0.5 rounded-full overflow-hidden bg-slate-200 dark:bg-white/[0.06]">
                        <div style={{ width: `${(groupAData.avg_solved / Math.max(groupAData.avg_solved + groupBData.avg_solved, 1)) * 100}%` }} className="bg-blue-500 rounded-l-full" />
                        <div style={{ width: `${(groupBData.avg_solved / Math.max(groupAData.avg_solved + groupBData.avg_solved, 1)) * 100}%` }} className="bg-teal-500 rounded-r-full" />
                      </div>
                    </div>

                    {/* Metric 2: Active Participation Rate */}
                    <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className={`font-mono text-sm ${groupAData.participation_rate >= groupBData.participation_rate ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                          {groupAData.participation_rate}%
                        </span>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Participation</span>
                        <span className={`font-mono text-sm ${groupBData.participation_rate >= groupAData.participation_rate ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                          {groupBData.participation_rate}%
                        </span>
                      </div>
                      <div className="flex h-2 gap-0.5 rounded-full overflow-hidden bg-slate-200 dark:bg-white/[0.06]">
                        <div style={{ width: `${(groupAData.participation_rate / Math.max(groupAData.participation_rate + groupBData.participation_rate, 1)) * 100}%` }} className="bg-blue-500 rounded-l-full" />
                        <div style={{ width: `${(groupBData.participation_rate / Math.max(groupAData.participation_rate + groupBData.participation_rate, 1)) * 100}%` }} className="bg-teal-500 rounded-r-full" />
                      </div>
                    </div>

                    {/* Metric 3: Total Students */}
                    <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-xs">
                      <span className="px-2 py-0.5 rounded-md bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 font-mono font-bold text-[11px]">
                        {groupAData.total_students}
                      </span>
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">Total Students</span>
                      <span className="px-2 py-0.5 rounded-md bg-white dark:bg-[#16191F] border border-slate-200 dark:border-white/10 text-slate-800 dark:text-slate-200 font-mono font-bold text-[11px]">
                        {groupBData.total_students}
                      </span>
                    </div>

                    {/* Metric 4: Top Performer */}
                    <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-xs">
                      <span className="text-slate-900 dark:text-white font-semibold truncate max-w-[38%] text-left">
                        {groupAData.top_student_name}
                      </span>
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400">Top Ranker</span>
                      <span className="text-slate-900 dark:text-white font-semibold truncate max-w-[38%] text-right">
                        {groupBData.top_student_name}
                      </span>
                    </div>

                    {/* Metric 5: Top 3 Head-to-Head Leaders */}
                    <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] space-y-1.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-center">Top 3 Head-to-Head Performers</p>
                      {[0, 1, 2].map((i) => {
                        const sA = groupAData.top_students[i];
                        const sB = groupBData.top_students[i];
                        if (!sA && !sB) return null;
                        return (
                          <div key={i} className="flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/60 dark:border-white/[0.05] text-[11px]">
                            <div className="flex items-center gap-1.5 min-w-0 max-w-[44%]">
                              <span className="w-4 h-4 rounded-full bg-blue-600 text-white font-bold text-[9px] flex items-center justify-center shrink-0">
                                {i + 1}
                              </span>
                              <span className="font-semibold text-slate-900 dark:text-white truncate">{sA ? sA.name : '—'}</span>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono shrink-0">({sA?.stats?.total_solved || 0})</span>
                            </div>
                            <span className="text-[9px] font-semibold text-slate-400 dark:text-slate-600">/</span>
                            <div className="flex items-center gap-1.5 justify-end min-w-0 max-w-[44%]">
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono shrink-0">({sB?.stats?.total_solved || 0})</span>
                              <span className="font-semibold text-slate-900 dark:text-white truncate text-right">{sB ? sB.name : '—'}</span>
                              <span className="w-4 h-4 rounded-full bg-teal-600 text-white font-bold text-[9px] flex items-center justify-center shrink-0">
                                {i + 1}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Mobile Tab 2: Group A Card */}
                {mobileGroupTab === 'GROUP_A' && (
                  <div className={`bg-white dark:bg-[#16191F] rounded-2xl sm:rounded-3xl border p-5 flex flex-col space-y-5 shadow-sm ${groupWinner?.winner === 'A'
                    ? 'border-amber-500/40 ring-1 ring-amber-500/20'
                    : 'border-slate-200 dark:border-white/[0.08]'
                    }`}>
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/[0.06] pb-3">
                      <div className="min-w-0 pr-2">
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-600 text-white uppercase tracking-wider">
                          GROUP A
                        </span>
                        <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1.5 break-words">
                          {groupAData.label}
                        </h3>
                      </div>
                      <Building2 className="w-5 h-5 text-blue-500 shrink-0" />
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-center">
                      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Total Students</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">{groupAData.total_students}</p>
                      </div>

                      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Avg Solved</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">{groupAData.avg_solved}</p>
                      </div>

                      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Active Rate</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">{groupAData.participation_rate}%</p>
                      </div>

                      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Top Ranker</p>
                        <p className="text-xs font-bold text-slate-900 dark:text-white mt-1.5 truncate">{groupAData.top_student_name}</p>
                      </div>
                    </div>

                    {/* Top 5 Performers in Group A */}
                    <div className="space-y-2.5 pt-1">
                      <h4 className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center space-x-1.5">
                        <Award className="w-3.5 h-3.5 text-amber-500" />
                        <span>Top Performers in Group A</span>
                      </h4>

                      <div className="space-y-1.5">
                        {groupAData.top_students.map((s, idx) => (
                          <div key={s.id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-xs">
                            <div className="flex items-center space-x-2.5 truncate">
                              <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-bold text-[10px] flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <span className="text-slate-900 dark:text-white font-semibold truncate">{s.name}</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-200 font-mono font-bold shrink-0">
                              {s.stats?.total_solved || 0}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Mobile Tab 3: Group B Card */}
                {mobileGroupTab === 'GROUP_B' && (
                  <div className={`bg-white dark:bg-[#16191F] rounded-2xl sm:rounded-3xl border p-5 flex flex-col space-y-5 shadow-sm ${groupWinner?.winner === 'B'
                    ? 'border-amber-500/40 ring-1 ring-amber-500/20'
                    : 'border-slate-200 dark:border-white/[0.08]'
                    }`}>
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/[0.06] pb-3">
                      <div className="min-w-0 pr-2">
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-teal-600 text-white uppercase tracking-wider">
                          GROUP B
                        </span>
                        <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1.5 break-words">
                          {groupBData.label}
                        </h3>
                      </div>
                      <Building2 className="w-5 h-5 text-teal-500 shrink-0" />
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-center">
                      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Total Students</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">{groupBData.total_students}</p>
                      </div>

                      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Avg Solved</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">{groupBData.avg_solved}</p>
                      </div>

                      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Active Rate</p>
                        <p className="text-xl font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">{groupBData.participation_rate}%</p>
                      </div>

                      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase">Top Ranker</p>
                        <p className="text-xs font-bold text-slate-900 dark:text-white mt-1.5 truncate">{groupBData.top_student_name}</p>
                      </div>
                    </div>

                    {/* Top 5 Performers in Group B */}
                    <div className="space-y-2.5 pt-1">
                      <h4 className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center space-x-1.5">
                        <Award className="w-3.5 h-3.5 text-amber-500" />
                        <span>Top Performers in Group B</span>
                      </h4>

                      <div className="space-y-1.5">
                        {groupBData.top_students.map((s, idx) => (
                          <div key={s.id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-xs">
                            <div className="flex items-center space-x-2.5 truncate">
                              <span className="w-5 h-5 rounded-full bg-teal-600 text-white font-bold text-[10px] flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <span className="text-slate-900 dark:text-white font-semibold truncate">{s.name}</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-200 font-mono font-bold shrink-0">
                              {s.stats?.total_solved || 0}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Desktop Cards Comparison Grid & Bars (Hidden on Mobile) */}
              <div className="hidden lg:block space-y-8">
                {/* Group Cards Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">

                  {/* Group A Card */}
                  <div className={`bg-white dark:bg-[#16191F] p-5 sm:p-6 rounded-2xl sm:rounded-3xl border space-y-5 shadow-sm ${groupWinner?.winner === 'A'
                    ? 'border-amber-500/40 ring-1 ring-amber-500/20'
                    : 'border-slate-200 dark:border-white/[0.08]'
                    }`}>
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/[0.06] pb-4">
                      <div>
                        <span className="px-3 py-1 rounded-full text-[10px] font-bold bg-blue-600 text-white uppercase tracking-wider">
                          GROUP A
                        </span>
                        <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-1.5">
                          {groupAData.label}
                        </h3>
                      </div>
                      <Building2 className="w-6 h-6 text-blue-500" />
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-center">
                      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">Total Students</p>
                        <p className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">{groupAData.total_students}</p>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">Avg Solved / Student</p>
                        <p className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">{groupAData.avg_solved}</p>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">Active Participation</p>
                        <p className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">{groupAData.participation_rate}%</p>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">Top Ranker</p>
                        <p className="text-sm font-bold text-slate-900 dark:text-white mt-1.5 truncate">{groupAData.top_student_name}</p>
                      </div>
                    </div>

                    {/* Top 5 Performers in Group A */}
                    <div className="space-y-3 pt-2">
                      <h4 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center space-x-1.5">
                        <Award className="w-4 h-4 text-amber-500" />
                        <span>Top Performers in Group A</span>
                      </h4>

                      <div className="space-y-2">
                        {groupAData.top_students.map((s, idx) => (
                          <div key={s.id} className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-xs">
                            <div className="flex items-center space-x-3">
                              <span className="w-6 h-6 rounded-full bg-blue-600 text-white font-bold text-[10px] flex items-center justify-center">
                                {idx + 1}
                              </span>
                              <span className="text-slate-900 dark:text-white font-semibold">{s.name}</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-200 font-mono font-bold">
                              {s.stats?.total_solved || 0} Solved
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Group B Card */}
                  <div className={`bg-white dark:bg-[#16191F] p-5 sm:p-6 rounded-2xl sm:rounded-3xl border space-y-5 shadow-sm ${groupWinner?.winner === 'B'
                    ? 'border-amber-500/40 ring-1 ring-amber-500/20'
                    : 'border-slate-200 dark:border-white/[0.08]'
                    }`}>
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/[0.06] pb-4">
                      <div>
                        <span className="px-3 py-1 rounded-full text-[10px] font-bold bg-teal-600 text-white uppercase tracking-wider">
                          GROUP B
                        </span>
                        <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-1.5">
                          {groupBData.label}
                        </h3>
                      </div>
                      <Building2 className="w-6 h-6 text-teal-500" />
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-center">
                      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">Total Students</p>
                        <p className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">{groupBData.total_students}</p>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">Avg Solved / Student</p>
                        <p className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">{groupBData.avg_solved}</p>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">Active Participation</p>
                        <p className="text-2xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">{groupBData.participation_rate}%</p>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06]">
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">Top Ranker</p>
                        <p className="text-sm font-bold text-slate-900 dark:text-white mt-1.5 truncate">{groupBData.top_student_name}</p>
                      </div>
                    </div>

                    {/* Top 5 Performers in Group B */}
                    <div className="space-y-3 pt-2">
                      <h4 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center space-x-1.5">
                        <Award className="w-4 h-4 text-amber-500" />
                        <span>Top Performers in Group B</span>
                      </h4>

                      <div className="space-y-2">
                        {groupBData.top_students.map((s, idx) => (
                          <div key={s.id} className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-[#1C2029] border border-slate-200/70 dark:border-white/[0.06] text-xs">
                            <div className="flex items-center space-x-3">
                              <span className="w-6 h-6 rounded-full bg-teal-600 text-white font-bold text-[10px] flex items-center justify-center">
                                {idx + 1}
                              </span>
                              <span className="text-slate-900 dark:text-white font-semibold">{s.name}</span>
                            </div>
                            <span className="text-slate-700 dark:text-slate-200 font-mono font-bold">
                              {s.stats?.total_solved || 0} Solved
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                </div>

                {/* Side-by-Side Group Metric Bars */}
                <div className="bg-white dark:bg-[#16191F] p-5 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.08] space-y-5 shadow-sm">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
                    <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center space-x-2">
                      <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500" />
                      <span>Side-by-Side Group Metric Comparison</span>
                    </h3>
                    <div className="flex items-center gap-4 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                        <span className="truncate max-w-[140px]">{groupAData.label}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-teal-500 shrink-0" />
                        <span className="truncate max-w-[140px]">{groupBData.label}</span>
                      </span>
                    </div>
                  </div>

                  <div className="space-y-4 text-xs">

                    {/* Average Solved Bar */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between gap-2">
                        <span className={`font-mono ${groupAData.avg_solved >= groupBData.avg_solved ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                          {groupAData.avg_solved} / stud
                        </span>
                        <span className="uppercase text-slate-500 dark:text-slate-400 font-bold text-[10px] tracking-wider">Avg Solved / Student</span>
                        <span className={`font-mono ${groupBData.avg_solved >= groupAData.avg_solved ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                          {groupBData.avg_solved} / stud
                        </span>
                      </div>
                      <div className="flex h-2.5 gap-0.5 rounded-full overflow-hidden bg-slate-100 dark:bg-white/[0.06]">
                        <div
                          style={{ width: `${(groupAData.avg_solved / Math.max(groupAData.avg_solved + groupBData.avg_solved, 1)) * 100}%` }}
                          className="bg-blue-500 rounded-l-full"
                        />
                        <div
                          style={{ width: `${(groupBData.avg_solved / Math.max(groupAData.avg_solved + groupBData.avg_solved, 1)) * 100}%` }}
                          className="bg-teal-500 rounded-r-full"
                        />
                      </div>
                    </div>

                    {/* Participation Rate Bar */}
                    <div className="space-y-1.5 pt-1">
                      <div className="flex justify-between gap-2">
                        <span className={`font-mono ${groupAData.participation_rate >= groupBData.participation_rate ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                          {groupAData.participation_rate}%
                        </span>
                        <span className="uppercase text-slate-500 dark:text-slate-400 font-bold text-[10px] tracking-wider">Active Participation Rate</span>
                        <span className={`font-mono ${groupBData.participation_rate >= groupAData.participation_rate ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-500 dark:text-slate-400 font-semibold'}`}>
                          {groupBData.participation_rate}%
                        </span>
                      </div>
                      <div className="flex h-2.5 gap-0.5 rounded-full overflow-hidden bg-slate-100 dark:bg-white/[0.06]">
                        <div
                          style={{ width: `${(groupAData.participation_rate / Math.max(groupAData.participation_rate + groupBData.participation_rate, 1)) * 100}%` }}
                          className="bg-blue-500 rounded-l-full"
                        />
                        <div
                          style={{ width: `${(groupBData.participation_rate / Math.max(groupAData.participation_rate + groupBData.participation_rate, 1)) * 100}%` }}
                          className="bg-teal-500 rounded-r-full"
                        />
                      </div>
                    </div>

                  </div>
                </div>
              </div>

            </div>
          ) : (
            <div className="glass-card p-10 rounded-3xl border border-slate-200 dark:border-slate-800 text-center space-y-3 shadow-lg">
              <Building2 className="w-10 h-10 text-brand-500 mx-auto animate-pulse" />
              <h4 className="text-base font-bold text-slate-800 dark:text-slate-200">
                {groupOptions.length === 0 ? 'No Groups Match Selected Filters' : 'Select Cohort Groups to Compare'}
              </h4>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {groupOptions.length === 0
                  ? 'No cohort groups match the active Campus, Department, or Academic Year filter above.'
                  : 'Select two groups from the dropdowns above or use the Quick Pick buttons to view side-by-side metric distribution and leaderboards.'}
              </p>
              {groupOptions.length === 0 && hasActiveCohortFilter && (
                <button
                  type="button"
                  onClick={resetCohortFilters}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-black shadow-sm transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reset Cohort Filters</span>
                </button>
              )}
            </div>
          )}

        </div>
      )}

    </div>
  );
};
