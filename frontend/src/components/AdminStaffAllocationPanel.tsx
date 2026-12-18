import React, { useState, useEffect, useMemo } from 'react';
import {
  Users, UserPlus, RefreshCw, CheckCircle2, AlertTriangle,
  Search, Sliders, ArrowRight, ArrowLeft, Power, Filter, X, Building2,
  Trash2, UserCheck, Shuffle, Check, AlertOctagon, ChevronLeft, ChevronRight,
  UserMinus, Mail, Activity, Copy, LayoutGrid, PanelLeft, ArrowUpDown
} from 'lucide-react';
import { copyToClipboard } from '../utils/clipboard';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { GlobalModalBackdrop } from './GlobalModalBackdrop';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNotification } from '../context/NotificationContext';
import { AllocationConfirmationModal } from './admin/AllocationConfirmationModal';
import { CustomDropdown, DropdownOption } from './CustomDropdown';
import { normalizeAcademicYear, matchesAcademicYear, matchesDepartment, normalizeDepartment, formatRomanYearLabel } from '../utils/filterUtils';
import { isRoleEligibleForMentees, formatStaffName, getStaffInitials } from '../utils/staffRoleUtils';

type WorkspaceTab = 'mentors' | 'assign';
type StaffViewMode = 'inspector' | 'grid';
type WorkloadFilter = 'ALL' | 'ALLOCATED' | 'EMPTY' | 'FULL' | 'DISABLED';
type StaffSortMode = 'MENTEES_DESC' | 'MENTEES_ASC' | 'NAME_ASC';

export const AdminStaffAllocationPanel: React.FC = () => {
  const { user } = useAuth();
  const { notify } = useNotification();
  const queryClient = useQueryClient();

  // Workspace navigation & view state
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('mentors');
  const [staffViewMode, setStaffViewMode] = useState<StaffViewMode>('inspector');
  const [selectedStaffId, setSelectedStaffId] = useState<number | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState<boolean>(false);

  // Staff Directory filters & capacity config
  const [staffSearchQuery, setStaffSearchQuery] = useState<string>('');
  const [staffDeptFilter, setStaffDeptFilter] = useState<string>('ALL');
  const [staffWorkloadFilter, setStaffWorkloadFilter] = useState<WorkloadFilter>('ALL');
  const [staffSortMode, setStaffSortMode] = useState<StaffSortMode>('MENTEES_DESC');
  const [capacityCap, setCapacityCap] = useState<number>(9999);
  const [allowOverAllocation] = useState<boolean>(true);

  // Selected Mentor Portfolio state (unassign / inspect)
  const [rosterSearchQuery, setRosterSearchQuery] = useState<string>('');
  const [selectedRosterStudents, setSelectedRosterStudents] = useState<number[]>([]);
  const [studentToUnassign, setStudentToUnassign] = useState<{ student: any; staffId: number } | null>(null);
  const [unassignProcessing, setUnassignProcessing] = useState<boolean>(false);

  // Assign Queue state
  const [selectedStudents, setSelectedStudents] = useState<number[]>([]);
  const [targetStaffId, setTargetStaffId] = useState<number | ''>('');
  const [selectedDept, setSelectedDept] = useState<string>('ALL');
  const [selectedYear, setSelectedYear] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [rangeMode, setRangeMode] = useState<'reg_no' | 'index'>('index');
  const [rangeFrom, setRangeFrom] = useState<string>('1');
  const [rangeTo, setRangeTo] = useState<string>('20');
  const [lastSelectedIndex, setLastSelectedIndex] = useState<number | null>(null);
  const [showAllocationConfirmModal, setShowAllocationConfirmModal] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [copiedStaffName, setCopiedStaffName] = useState<string | null>(null);

  // Confirmation modal for rebalance / toggle-status
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    type: 'toggle_status' | 'auto_rebalance' | null;
    title: string;
    description: string;
    targetStaff?: any;
    processing?: boolean;
    result?: any;
  }>({
    isOpen: false,
    type: null,
    title: '',
    description: ''
  });

  // Hide MobileBottomNav when mobile floating action bar is visible
  useEffect(() => {
    const hasSelection =
      (activeTab === 'assign' && selectedStudents.length > 0) ||
      (activeTab === 'mentors' && selectedRosterStudents.length > 0);
    window.dispatchEvent(new CustomEvent(hasSelection ? 'hide_mobile_bottom_nav' : 'show_mobile_bottom_nav'));
    return () => {
      window.dispatchEvent(new CustomEvent('show_mobile_bottom_nav'));
    };
  }, [activeTab, selectedStudents.length, selectedRosterStudents.length]);

  // Queries
  const { data: staffList = [], isLoading: isLoadingStaff } = useQuery({
    queryKey: ['staffList'],
    queryFn: async () => {
      const res = await api.get('/admin/staff-list');
      return res.data || [];
    }
  });

  const { data: unassigned = [], isLoading: isLoadingUnassigned } = useQuery({
    queryKey: ['unassignedStudents', selectedDept, selectedYear],
    queryFn: async () => {
      const params: any = {};
      if (selectedDept !== 'ALL') params.dept_id = Number(selectedDept);
      if (selectedYear !== 'ALL') params.year_level = selectedYear;
      const res = await api.get('/admin/unassigned-students', { params });
      return res.data?.students || [];
    }
  });

  const { data: departments = [] } = useQuery({
    queryKey: ['departments'],
    queryFn: async () => {
      const res = await api.get('/departments');
      return res.data || [];
    },
    staleTime: 30 * 60 * 1000
  });

  const {
    data: mentorRosterData,
    isLoading: isLoadingRoster,
    isFetching: isFetchingRoster
  } = useQuery({
    queryKey: ['mentorRoster', selectedStaffId],
    queryFn: async () => {
      if (!selectedStaffId) return null;
      const res = await api.get(`/faculty-assignments/faculty/${selectedStaffId}`);
      return res.data;
    },
    enabled: Boolean(selectedStaffId)
  });

  const loading = isLoadingStaff || isLoadingUnassigned;

  // All eligible mentors (excludes Principal, HOD, Admin, Management)
  const eligibleStaff = useMemo(
    () => staffList.filter((st: any) => isRoleEligibleForMentees(st.role, st.mentoring_role)),
    [staffList]
  );

  // Overall KPIs
  const kpiStats = useMemo(() => {
    const active = eligibleStaff.filter((s: any) => s.is_active);
    const totalAssigned = eligibleStaff.reduce((sum: number, s: any) => sum + (s.assigned_count || 0), 0);
    const emptyActive = active.filter((s: any) => (s.assigned_count || 0) === 0).length;
    const avgPerActive = active.length > 0 ? Math.round((totalAssigned / active.length) * 10) / 10 : 0;
    return {
      totalMentors: eligibleStaff.length,
      activeMentors: active.length,
      disabledMentors: eligibleStaff.length - active.length,
      totalAssigned,
      emptyActive,
      avgPerActive
    };
  }, [eligibleStaff]);

  // Helper: check if staff belongs to selected department filter
  const matchesStaffDepartment = (st: any, deptFilter: string): boolean => {
    if (deptFilter === 'ALL') return true;
    if (st.department_id != null && String(st.department_id) === String(deptFilter)) return true;
    const selectedDeptObj = departments.find((d: any) => String(d.id) === String(deptFilter));
    const targetNorm = normalizeDepartment(selectedDeptObj?.code || selectedDeptObj?.name || deptFilter);
    const stNorm = normalizeDepartment(st.department || '');
    if (targetNorm && stNorm === targetNorm) return true;
    if (Array.isArray(st.departments)) {
      return st.departments.some((code: string) => normalizeDepartment(code) === targetNorm);
    }
    return false;
  };

  // Filtered & sorted Staff Directory
  const filteredStaffList = useMemo(() => {
    const list = eligibleStaff.filter((st: any) => {
      if (staffSearchQuery.trim()) {
        const q = staffSearchQuery.toLowerCase().trim();
        const fields = [
          st.full_name,
          st.username,
          st.email,
          st.department,
          st.institutional_id,
          st.designation,
          st.role
        ];
        if (!fields.some((f) => String(f || '').toLowerCase().includes(q))) {
          return false;
        }
      }

      if (!matchesStaffDepartment(st, staffDeptFilter)) return false;

      const count = st.assigned_count || 0;
      if (staffWorkloadFilter === 'ALLOCATED' && count === 0) return false;
      if (staffWorkloadFilter === 'EMPTY' && (!st.is_active || count > 0)) return false;
      if (staffWorkloadFilter === 'FULL' && (capacityCap >= 9999 ? count < 20 : count < capacityCap)) return false;
      if (staffWorkloadFilter === 'DISABLED' && st.is_active) return false;

      return true;
    });

    return [...list].sort((a: any, b: any) => {
      if (staffSortMode === 'MENTEES_DESC') {
        const diff = (b.assigned_count || 0) - (a.assigned_count || 0);
        if (diff !== 0) return diff;
      } else if (staffSortMode === 'MENTEES_ASC') {
        const diff = (a.assigned_count || 0) - (b.assigned_count || 0);
        if (diff !== 0) return diff;
      }
      const nameA = formatStaffName(a.full_name, a.username);
      const nameB = formatStaffName(b.full_name, b.username);
      return nameA.localeCompare(nameB, undefined, { sensitivity: 'base' });
    });
  }, [eligibleStaff, staffSearchQuery, staffDeptFilter, staffWorkloadFilter, staffSortMode, capacityCap, departments]);

  // Keep a valid mentor selected for instant 1-by-1 checking
  useEffect(() => {
    if (filteredStaffList.length === 0) {
      setSelectedStaffId(null);
      return;
    }
    if (!selectedStaffId || !filteredStaffList.some((s: any) => s.id === selectedStaffId)) {
      setSelectedStaffId(filteredStaffList[0].id);
      setSelectedRosterStudents([]);
      setRosterSearchQuery('');
    }
  }, [filteredStaffList, selectedStaffId]);

  const selectedStaff = useMemo(
    () => filteredStaffList.find((s: any) => s.id === selectedStaffId) || null,
    [filteredStaffList, selectedStaffId]
  );

  const selectedStaffIndex = useMemo(
    () => (selectedStaff ? filteredStaffList.findIndex((s: any) => s.id === selectedStaff.id) : -1),
    [filteredStaffList, selectedStaff]
  );

  const selectMentor = (staffId: number, openMobileDetail = false) => {
    setSelectedStaffId(staffId);
    setSelectedRosterStudents([]);
    setRosterSearchQuery('');
    if (openMobileDetail) setMobileShowDetail(true);
  };

  const stepMentor = (delta: -1 | 1) => {
    if (filteredStaffList.length === 0) return;
    const nextIdx = (selectedStaffIndex + delta + filteredStaffList.length) % filteredStaffList.length;
    selectMentor(filteredStaffList[nextIdx].id);
  };

  // Filtered roster inside Selected Mentor Portfolio
  const assignedStudents = mentorRosterData?.students || [];
  const filteredMentorRoster = useMemo(() => {
    const sorted = [...assignedStudents].sort((a: any, b: any) =>
      String(a.reg_no || '').localeCompare(String(b.reg_no || ''), undefined, { numeric: true, sensitivity: 'base' })
    );
    if (!rosterSearchQuery.trim()) return sorted;
    const q = rosterSearchQuery.toLowerCase().trim();
    return sorted.filter(
      (s: any) =>
        (s.name || '').toLowerCase().includes(q) ||
        (s.reg_no || '').toLowerCase().includes(q) ||
        (s.username || '').toLowerCase().includes(q)
    );
  }, [assignedStudents, rosterSearchQuery]);

  const mentorPortfolioStats = useMemo(() => {
    const total = assignedStudents.length;
    const activeSolvers = assignedStudents.filter((s: any) => (s.total_solved || 0) >= 30).length;
    const avgSolved = total > 0
      ? Math.round(assignedStudents.reduce((acc: number, s: any) => acc + (s.total_solved || 0), 0) / total)
      : 0;
    return { total, activeSolvers, avgSolved };
  }, [assignedStudents]);

  // Filtered Unassigned Queue (sorted naturally by Reg No)
  const filteredUnassigned = useMemo(() => {
    const list = unassigned.filter((st: any) => {
      const matchSearch =
        !searchQuery.trim() ||
        (st.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (st.reg_no || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (st.username || '').toLowerCase().includes(searchQuery.toLowerCase());

      const matchDept = (() => {
        if (selectedDept === 'ALL') return true;
        const isSelectedIT = selectedDept === '4' || selectedDept === 'IT' || normalizeDepartment(selectedDept) === 'it';
        const isStudentCyber =
          st.department_id === 1 ||
          String(st.department || '').toUpperCase().includes('CYBER') ||
          String(st.department || '').toUpperCase().includes('CSE(CS)') ||
          (st.reg_no || '').toUpperCase().includes('CC');
        if (isSelectedIT && isStudentCyber) return false;

        const isSelectedCyber = selectedDept === '1' || selectedDept === 'CSE(CS)' || normalizeDepartment(selectedDept) === 'cse_cs';
        const isStudentIT =
          st.department_id === 4 ||
          String(st.department || '').toUpperCase() === 'IT' ||
          (st.reg_no || '').toUpperCase().includes('IT');
        if (isSelectedCyber && isStudentIT) return false;

        if (st.department_id != null && String(st.department_id) === String(selectedDept)) return true;
        if ((st.department || '').toUpperCase() === selectedDept.toUpperCase()) return true;
        return matchesDepartment(st, selectedDept);
      })();

      const matchYear =
        selectedYear === 'ALL' ||
        normalizeAcademicYear(st.year_level) === normalizeAcademicYear(selectedYear) ||
        matchesAcademicYear(st, selectedYear) ||
        (st.year_level || '').toUpperCase() === selectedYear.toUpperCase();

      return matchSearch && matchDept && matchYear;
    });

    return [...list].sort((a: any, b: any) =>
      String(a.reg_no || '').trim().localeCompare(String(b.reg_no || '').trim(), undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [unassigned, searchQuery, selectedDept, selectedYear]);

  // Refresh all allocation data
  const refreshAll = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['staffList'] }),
        queryClient.invalidateQueries({ queryKey: ['unassignedStudents'] }),
        queryClient.invalidateQueries({ queryKey: ['mentorRoster'] })
      ]);
    } finally {
      setTimeout(() => setIsRefreshing(false), 300);
    }
  };

  const handleCopyStaff = async (username: string, e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    if (!username) return;
    const ok = await copyToClipboard(username);
    if (ok) {
      setCopiedStaffName(username);
      notify.success('Copied to Clipboard', `Staff username: "${username}"`, { category: 'ADMIN', duration: 2000 });
      setTimeout(() => {
        setCopiedStaffName((prev) => (prev === username ? null : prev));
      }, 2000);
    }
  };

  // Unassign single student
  const confirmUnassignStudent = async () => {
    if (!studentToUnassign) return;
    setUnassignProcessing(true);
    try {
      await api.post('/faculty-assignments/unassign', {
        faculty_id: studentToUnassign.staffId,
        student_ids: [studentToUnassign.student.id]
      });
      notify.success('Student Unassigned', `${studentToUnassign.student.name} moved back to the unassigned queue.`);
      setSelectedRosterStudents((prev) => prev.filter((id) => id !== studentToUnassign.student.id));
      setStudentToUnassign(null);
      await refreshAll();
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      notify.error('Unassign Failed', typeof detail === 'string' ? detail : 'Could not unassign student.');
    } finally {
      setUnassignProcessing(false);
    }
  };

  // Bulk unassign selected students from current mentor
  const handleBulkUnassign = async () => {
    if (!selectedStaffId || selectedRosterStudents.length === 0) {
      notify.warning('Selection Required', 'Select at least one student to unassign.');
      return;
    }
    setUnassignProcessing(true);
    try {
      await api.post('/faculty-assignments/unassign', {
        faculty_id: Number(selectedStaffId),
        student_ids: selectedRosterStudents
      });
      notify.success('Students Unassigned', `${selectedRosterStudents.length} student(s) returned to the unassigned queue.`);
      setSelectedRosterStudents([]);
      await refreshAll();
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      notify.error('Unassign Failed', typeof detail === 'string' ? detail : 'Failed to unassign selected students.');
    } finally {
      setUnassignProcessing(false);
    }
  };

  // Toggle Staff Active Status
  const triggerToggleStatusModal = (st: any) => {
    const actionLabel = st.is_active ? 'deactivate' : 'activate';
    const name = formatStaffName(st.full_name, st.username);
    setConfirmModal({
      isOpen: true,
      type: 'toggle_status',
      title: `${st.is_active ? 'Deactivate' : 'Activate'} Mentor Account`,
      description: `Are you sure you want to ${actionLabel} ${name} (@${st.username})?${st.is_active ? ' Disabled mentors cannot receive new student allocations.' : ''}`,
      targetStaff: st
    });
  };

  const executeToggleStatus = async () => {
    if (!confirmModal.targetStaff) return;
    const st = confirmModal.targetStaff;
    setConfirmModal((prev) => ({ ...prev, processing: true }));
    try {
      const res = await api.post(`/admin/staff/${st.id}/toggle-status`);
      notify.success('Status Updated', res.data?.message || `Status updated for '${st.username}'.`);
      setConfirmModal({ isOpen: false, type: null, title: '', description: '' });
      await refreshAll();
    } catch (err: any) {
      notify.error('Update Failed', err.response?.data?.detail || 'Failed to toggle status.');
      setConfirmModal((prev) => ({ ...prev, processing: false }));
    }
  };

  // Auto-Rebalance
  const triggerAutoRebalanceModal = () => {
    setConfirmModal({
      isOpen: true,
      type: 'auto_rebalance',
      title: 'Workload Auto-Rebalance',
      description: 'Run workload rebalancing across all active mentor allocations to smooth out distribution?'
    });
  };

  const executeAutoRebalance = async () => {
    setConfirmModal((prev) => ({ ...prev, processing: true }));
    try {
      const res = await api.post('/admin/auto-rebalance');
      notify.success('Rebalance Complete', res.data?.message || 'Workload rebalancing complete.');
      setConfirmModal({ isOpen: false, type: null, title: '', description: '' });
      await refreshAll();
    } catch (err: any) {
      notify.error('Rebalance Failed', err.response?.data?.detail || 'Failed auto rebalancing.');
      setConfirmModal((prev) => ({ ...prev, processing: false }));
    }
  };

  // Bulk Manual Assign
  const handleBulkAssign = () => {
    if (!targetStaffId || selectedStudents.length === 0) {
      notify.warning('Selection Required', 'Please choose a target mentor and select at least one student.');
      return;
    }
    const targetStaff = staffList.find((s: any) => s.id === Number(targetStaffId));
    if (targetStaff) {
      const currentCount = targetStaff.assigned_count || 0;
      if (currentCount + selectedStudents.length > capacityCap && !allowOverAllocation) {
        notify.error(
          'Capacity Exceeded',
          `Assignment exceeds configured mentor cap of ${capacityCap}. Target mentor currently has ${currentCount}/${capacityCap}.`
        );
        return;
      }
    }
    setShowAllocationConfirmModal(true);
  };

  const executeConfirmAllocation = async () => {
    const assignedStaffId = Number(targetStaffId);
    await api.post('/admin/bulk-assign', {
      staff_id: assignedStaffId,
      student_ids: selectedStudents
    });
    const assignedStaff = staffList.find((s: any) => s.id === assignedStaffId);
    const assignedStaffName = formatStaffName(assignedStaff?.full_name, assignedStaff?.username);
    notify.success('Students Assigned', `Successfully assigned ${selectedStudents.length} student(s) to ${assignedStaffName}.`);
    setSelectedStudents([]);
    setTargetStaffId('');
    setSelectedStaffId(assignedStaffId);
    await refreshAll();
  };

  // Jump from Mentor Portfolio directly to Assign Queue pre-targeted to that mentor
  const handleJumpToAssignForMentor = (st: any) => {
    setTargetStaffId(st.id);
    setActiveTab('assign');
  };

  // Selection helpers for Assign Queue
  const toggleSelectStudent = (id: number) => {
    setSelectedStudents((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleStudentRowClick = (id: number, index: number, e?: React.MouseEvent | any) => {
    if (e && 'shiftKey' in e && e.shiftKey && lastSelectedIndex !== null) {
      const start = Math.min(lastSelectedIndex, index);
      const end = Math.max(lastSelectedIndex, index);
      const rangeIds = filteredUnassigned.slice(start, end + 1).map((s: any) => s.id);
      setSelectedStudents((prev) => Array.from(new Set([...prev, ...rangeIds])));
      notify.info('Range Selected', `Selected ${rangeIds.length} students (#${start + 1} to #${end + 1}).`);
    } else {
      toggleSelectStudent(id);
      setLastSelectedIndex(index);
    }
  };

  const extractRegNumber = (reg: any): number | null => {
    if (!reg) return null;
    const regStr = typeof reg === 'object' ? (reg.reg_no || reg.register_number || reg.roll_no || '') : String(reg);
    const match = regStr.trim().match(/(\d+)$/);
    return match ? parseInt(match[1], 10) : null;
  };

  const selectRange = (fromStr: string, toStr: string, mode: 'reg_no' | 'index' = rangeMode) => {
    if (filteredUnassigned.length === 0) {
      notify.warning('Queue Empty', 'No unassigned students match the selected filters.');
      return;
    }

    if (mode === 'reg_no') {
      const fromVal = extractRegNumber(fromStr) ?? parseInt(fromStr, 10);
      const toVal = extractRegNumber(toStr) ?? parseInt(toStr, 10);
      if (isNaN(fromVal) || isNaN(toVal)) {
        notify.warning('Invalid Range', 'Enter valid Register Number endings (e.g. 1 to 20, 21 to 40).');
        return;
      }
      const minVal = Math.min(fromVal, toVal);
      const maxVal = Math.max(fromVal, toVal);
      const matched = filteredUnassigned.filter((s: any) => {
        const num = extractRegNumber(s.reg_no || s.register_number || s.roll_no);
        return num !== null && num >= minVal && num <= maxVal;
      });
      if (matched.length === 0) {
        notify.warning('No Matches', `No unassigned students found with Reg No ending between ${minVal} and ${maxVal}.`);
        return;
      }
      setSelectedStudents(matched.map((s: any) => s.id));
      setRangeFrom(String(minVal));
      setRangeTo(String(maxVal));
      notify.success('Range Selected', `Selected ${matched.length} students (Reg ${minVal}–${maxVal}).`);
      return;
    }

    const from = Math.max(1, parseInt(fromStr, 10) || 1);
    const to = Math.max(from, parseInt(toStr, 10) || 1);
    if (from - 1 >= filteredUnassigned.length) {
      notify.warning('Out of Range', `Starting row (#${from}) exceeds available count (${filteredUnassigned.length}).`);
      return;
    }
    const endIndex = Math.min(to, filteredUnassigned.length);
    const slice = filteredUnassigned.slice(from - 1, endIndex);
    setSelectedStudents(slice.map((s: any) => s.id));
    setRangeFrom(String(from));
    setRangeTo(String(endIndex));
    notify.success('Range Selected', `Selected ${slice.length} students (#${from} to #${endIndex}).`);
  };

  const toggleSelectAllQueue = () => {
    if (selectedStudents.length === filteredUnassigned.length) {
      setSelectedStudents([]);
    } else {
      setSelectedStudents(filteredUnassigned.map((s: any) => s.id));
    }
  };

  const toggleRosterStudent = (id: number) => {
    setSelectedRosterStudents((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllRoster = () => {
    if (selectedRosterStudents.length === filteredMentorRoster.length && filteredMentorRoster.length > 0) {
      setSelectedRosterStudents([]);
    } else {
      setSelectedRosterStudents(filteredMentorRoster.map((s: any) => s.id));
    }
  };

  // Dropdown Options
  const deptOptions: DropdownOption[] = [
    { value: 'ALL', label: 'All Departments' },
    ...departments.map((d: any) => ({
      value: String(d.id),
      label: d.name,
      badge: d.code,
      badgeColor: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400'
    }))
  ];

  const yearOptions: DropdownOption[] = [
    { value: 'ALL', label: 'All Academic Years' },
    { value: '1', label: 'Year I' },
    { value: '2', label: 'Year II' },
    { value: '3', label: 'Year III' },
    { value: '4', label: 'Year IV' }
  ];

  const staffOptions: DropdownOption[] = [
    { value: '', label: 'Select Target Mentor...' },
    ...eligibleStaff
      .filter((s: any) => s.is_active)
      .sort((a: any, b: any) =>
        formatStaffName(a.full_name, a.username).localeCompare(formatStaffName(b.full_name, b.username))
      )
      .map((st: any) => ({
        value: String(st.id),
        label: formatStaffName(st.full_name, st.username),
        sublabel: `@${st.username} | ${st.department || 'INSTITUTIONAL'}`,
        badge: `${st.assigned_count || 0} Mentees`,
        badgeColor: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300'
      }))
  ];

  const targetStaffObj = useMemo(
    () => staffList.find((s: any) => s.id === Number(targetStaffId)) || null,
    [staffList, targetStaffId]
  );

  const capLimitDisplay = capacityCap >= 9999 ? '∞' : String(capacityCap);
  const hasStaffFilters =
    staffSearchQuery.trim() !== '' || staffDeptFilter !== 'ALL' || staffWorkloadFilter !== 'ALL';
  const hasQueueFilters = selectedDept !== 'ALL' || selectedYear !== 'ALL' || searchQuery.trim() !== '';

  return (
    <div className="w-full space-y-3 pb-24 sm:pb-8">

      {/* 1. COMPACT COMMAND HEADER + OVERVIEW KPI STRIP */}
      <div className="bg-white dark:bg-navy-950 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-sm p-3 sm:p-4 space-y-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-brand-600/10 dark:bg-brand-500/15 text-brand-600 dark:text-brand-400 border border-brand-500/20 flex items-center justify-center shrink-0">
              <Users className="w-3.5 h-3.5" />
            </div>
            <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white tracking-tight truncate">
              Student Mentor Allocation
            </h3>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <div className="w-36 sm:w-44 shrink-0">
              <CustomDropdown
                id="staff-capacity-cap-select"
                label=""
                icon={Sliders}
                hideTriggerBadge={true}
                value={String(capacityCap)}
                onChange={(val) => setCapacityCap(Number(val))}
                options={[
                  { value: '9999', label: 'Uncapped (Flexible)', badge: '∞', badgeColor: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
                  { value: '20', label: '20 Mentees Cap', badge: '20', badgeColor: 'bg-sky-500/10 text-sky-600 dark:text-sky-400' },
                  { value: '30', label: '30 Mentees Cap', badge: '30', badgeColor: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400' },
                  { value: '45', label: '45 Mentees Cap', badge: '45', badgeColor: 'bg-purple-500/10 text-purple-600 dark:text-purple-400' },
                  { value: '60', label: '60 Mentees Cap', badge: '60', badgeColor: 'bg-amber-500/10 text-amber-600 dark:text-amber-400' }
                ]}
                triggerClassName="w-full px-2.5 h-8 rounded-xl border bg-slate-50 dark:bg-navy-900 border-slate-200 dark:border-navy-700 text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-brand-500 whitespace-nowrap"
              />
            </div>

            <button
              type="button"
              onClick={triggerAutoRebalanceModal}
              className="h-8 px-2.5 sm:px-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-navy-900 dark:hover:bg-navy-800 border border-slate-200 dark:border-navy-700 text-slate-700 dark:text-slate-200 text-[11px] sm:text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <Shuffle className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span>Rebalance</span>
            </button>

            <button
              type="button"
              onClick={refreshAll}
              disabled={isRefreshing}
              title="Refresh allocation telemetry"
              aria-label="Refresh allocation telemetry"
              className="h-8 w-8 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-navy-900 dark:hover:bg-navy-800 border border-slate-200 dark:border-navy-700 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-all cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-brand-500' : ''}`} />
            </button>
          </div>
        </div>

        {/* 4 Compact Interactive KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
          <button
            type="button"
            onClick={() => {
              setActiveTab('mentors');
              setStaffWorkloadFilter('ALL');
              setMobileShowDetail(false);
            }}
            className={`text-left p-2 sm:p-2.5 rounded-xl border transition-all cursor-pointer min-w-0 ${activeTab === 'mentors' && staffWorkloadFilter === 'ALL'
                ? 'bg-indigo-50/70 dark:bg-indigo-950/25 border-indigo-300 dark:border-indigo-700/70'
                : 'bg-slate-50/70 dark:bg-navy-900/50 border-slate-200/80 dark:border-navy-800 hover:border-indigo-300 dark:hover:border-indigo-800'
              }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                <span className="sm:hidden">Mentors</span>
                <span className="hidden sm:inline">Eligible Mentors</span>
              </span>
              <Users className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-indigo-500 shrink-0 hidden sm:block" />
            </div>
            <div className="text-base sm:text-xl font-black text-slate-900 dark:text-white mt-0.5 tabular-nums leading-tight">
              {kpiStats.totalMentors}
            </div>
            <div className="hidden sm:block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {kpiStats.activeMentors} active{kpiStats.disabledMentors > 0 ? ` | ${kpiStats.disabledMentors} off` : ''}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('mentors');
              setStaffWorkloadFilter('ALLOCATED');
              setMobileShowDetail(false);
            }}
            className={`text-left p-2 sm:p-2.5 rounded-xl border transition-all cursor-pointer min-w-0 ${activeTab === 'mentors' && staffWorkloadFilter === 'ALLOCATED'
                ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-300 dark:border-emerald-700/70'
                : 'bg-slate-50/70 dark:bg-navy-900/50 border-slate-200/80 dark:border-navy-800 hover:border-emerald-300 dark:hover:border-emerald-800'
              }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                <span className="sm:hidden">Assigned</span>
                <span className="hidden sm:inline">Assigned Mentees</span>
              </span>
              <UserCheck className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-500 shrink-0 hidden sm:block" />
            </div>
            <div className="text-base sm:text-xl font-black text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums leading-tight">
              {kpiStats.totalAssigned}
            </div>
            <div className="hidden sm:block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              Avg {kpiStats.avgPerActive} / active
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('assign')}
            className={`text-left p-2 sm:p-2.5 rounded-xl border transition-all cursor-pointer min-w-0 ${activeTab === 'assign'
                ? 'bg-amber-50/80 dark:bg-amber-950/25 border-amber-300 dark:border-amber-700/70'
                : 'bg-slate-50/70 dark:bg-navy-900/50 border-slate-200/80 dark:border-navy-800 hover:border-amber-300 dark:hover:border-amber-800'
              }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                <span className="sm:hidden">Queue</span>
                <span className="hidden sm:inline">Unassigned Queue</span>
              </span>
              <UserPlus className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-500 shrink-0 hidden sm:block" />
            </div>
            <div className="text-base sm:text-xl font-black text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums leading-tight">
              {unassigned.length}
            </div>
            <div className="hidden sm:block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {unassigned.length === 0 ? 'All assigned' : 'Ready to assign'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('mentors');
              setStaffWorkloadFilter('EMPTY');
              setMobileShowDetail(false);
            }}
            className={`text-left p-2 sm:p-2.5 rounded-xl border transition-all cursor-pointer min-w-0 ${activeTab === 'mentors' && staffWorkloadFilter === 'EMPTY'
                ? 'bg-sky-50/80 dark:bg-sky-950/25 border-sky-300 dark:border-sky-700/70'
                : 'bg-slate-50/70 dark:bg-navy-900/50 border-slate-200/80 dark:border-navy-800 hover:border-sky-300 dark:hover:border-sky-800'
              }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                <span className="sm:hidden">Empty</span>
                <span className="hidden sm:inline">Empty Mentors</span>
              </span>
              <Activity className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-sky-500 shrink-0 hidden sm:block" />
            </div>
            <div className="text-base sm:text-xl font-black text-sky-600 dark:text-sky-400 mt-0.5 tabular-nums leading-tight">
              {kpiStats.emptyActive}
            </div>
            <div className="hidden sm:block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              0 mentees assigned
            </div>
          </button>
        </div>

        {/* Clean Segmented Mode Switcher (Equal Width & Height) */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-navy-900 border border-slate-200/80 dark:border-navy-800">
          <button
            type="button"
            onClick={() => setActiveTab('mentors')}
            className={`min-w-0 min-h-[42px] flex items-center justify-center gap-1.5 py-2 px-2 sm:px-3 rounded-lg text-xs font-black transition-all cursor-pointer ${activeTab === 'mentors'
                ? 'bg-white dark:bg-navy-950 text-slate-900 dark:text-white shadow-xs border border-slate-200/80 dark:border-navy-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
          >
            <UserCheck className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            <span className="truncate">Staff &amp; Portfolios</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 shrink-0 whitespace-nowrap">
              {filteredStaffList.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('assign')}
            className={`min-w-0 min-h-[42px] flex items-center justify-center gap-1.5 py-2 px-2 sm:px-3 rounded-lg text-xs font-black transition-all cursor-pointer ${activeTab === 'assign'
                ? 'bg-white dark:bg-navy-950 text-slate-900 dark:text-white shadow-xs border border-slate-200/80 dark:border-navy-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
          >
            <UserPlus className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span className="truncate">Assign Queue</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold shrink-0 whitespace-nowrap ${unassigned.length > 0
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              }`}>
              {unassigned.length}<span className="hidden sm:inline"> pending</span>
            </span>
          </button>
        </div>
      </div>

      {/* 2. TAB 1: STAFF & PORTFOLIOS (1-BY-1 CHECKER + UNASSIGN + QUICK JUMP TO ASSIGN) */}
      {activeTab === 'mentors' && (
        <div className="space-y-3">
          {/* Clean Filter & View Bar */}
          <div className="bg-white dark:bg-navy-950 rounded-2xl border border-slate-200 dark:border-navy-800 p-2.5 sm:p-3 shadow-xs space-y-2">
            <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2">
              {/* Search Staff */}
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={staffSearchQuery}
                  onChange={(e) => setStaffSearchQuery(e.target.value)}
                  placeholder="Search mentor by name, @username, dept..."
                  className="w-full h-10 pl-9 pr-9 rounded-xl bg-slate-50 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 focus:border-brand-500 outline-none focus:outline-none focus:ring-0 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 placeholder:text-slate-400 transition-colors"
                />
                {staffSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setStaffSearchQuery('')}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer absolute right-2 top-1/2 -translate-y-1/2"
                    title="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-[1fr_1fr_auto] sm:flex items-center gap-1.5">
                <div className="min-w-0 sm:w-44">
                  <CustomDropdown
                    id="staff-dept-filter"
                    label=""
                    icon={Building2}
                    value={staffDeptFilter}
                    onChange={setStaffDeptFilter}
                    options={deptOptions}
                    triggerClassName="w-full h-9 px-2.5 sm:px-3 rounded-xl border bg-slate-50 dark:bg-navy-900 border-slate-200 dark:border-navy-700 text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-brand-500 whitespace-nowrap"
                  />
                </div>

                <div className="min-w-0 sm:w-40">
                  <CustomDropdown
                    id="staff-sort-select"
                    label=""
                    icon={ArrowUpDown}
                    hideTriggerBadge={true}
                    value={staffSortMode}
                    onChange={(v) => setStaffSortMode(v as StaffSortMode)}
                    options={[
                      { value: 'MENTEES_DESC', label: 'Most Mentees' },
                      { value: 'MENTEES_ASC', label: 'Fewest Mentees' },
                      { value: 'NAME_ASC', label: 'Name (A → Z)' }
                    ]}
                    triggerClassName="w-full h-9 px-2.5 sm:px-3 rounded-xl border bg-slate-50 dark:bg-navy-900 border-slate-200 dark:border-navy-700 text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-brand-500 whitespace-nowrap"
                  />
                </div>

                {/* View Switcher */}
                <div className="flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 shrink-0">
                  <button
                    type="button"
                    onClick={() => setStaffViewMode('inspector')}
                    className={`px-2 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all cursor-pointer ${staffViewMode === 'inspector'
                        ? 'bg-white dark:bg-navy-950 text-brand-600 dark:text-brand-400 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    title="Split Inspector View (1-by-1 Staff Checking)"
                  >
                    <PanelLeft className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Inspector</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStaffViewMode('grid')}
                    className={`px-2 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all cursor-pointer ${staffViewMode === 'grid'
                        ? 'bg-white dark:bg-navy-950 text-brand-600 dark:text-brand-400 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    title="Compact Cards Grid"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Grid</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Workload Quick Filter Pills */}
            <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-slate-100 dark:border-navy-800">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                {([
                  { id: 'ALL', label: 'All Mentors' },
                  { id: 'ALLOCATED', label: 'Has Mentees' },
                  { id: 'EMPTY', label: 'Empty (0)' },
                  { id: 'FULL', label: capacityCap >= 9999 ? '20+ Mentees' : `Full (${capacityCap}+)` },
                  { id: 'DISABLED', label: 'Disabled' }
                ] as { id: WorkloadFilter; label: string }[]).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setStaffWorkloadFilter(pill.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${staffWorkloadFilter === pill.id
                        ? 'bg-brand-600 text-white shadow-2xs'
                        : 'bg-slate-100 dark:bg-navy-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-navy-800'
                      }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              {hasStaffFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setStaffSearchQuery('');
                    setStaffDeptFilter('ALL');
                    setStaffWorkloadFilter('ALL');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-[11px] font-bold flex items-center gap-1 hover:bg-rose-100 cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                  <span>Reset Filters</span>
                </button>
              )}
            </div>
          </div>

          {/* INSPECTOR VIEW: Master-Detail 1-by-1 Staff Checking */}
          {staffViewMode === 'inspector' ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">

              {/* LEFT: Compact Mentor List */}
              <div className={`lg:col-span-5 xl:col-span-4 bg-white dark:bg-navy-950 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-xs overflow-hidden ${mobileShowDetail ? 'hidden lg:block' : 'block'}`}>
                <div className="px-4 py-3 border-b border-slate-100 dark:border-navy-800 bg-slate-50/70 dark:bg-navy-900/60 flex items-center justify-between gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Mentors ({filteredStaffList.length})
                  </span>
                  {filteredStaffList.length > 1 && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => stepMentor(-1)}
                        className="p-1 rounded-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-slate-600 dark:text-slate-300 hover:border-brand-500 cursor-pointer"
                        title="Previous mentor"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => stepMentor(1)}
                        className="p-1 rounded-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-slate-600 dark:text-slate-300 hover:border-brand-500 cursor-pointer"
                        title="Next mentor"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="divide-y divide-slate-100 dark:divide-navy-800/80 max-h-[380px] lg:max-h-[460px] overflow-y-auto custom-scrollbar">
                  {loading ? (
                    <div className="p-8 text-center text-xs text-slate-500 animate-pulse">Loading mentors...</div>
                  ) : filteredStaffList.length === 0 ? (
                    <div className="p-8 text-center space-y-2">
                      <Users className="w-8 h-8 text-slate-300 dark:text-navy-700 mx-auto" />
                      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        No mentors match the current filter criteria.
                      </p>
                    </div>
                  ) : (
                    filteredStaffList.map((st: any) => {
                      const isSelected = st.id === selectedStaffId;
                      const count = st.assigned_count || 0;
                      const displayName = formatStaffName(st.full_name, st.username);
                      const percent = capacityCap < 9999 ? Math.min(100, Math.round((count / capacityCap) * 100)) : 0;

                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => selectMentor(st.id, true)}
                          className={`w-full text-left px-3 py-2.5 flex items-center gap-2.5 transition-colors cursor-pointer ${isSelected
                              ? 'bg-brand-50/80 dark:bg-brand-950/30 border-l-4 border-l-brand-600'
                              : 'hover:bg-slate-50 dark:hover:bg-navy-900/60 border-l-4 border-l-transparent'
                            }`}
                        >
                          <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-xs font-black text-white shrink-0 ${!st.is_active
                              ? 'bg-slate-400'
                              : count === 0
                                ? 'bg-slate-600'
                                : 'bg-gradient-to-br from-indigo-600 to-brand-600'
                            }`}>
                            {getStaffInitials(displayName)}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                                {displayName}
                              </span>
                              <span className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-black shrink-0 ${!st.is_active
                                  ? 'bg-slate-100 text-slate-500 dark:bg-navy-800 dark:text-slate-400'
                                  : count === 0
                                    ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                }`}>
                                {count}{capacityCap < 9999 ? `/${capacityCap}` : ''}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              <span className="font-semibold text-indigo-600 dark:text-indigo-400 shrink-0">
                                {st.department || 'GENERAL'}
                              </span>
                              <span>|</span>
                              <span className="truncate font-mono">@{st.username}</span>
                              {!st.is_active && (
                                <span className="ml-auto text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 shrink-0">
                                  Disabled
                                </span>
                              )}
                            </div>

                            {capacityCap < 9999 && (
                              <div className="w-full h-1 rounded-full bg-slate-200 dark:bg-navy-800 mt-1.5 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${count >= capacityCap ? 'bg-rose-500' : 'bg-brand-600'
                                    }`}
                                  style={{ width: `${percent}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* RIGHT: Selected Mentor Portfolio & Inline Verification */}
              <div className={`lg:col-span-7 xl:col-span-8 bg-white dark:bg-navy-950 rounded-2xl border border-slate-200 dark:border-navy-800 shadow-xs overflow-hidden ${mobileShowDetail ? 'block' : 'hidden lg:block'}`}>
                {!selectedStaff ? (
                  <div className="p-12 text-center space-y-2 text-slate-400">
                    <UserCheck className="w-10 h-10 mx-auto opacity-30" />
                    <p className="text-sm font-bold">Select a mentor to inspect their assigned students.</p>
                  </div>
                ) : (
                  <div>
                    {/* Top 1-by-1 Stepper Bar */}
                    <div className="px-4 py-2.5 border-b border-slate-100 dark:border-navy-800 bg-slate-50/70 dark:bg-navy-900/60 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setMobileShowDetail(false)}
                          className="lg:hidden px-2.5 py-1 rounded-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>Mentors</span>
                        </button>
                        <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                          Mentor <strong className="text-slate-900 dark:text-white">{selectedStaffIndex + 1}</strong> of {filteredStaffList.length}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => stepMentor(-1)}
                          disabled={filteredStaffList.length <= 1}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-brand-500 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                          <span>Prev</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => stepMentor(1)}
                          disabled={filteredStaffList.length <= 1}
                          className="px-2.5 py-1 rounded-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-brand-500 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                        >
                          <span>Next</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="p-4 sm:p-5 space-y-4">
                      {/* Mentor Identity + Primary Actions */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-navy-800">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center text-sm font-black text-white shrink-0 shadow-xs ${!selectedStaff.is_active ? 'bg-slate-400' : 'bg-gradient-to-br from-indigo-600 to-brand-600'
                            }`}>
                            {getStaffInitials(formatStaffName(selectedStaff.full_name, selectedStaff.username))}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white break-words">
                                {formatStaffName(selectedStaff.full_name, selectedStaff.username)}
                              </h4>
                              <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 text-[10px] font-black uppercase">
                                {selectedStaff.department || 'GENERAL'}
                              </span>
                              <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${selectedStaff.is_active
                                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                                }`}>
                                {selectedStaff.is_active ? 'Active' : 'Disabled'}
                              </span>
                            </div>

                            <div className="flex items-center gap-2 flex-wrap mt-1 text-xs text-slate-500 dark:text-slate-400">
                              <button
                                type="button"
                                onClick={(e) => handleCopyStaff(selectedStaff.username, e)}
                                className="inline-flex items-center gap-1 font-mono font-semibold hover:text-brand-600 dark:hover:text-brand-400 cursor-pointer"
                                title="Copy username"
                              >
                                <span>@{selectedStaff.username}</span>
                                {copiedStaffName === selectedStaff.username ? (
                                  <Check className="w-3 h-3 text-emerald-500" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                              <span>|</span>
                              <span className="inline-flex items-center gap-1 break-all">
                                <Mail className="w-3 h-3 shrink-0" />
                                {selectedStaff.email || 'No email'}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          {selectedStaff.is_active && (
                            <button
                              type="button"
                              onClick={() => handleJumpToAssignForMentor(selectedStaff)}
                              className="h-9 px-3.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>Assign Students</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => triggerToggleStatusModal(selectedStaff)}
                            className={`h-9 px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${selectedStaff.is_active
                                ? 'bg-slate-50 hover:bg-amber-50 text-slate-700 hover:text-amber-700 border-slate-200 dark:bg-navy-900 dark:text-slate-300 dark:border-navy-700 dark:hover:text-amber-300'
                                : 'bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                              }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                            <span>{selectedStaff.is_active ? 'Disable' : 'Enable'}</span>
                          </button>
                        </div>
                      </div>

                      {/* 3 Portfolio Summary Metrics */}
                      <div className="grid grid-cols-3 gap-2.5">
                        <div className="p-3 rounded-xl bg-slate-50 dark:bg-navy-900/70 border border-slate-200/70 dark:border-navy-800">
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                            Assigned Mentees
                          </span>
                          <span className="text-lg sm:text-xl font-black text-slate-900 dark:text-white mt-0.5 block tabular-nums">
                            {isLoadingRoster ? '—' : mentorPortfolioStats.total}
                            {capacityCap < 9999 && <span className="text-xs font-bold text-slate-400"> / {capacityCap}</span>}
                          </span>
                        </div>
                        <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-900/40">
                          <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300 block">
                            Solvers (≥30)
                          </span>
                          <span className="text-lg sm:text-xl font-black text-emerald-600 dark:text-emerald-400 mt-0.5 block tabular-nums">
                            {isLoadingRoster ? '—' : mentorPortfolioStats.activeSolvers}
                          </span>
                        </div>
                        <div className="p-3 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/20 border border-indigo-200/70 dark:border-indigo-900/40">
                          <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300 block">
                            Avg Solved
                          </span>
                          <span className="text-lg sm:text-xl font-black text-indigo-600 dark:text-indigo-400 mt-0.5 block tabular-nums">
                            {isLoadingRoster ? '—' : mentorPortfolioStats.avgSolved}
                          </span>
                        </div>
                      </div>

                      {/* Roster Search & Bulk Unassign Controls */}
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                        <div className="relative flex-1 min-w-0">
                          <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={rosterSearchQuery}
                            onChange={(e) => setRosterSearchQuery(e.target.value)}
                            placeholder="Filter this mentor's students by name, reg no, handle..."
                            className="w-full h-9 pl-8 pr-8 rounded-xl bg-slate-50 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 focus:border-brand-500 outline-none focus:outline-none focus:ring-0 text-xs font-semibold text-slate-800 dark:text-slate-100 placeholder:text-slate-400 transition-colors"
                          />
                          {rosterSearchQuery && (
                            <button
                              type="button"
                              onClick={() => setRosterSearchQuery('')}
                              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer absolute right-1.5 top-1/2 -translate-y-1/2"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {filteredMentorRoster.length > 0 && (
                            <button
                              type="button"
                              onClick={toggleSelectAllRoster}
                              className="h-9 px-3 rounded-xl border border-slate-200 dark:border-navy-700 bg-slate-50 dark:bg-navy-900 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-brand-500 cursor-pointer whitespace-nowrap"
                            >
                              {selectedRosterStudents.length === filteredMentorRoster.length
                                ? 'Deselect All'
                                : `Select All (${filteredMentorRoster.length})`}
                            </button>
                          )}

                          {selectedRosterStudents.length > 0 && (
                            <button
                              type="button"
                              onClick={handleBulkUnassign}
                              disabled={unassignProcessing}
                              className="h-9 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer whitespace-nowrap"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                              <span>Unassign ({selectedRosterStudents.length})</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Assigned Students List */}
                      {isLoadingRoster ? (
                        <div className="py-12 text-center space-y-2">
                          <RefreshCw className="w-6 h-6 text-brand-500 animate-spin mx-auto" />
                          <p className="text-xs font-semibold text-slate-500">Loading mentor portfolio...</p>
                        </div>
                      ) : filteredMentorRoster.length === 0 ? (
                        <div className="py-10 px-4 text-center rounded-2xl bg-slate-50 dark:bg-navy-900/60 border border-dashed border-slate-200 dark:border-navy-700 space-y-2.5">
                          <Users className="w-8 h-8 text-slate-300 dark:text-navy-600 mx-auto" />
                          <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                            {assignedStudents.length === 0
                              ? 'No students are currently assigned to this mentor.'
                              : 'No assigned students match your search query.'}
                          </p>
                          {assignedStudents.length === 0 && selectedStaff.is_active && unassigned.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleJumpToAssignForMentor(selectedStaff)}
                              className="px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>Assign Students to {formatStaffName(selectedStaff.full_name, selectedStaff.username)}</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        <>
                          {/* Mobile Roster Cards */}
                          <div className="space-y-2 md:hidden">
                            {filteredMentorRoster.map((s: any, idx: number) => {
                              const isSel = selectedRosterStudents.includes(s.id);
                              return (
                                <div
                                  key={s.id}
                                  onClick={() => toggleRosterStudent(s.id)}
                                  className={`p-3 rounded-xl border transition-all cursor-pointer select-none ${isSel
                                      ? 'bg-rose-50/80 dark:bg-rose-950/40 border-rose-400 dark:border-rose-600'
                                      : 'bg-slate-50/60 dark:bg-navy-900/50 border-slate-200 dark:border-navy-800'
                                    }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0 flex-1">
                                      <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${isSel ? 'bg-rose-600 border-rose-600 text-white' : 'bg-white dark:bg-navy-950 border-slate-300 dark:border-navy-600'
                                        }`}>
                                        {isSel && <Check className="w-3 h-3 stroke-[3]" />}
                                      </div>
                                      <span className="font-mono text-[10px] font-bold text-slate-400">#{idx + 1}</span>
                                      <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">{s.name}</span>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-mono text-[10px] font-bold">
                                        {s.total_solved || 0}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setStudentToUnassign({ student: s, staffId: selectedStaff.id });
                                        }}
                                        className="p-1 rounded-lg bg-rose-100 dark:bg-rose-950 text-rose-600 dark:text-rose-400 cursor-pointer"
                                        title="Unassign student"
                                      >
                                        <UserMinus className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5 flex-wrap mt-1.5 text-[10px] text-slate-600 dark:text-slate-300 font-mono">
                                    <span>{s.reg_no}</span>
                                    <span className="text-slate-300 dark:text-slate-600">|</span>
                                    <span>{formatRomanYearLabel(s.year_level, s.reg_no)}</span>
                                    {s.username && (
                                      <>
                                        <span className="text-slate-300 dark:text-slate-600">|</span>
                                        <span className="text-indigo-600 dark:text-indigo-300">@{s.username}</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {/* Desktop Roster Table */}
                          <div className="hidden md:block overflow-x-auto max-h-[420px] overflow-y-auto rounded-xl border border-slate-200 dark:border-navy-800 custom-scrollbar">
                            <table className="w-full text-left text-xs">
                              <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-navy-900 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-navy-800">
                                <tr>
                                  <th className="p-2.5 text-center w-10">
                                    <input
                                      type="checkbox"
                                      checked={selectedRosterStudents.length === filteredMentorRoster.length && filteredMentorRoster.length > 0}
                                      onChange={toggleSelectAllRoster}
                                      className="rounded border-slate-300 text-rose-600 cursor-pointer"
                                    />
                                  </th>
                                  <th className="p-2.5 w-10 text-center">#</th>
                                  <th className="p-2.5">Register No</th>
                                  <th className="p-2.5">Student Name</th>
                                  <th className="p-2.5">Year</th>
                                  <th className="p-2.5">Handle</th>
                                  <th className="p-2.5 text-right">Solved</th>
                                  <th className="p-2.5 text-center">Action</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-navy-800/80">
                                {filteredMentorRoster.map((s: any, idx: number) => {
                                  const isSel = selectedRosterStudents.includes(s.id);
                                  return (
                                    <tr
                                      key={s.id}
                                      onClick={() => toggleRosterStudent(s.id)}
                                      className={`cursor-pointer transition-colors ${isSel ? 'bg-rose-50/70 dark:bg-rose-950/30' : 'hover:bg-slate-50 dark:hover:bg-navy-900/50'
                                        }`}
                                    >
                                      <td className="p-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                                        <input
                                          type="checkbox"
                                          checked={isSel}
                                          onChange={() => toggleRosterStudent(s.id)}
                                          className="rounded border-slate-300 text-rose-600 cursor-pointer"
                                        />
                                      </td>
                                      <td className="p-2.5 text-center font-mono text-slate-400">#{idx + 1}</td>
                                      <td className="p-2.5 font-mono font-bold text-slate-800 dark:text-slate-200">{s.reg_no}</td>
                                      <td className="p-2.5 font-bold text-slate-900 dark:text-white">{s.name}</td>
                                      <td className="p-2.5 font-mono text-slate-600 dark:text-slate-300">{s.year_level || '—'}</td>
                                      <td className="p-2.5 font-mono font-semibold text-indigo-600 dark:text-indigo-300">
                                        {s.username ? `@${s.username}` : '—'}
                                      </td>
                                      <td className="p-2.5 text-right font-mono font-bold text-slate-800 dark:text-slate-200">
                                        {s.total_solved || 0}
                                      </td>
                                      <td className="p-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                                        <button
                                          type="button"
                                          onClick={() => setStudentToUnassign({ student: s, staffId: selectedStaff.id })}
                                          className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white dark:bg-rose-950/50 dark:text-rose-400 dark:hover:bg-rose-600 dark:hover:text-white transition-colors cursor-pointer"
                                          title="Unassign student"
                                        >
                                          <UserMinus className="w-3.5 h-3.5" />
                                        </button>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </>
                      )}

                      {isFetchingRoster && !isLoadingRoster && (
                        <div className="text-[11px] text-slate-400 flex items-center gap-1.5 justify-end">
                          <RefreshCw className="w-3 h-3 animate-spin" />
                          <span>Syncing roster...</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* GRID VIEW: Compact Overview Cards */
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {loading ? (
                <div className="col-span-full py-10 text-center text-xs text-slate-500 animate-pulse">Loading mentors...</div>
              ) : filteredStaffList.length === 0 ? (
                <div className="col-span-full py-10 text-center text-xs text-slate-400">No mentors match the selected filter criteria.</div>
              ) : (
                filteredStaffList.map((st: any) => {
                  const count = st.assigned_count || 0;
                  const displayName = formatStaffName(st.full_name, st.username);
                  const isFull = capacityCap < 9999 && count >= capacityCap;
                  const percent = capacityCap < 9999 ? Math.min(100, Math.round((count / capacityCap) * 100)) : 0;

                  return (
                    <div
                      key={st.id}
                      className="bg-white dark:bg-navy-950 rounded-2xl border border-slate-200 dark:border-navy-800 p-4 shadow-xs hover:border-brand-500/60 transition-all flex flex-col justify-between gap-3"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-xs font-black text-white shrink-0 ${!st.is_active ? 'bg-slate-400' : 'bg-gradient-to-br from-indigo-600 to-brand-600'
                            }`}>
                            {getStaffInitials(displayName)}
                          </div>
                          <div className="min-w-0">
                            <h4 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">{displayName}</h4>
                            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">@{st.username}</p>
                          </div>
                        </div>

                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase shrink-0 ${!st.is_active
                            ? 'bg-slate-100 text-slate-600 dark:bg-navy-800 dark:text-slate-400'
                            : isFull
                              ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                              : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          }`}>
                          {!st.is_active ? 'Disabled' : isFull ? 'Full' : 'Active'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-navy-900 text-slate-700 dark:text-slate-300 font-bold text-[11px]">
                          {st.department || 'GENERAL'}
                        </span>
                        <span className="font-mono font-black text-slate-900 dark:text-white">
                          {count} / {capLimitDisplay} mentees
                        </span>
                      </div>

                      {capacityCap < 9999 && (
                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-navy-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${isFull ? 'bg-rose-500' : 'bg-brand-600'}`}
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                      )}

                      <div className="flex items-center gap-2 pt-1 border-t border-slate-100 dark:border-navy-800">
                        <button
                          type="button"
                          onClick={() => {
                            selectMentor(st.id, true);
                            setStaffViewMode('inspector');
                          }}
                          className="flex-1 py-2 px-3 rounded-xl bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-600 dark:hover:text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Inspect</span>
                        </button>
                        {st.is_active && (
                          <button
                            type="button"
                            onClick={() => handleJumpToAssignForMentor(st)}
                            className="py-2 px-3 rounded-xl bg-slate-100 hover:bg-brand-600 text-slate-700 hover:text-white dark:bg-navy-900 dark:text-slate-200 dark:hover:bg-brand-600 dark:hover:text-white text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>Assign</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. TAB 2: ASSIGN UNASSIGNED QUEUE */}
      {activeTab === 'assign' && (
        <div className="space-y-3">
          {/* Target Mentor Assignment Bar */}
          <div className="bg-gradient-to-br from-white via-white to-indigo-50/40 dark:from-navy-950 dark:via-navy-950 dark:to-indigo-950/20 rounded-2xl border border-slate-200 dark:border-navy-800 p-3 sm:p-4 shadow-sm space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div className="flex-1 min-w-0 space-y-1">
                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Target Mentor for Selected Students
                </label>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <div className="flex-1 max-w-md">
                    <CustomDropdown
                      id="assign-target-staff"
                      label=""
                      options={staffOptions}
                      value={targetStaffId ? String(targetStaffId) : ''}
                      onChange={(val) => setTargetStaffId(val ? Number(val) : '')}
                      icon={UserPlus}
                      hideTriggerBadge={true}
                      placeholder="Choose Mentor to Assign..."
                    />
                  </div>

                  {targetStaffObj && (
                    <div className="px-3 py-2 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/60 text-xs font-semibold text-indigo-800 dark:text-indigo-200 flex items-center gap-2">
                      <span>
                        Current: <strong>{targetStaffObj.assigned_count || 0}</strong>
                        {selectedStudents.length > 0 && (
                          <> → <strong>{(targetStaffObj.assigned_count || 0) + selectedStudents.length}</strong></>
                        )}
                        {capacityCap < 9999 && <> / {capacityCap}</>}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="hidden md:flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleBulkAssign}
                  disabled={selectedStudents.length === 0 || !targetStaffId}
                  className="h-10 px-5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-black flex items-center gap-2 shadow-sm transition-all cursor-pointer whitespace-nowrap"
                >
                  <span>Assign Selected ({selectedStudents.length})</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Filters + Range Bar */}
            <div className="pt-3 border-t border-slate-200/70 dark:border-navy-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-black text-slate-800 dark:text-slate-100">Find students</p>
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Search and filter the queue before selecting.</p>
                </div>
                {hasQueueFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDept('ALL');
                      setSelectedYear('ALL');
                      setSearchQuery('');
                    }}
                    className="h-8 px-2.5 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 text-slate-600 dark:text-slate-300 hover:border-rose-300 hover:text-rose-600 dark:hover:text-rose-400 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer shrink-0 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Reset</span>
                  </button>
                )}
              </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center">
              <div className="lg:col-span-5 relative min-w-0">
                <Search className="w-4 h-4 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search unassigned by reg no, name, handle..."
                  className="w-full h-11 pl-10 pr-9 rounded-xl bg-white/80 dark:bg-navy-900/80 border border-slate-200 dark:border-navy-700 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 outline-none text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 placeholder:text-slate-400 transition-all"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer absolute right-2 top-1/2 -translate-y-1/2"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="lg:col-span-7 grid grid-cols-2 items-center gap-2">
                <div className="min-w-0 sm:flex-1 sm:min-w-[150px]">
                  <CustomDropdown
                    label=""
                    options={deptOptions}
                    value={String(selectedDept)}
                    onChange={setSelectedDept}
                    icon={Building2}
                    triggerClassName="w-full h-11 px-3 rounded-xl border bg-white/80 dark:bg-navy-900/80 border-slate-200 dark:border-navy-700 text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-brand-500 whitespace-nowrap"
                  />
                </div>
                <div className="min-w-0 sm:flex-1 sm:min-w-[130px]">
                  <CustomDropdown
                    label=""
                    options={yearOptions}
                    value={selectedYear}
                    onChange={setSelectedYear}
                    icon={Filter}
                    triggerClassName="w-full h-11 px-3 rounded-xl border bg-white/80 dark:bg-navy-900/80 border-slate-200 dark:border-navy-700 text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-brand-500 whitespace-nowrap"
                  />
                </div>
              </div>
            </div>
            </div>

            {/* Clean Batch & Range Selector */}
            <div className="pt-3 border-t border-slate-200/70 dark:border-navy-800 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-black text-slate-800 dark:text-slate-100">Quick select</p>
                  <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Select exact rows, or switch to Reg No to match register-number endings.</p>
                </div>
                {selectedStudents.length > 0 && (
                  <span className="self-start sm:self-auto px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[10px] font-black">
                    {selectedStudents.length} selected
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: '1–20', from: '1', to: '20' },
                  { label: '21–40', from: '21', to: '40' },
                  { label: '41–60', from: '41', to: '60' }
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={filteredUnassigned.length === 0}
                    onClick={() => selectRange(preset.from, preset.to, rangeMode)}
                    className="min-h-8 px-3 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 hover:border-brand-400 hover:bg-brand-600 hover:text-white text-slate-700 dark:text-slate-200 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40"
                  >
                    {rangeMode === 'reg_no' ? `Reg ${preset.label}` : `#${preset.label}`}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={filteredUnassigned.length === 0}
                  onClick={toggleSelectAllQueue}
                  className={`min-h-8 px-3 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40 ${selectedStudents.length === filteredUnassigned.length && filteredUnassigned.length > 0
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-white dark:bg-navy-900 border-slate-200 dark:border-navy-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500 hover:bg-emerald-600 hover:text-white'
                    }`}
                >
                  All ({filteredUnassigned.length})
                </button>
                {selectedStudents.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedStudents([])}
                    className="min-h-8 px-3 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                  >
                    Clear ({selectedStudents.length})
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-navy-900 border border-slate-200 dark:border-navy-700">
                  <button
                    type="button"
                    onClick={() => setRangeMode('reg_no')}
                    className={`min-h-8 px-2.5 rounded-md text-[10px] font-bold cursor-pointer ${rangeMode === 'reg_no' ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-500 dark:text-slate-400'
                      }`}
                  >
                    Reg No
                  </button>
                  <button
                    type="button"
                    onClick={() => setRangeMode('index')}
                    className={`min-h-8 px-2.5 rounded-md text-[10px] font-bold cursor-pointer ${rangeMode === 'index' ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-500 dark:text-slate-400'
                      }`}
                  >
                    Row #
                  </button>
                </div>

                <input
                  type="text"
                  value={rangeFrom}
                  onChange={(e) => setRangeFrom(e.target.value)}
                  placeholder="From"
                  className="w-16 h-9 rounded-lg border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900 text-center text-xs font-bold text-slate-800 dark:text-white outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 transition-all"
                />
                <span className="text-[11px] font-medium text-slate-400">to</span>
                <input
                  type="text"
                  value={rangeTo}
                  onChange={(e) => setRangeTo(e.target.value)}
                  placeholder="To"
                  className="w-16 h-9 rounded-lg border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900 text-center text-xs font-bold text-slate-800 dark:text-white outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 transition-all"
                />
                <button
                  type="button"
                  onClick={() => selectRange(rangeFrom, rangeTo, rangeMode)}
                  className="h-9 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-black shadow-sm hover:shadow transition-all cursor-pointer"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>

          {/* Unassigned Queue Data List */}
          <div className="bg-white dark:bg-navy-950 rounded-2xl border border-slate-200 dark:border-navy-800 p-3 sm:p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100 dark:border-navy-800">
              <div className="min-w-0">
                <p className="text-sm font-black text-slate-900 dark:text-white">
                  Unassigned students
                </p>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {filteredUnassigned.length}
                  {unassigned.length !== filteredUnassigned.length ? ` of ${unassigned.length}` : ''} available to assign
                </p>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline text-right">
                Tip: Click first student, then Shift+Click last student for a range
              </span>
            </div>

            {loading ? (
              <div className="py-12 text-center text-xs text-slate-500 animate-pulse">Loading unassigned students...</div>
            ) : filteredUnassigned.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
                <p className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                  {unassigned.length === 0
                    ? 'All active students are assigned to mentors!'
                    : 'No unassigned students match your current filter.'}
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Queue Cards */}
                <div className="space-y-2.5 md:hidden">
                  {filteredUnassigned.map((st: any, index: number) => {
                    const isSelected = selectedStudents.includes(st.id);
                    return (
                      <button
                        type="button"
                        key={st.id}
                        onClick={(e) => handleStudentRowClick(st.id, index, e)}
                        aria-pressed={isSelected}
                        className={`w-full p-3.5 rounded-2xl border text-left transition-all cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 ${isSelected
                            ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-400 dark:border-sky-600 shadow-sm'
                            : 'bg-white dark:bg-navy-900/50 border-slate-200 dark:border-navy-800 hover:border-indigo-300 dark:hover:border-indigo-700 hover:shadow-sm'
                          }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <span className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${isSelected ? 'bg-sky-600 border-sky-600 text-white' : 'bg-white dark:bg-navy-950 border-slate-300 dark:border-navy-600'
                              }`}>
                              {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                            </span>
                            <span className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-navy-800 font-mono text-[10px] font-bold text-slate-500 dark:text-slate-400 shrink-0">#{index + 1}</span>
                            <span className="text-sm font-black text-slate-900 dark:text-white truncate">{st.name}</span>
                          </div>
                          <span className={`px-2.5 py-1 rounded-full font-mono text-[10px] font-black shrink-0 ${(st.total_solved || 0) > 0
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-100 dark:bg-navy-800 text-slate-500 dark:text-slate-400'
                            }`}>
                            {st.total_solved || 0} solved
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap mt-2 pl-[30px] text-[10px] font-mono text-slate-600 dark:text-slate-300">
                          <span className="font-bold text-slate-700 dark:text-slate-200">{st.reg_no}</span>
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                          <span className="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 font-bold">{st.department || 'GENERAL'}</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-navy-800 font-bold">{formatRomanYearLabel(st.year_level, st.reg_no)}</span>
                          {st.username && (
                            <span className="text-indigo-600 dark:text-indigo-300">@{st.username}</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Desktop Queue Table */}
                <div className="hidden md:block overflow-x-auto max-h-[420px] overflow-y-auto rounded-xl border border-slate-200 dark:border-navy-800 custom-scrollbar">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-navy-900 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-navy-800">
                      <tr>
                        <th className="p-3 text-center w-10">
                          <input
                            type="checkbox"
                            checked={selectedStudents.length === filteredUnassigned.length && filteredUnassigned.length > 0}
                            onChange={toggleSelectAllQueue}
                            className="rounded border-slate-300 text-sky-600 cursor-pointer"
                          />
                        </th>
                        <th className="p-3 w-12 text-center">#</th>
                        <th className="p-3">Register No</th>
                        <th className="p-3">Student Name</th>
                        <th className="p-3">Department</th>
                        <th className="p-3">Year</th>
                        <th className="p-3">Handle</th>
                        <th className="p-3 text-right">Total Solved</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-navy-800/80">
                      {filteredUnassigned.map((st: any, index: number) => {
                        const isSelected = selectedStudents.includes(st.id);
                        return (
                          <tr
                            key={st.id}
                            onClick={(e) => handleStudentRowClick(st.id, index, e)}
                            className={`cursor-pointer transition-colors ${isSelected ? 'bg-sky-50/80 dark:bg-sky-950/35' : 'hover:bg-slate-50 dark:hover:bg-navy-900/50'
                              }`}
                          >
                            <td className="p-3 text-center" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectStudent(st.id)}
                                className="rounded border-slate-300 text-sky-600 cursor-pointer"
                              />
                            </td>
                            <td className="p-3 font-mono font-bold text-slate-400 text-center">#{index + 1}</td>
                            <td className="p-3 font-mono font-bold text-slate-800 dark:text-slate-200">{st.reg_no}</td>
                            <td className="p-3 font-extrabold text-slate-900 dark:text-white">{st.name}</td>
                            <td className="p-3 font-bold text-sky-700 dark:text-sky-400">{st.department || 'INSTITUTIONAL'}</td>
                            <td className="p-3 font-mono text-slate-700 dark:text-slate-300">{st.year_level || '—'}</td>
                            <td className="p-3 font-mono font-semibold text-indigo-600 dark:text-indigo-300">
                              {st.username ? `@${st.username}` : '—'}
                            </td>
                            <td className="p-3 text-right font-mono font-bold text-slate-800 dark:text-slate-200">
                              {st.total_solved || 0}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL (AUTO-ASSIGN / REBALANCE / STATUS TOGGLE) */}
      {confirmModal.isOpen && (
        <GlobalModalBackdrop
          isOpen={true}
          className="flex items-center justify-center overflow-y-auto p-3 sm:p-4"
          ariaLabelledBy="staff-action-confirmation-title"
        >
          <div className="bg-white dark:bg-navy-950 w-full max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto p-5 sm:p-6 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-navy-700 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-navy-800 pb-3">
              <h3 id="staff-action-confirmation-title" className="font-extrabold text-base sm:text-lg text-slate-900 dark:text-white flex items-center gap-2">
                <AlertOctagon className={`w-5 h-5 shrink-0 ${confirmModal.type === 'toggle_status' && confirmModal.targetStaff?.is_active
                    ? 'text-rose-500'
                    : confirmModal.type === 'toggle_status'
                      ? 'text-emerald-500'
                      : 'text-amber-500'
                  }`} />
                <span>{confirmModal.title}</span>
              </h3>
              {!confirmModal.processing && (
                <button
                  type="button"
                  onClick={() => setConfirmModal({ isOpen: false, type: null, title: '', description: '' })}
                  aria-label="Close confirmation"
                  className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-navy-800 dark:hover:text-white cursor-pointer transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              )}
            </div>

            {confirmModal.result ? (
              <div className="space-y-4 py-2 text-center">
                <div className="w-12 h-12 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
                  <Check className="w-6 h-6" />
                </div>
                <h4 className="font-extrabold text-sm text-slate-900 dark:text-white">Auto-Assignment Completed</h4>
                <div className="grid grid-cols-3 gap-2 text-xs text-center p-3 rounded-2xl bg-slate-50 dark:bg-navy-800 border border-slate-200 dark:border-navy-700">
                  <div>
                    <p className="text-[10px] text-slate-600 dark:text-slate-300 uppercase font-bold">Assigned</p>
                    <p className="text-base font-black text-emerald-600">{confirmModal.result.assigned}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-600 dark:text-slate-300 uppercase font-bold">Unassigned</p>
                    <p className="text-base font-black text-amber-600">{confirmModal.result.remaining}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-600 dark:text-slate-300 uppercase font-bold">Active Mentors</p>
                    <p className="text-base font-black text-sky-600">{confirmModal.result.staffUpdated}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmModal({ isOpen: false, type: null, title: '', description: '' })}
                  className="w-full py-2.5 rounded-xl bg-sky-700 hover:bg-sky-800 text-white font-bold text-xs shadow-md cursor-pointer"
                >
                  Done
                </button>
              </div>
            ) : confirmModal.processing ? (
              <div className="text-center py-6 space-y-3">
                <RefreshCw className="w-8 h-8 text-sky-600 animate-spin mx-auto" />
                <p className="text-xs font-bold text-slate-800 dark:text-white">Processing operation...</p>
                <p className="text-[11px] text-slate-500">Updating mentor allocations in database.</p>
              </div>
            ) : (
              <>
                <div className={`rounded-xl border p-3.5 ${confirmModal.type === 'toggle_status' && confirmModal.targetStaff?.is_active
                    ? 'border-rose-200 bg-rose-50/80 dark:border-rose-900/60 dark:bg-rose-950/25'
                    : 'border-slate-200 bg-slate-50 dark:border-navy-800 dark:bg-navy-900/60'
                  }`}>
                  <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">{confirmModal.description}</p>
                </div>
                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setConfirmModal({ isOpen: false, type: null, title: '', description: '' })}
                    className="min-h-11 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-navy-800 dark:hover:bg-navy-700 text-slate-700 dark:text-slate-300 text-sm font-bold cursor-pointer transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirmModal.type === 'toggle_status') executeToggleStatus();
                      else if (confirmModal.type === 'auto_rebalance') executeAutoRebalance();
                    }}
                    className={`min-h-11 px-4 py-2 rounded-xl text-white text-sm font-black shadow-md cursor-pointer transition-colors ${confirmModal.type === 'toggle_status' && confirmModal.targetStaff?.is_active
                        ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
                        : confirmModal.type === 'toggle_status'
                          ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                          : 'bg-brand-600 hover:bg-brand-700 shadow-brand-600/20'
                      }`}
                  >
                    {confirmModal.type === 'toggle_status'
                      ? confirmModal.targetStaff?.is_active ? 'Deactivate Mentor' : 'Activate Mentor'
                      : 'Rebalance Workload'}
                  </button>
                </div>
              </>
            )}
          </div>
        </GlobalModalBackdrop>
      )}

      {/* ALLOCATION CONFIRMATION MODAL */}
      <AllocationConfirmationModal
        isOpen={showAllocationConfirmModal}
        onClose={() => setShowAllocationConfirmModal(false)}
        onConfirm={executeConfirmAllocation}
        targetStaff={targetStaffObj}
        selectedCount={selectedStudents.length}
      />

      {/* SINGLE UNASSIGN WARNING MODAL */}
      {studentToUnassign && (
        <GlobalModalBackdrop isOpen={true} className="flex items-center justify-center p-4">
          <div className="bg-white dark:bg-navy-950 w-full max-w-md p-6 rounded-3xl border border-rose-200 dark:border-rose-900/50 shadow-2xl space-y-5 text-center">
            <div className="w-14 h-14 bg-rose-100 dark:bg-rose-900/30 text-rose-600 rounded-full flex items-center justify-center mx-auto">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <div>
              <h3 className="font-black text-lg text-slate-900 dark:text-white mb-1.5">Unassign Student?</h3>
              <p className="text-sm text-slate-600 dark:text-navy-300">
                Remove <strong>{studentToUnassign.student.name} ({studentToUnassign.student.reg_no})</strong> from this mentor?
              </p>
              <p className="text-xs text-rose-500 font-medium mt-1.5">
                The student will move back to the Unassigned Queue.
              </p>
            </div>
            <div className="flex items-center justify-center space-x-3 pt-3 border-t border-slate-100 dark:border-navy-800">
              <button
                type="button"
                disabled={unassignProcessing}
                onClick={() => setStudentToUnassign(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-300 font-bold text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={unassignProcessing}
                onClick={confirmUnassignStudent}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold text-sm shadow-md cursor-pointer"
              >
                {unassignProcessing ? 'Removing...' : 'Yes, Unassign'}
              </button>
            </div>
          </div>
        </GlobalModalBackdrop>
      )}

      {/* MOBILE STICKY BAR: ASSIGN QUEUE */}
      {activeTab === 'assign' && selectedStudents.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-[60] p-3 md:hidden bg-white/95 dark:bg-navy-950/95 backdrop-blur-xl border-t border-slate-200/90 dark:border-navy-800 shadow-[0_-8px_30px_rgba(0,0,0,0.12)] pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
          <div className="max-w-lg mx-auto space-y-2">
            <CustomDropdown
              id="mobile-assign-target-staff"
              label=""
              options={staffOptions}
              value={targetStaffId ? String(targetStaffId) : ''}
              onChange={(val) => setTargetStaffId(val ? Number(val) : '')}
              icon={UserPlus}
              placeholder="Select Mentor to Assign..."
              hideTriggerBadge={false}
              compact={true}
              className="w-full"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-sky-50 dark:bg-sky-500/20 text-sky-600 dark:text-sky-400 font-mono font-black text-xs flex items-center justify-center shrink-0 border border-sky-200 dark:border-sky-400/30">
                  {selectedStudents.length}
                </span>
                <div className="min-w-0">
                  <span className="text-xs font-black text-slate-800 dark:text-white block truncate">
                    {selectedStudents.length} Selected
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedStudents([])}
                    className="text-[10px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white underline cursor-pointer"
                  >
                    Clear Selection
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={handleBulkAssign}
                disabled={!targetStaffId}
                className="px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-40 text-white text-xs font-black flex items-center gap-1.5 shadow-md cursor-pointer"
              >
                <span>Assign ({selectedStudents.length})</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MOBILE STICKY BAR: BULK UNASSIGN FROM PORTFOLIO */}
      {activeTab === 'mentors' && selectedRosterStudents.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-[60] p-3 md:hidden bg-white/95 dark:bg-navy-950/95 backdrop-blur-xl border-t border-rose-200/90 dark:border-rose-900/60 shadow-[0_-8px_30px_rgba(0,0,0,0.12)] pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
          <div className="flex items-center justify-between gap-2 max-w-lg mx-auto">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-8 h-8 rounded-xl bg-rose-50 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 font-mono font-black text-xs flex items-center justify-center shrink-0 border border-rose-200 dark:border-rose-400/30">
                {selectedRosterStudents.length}
              </span>
              <div className="min-w-0">
                <span className="text-xs font-black text-slate-800 dark:text-white block truncate">
                  {selectedRosterStudents.length} Selected to Unassign
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedRosterStudents([])}
                  className="text-[10px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white underline cursor-pointer"
                >
                  Clear Selection
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={handleBulkUnassign}
              disabled={unassignProcessing}
              className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-xs font-black flex items-center gap-1.5 shadow-md cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Unassign ({selectedRosterStudents.length})</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
