import React, { useState, useMemo, useRef } from 'react';
import {
  User, Shield, Building2, Key, Check, Loader2,
  X, Briefcase, ChevronRight, ChevronLeft,
  RefreshCw, Eye, EyeOff, AlertCircle, GraduationCap,
  AlertTriangle, CheckCircle2, ShieldCheck,
  Camera, Trash2, Copy, Users
} from 'lucide-react';
import api from '../../services/api';
import { CustomDropdown, DropdownOption } from '../CustomDropdown';
import { CustomMultiSelectDropdown, MultiSelectOption } from '../CustomMultiSelectDropdown';
import { GlobalModalBackdrop } from '../GlobalModalBackdrop';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { studentLiveStore, useStudentStoreVersion } from '../../stores/studentLiveStore';
import { copyToClipboard } from '../../utils/clipboard';
import { SwipeHandle } from '../SwipeHandle';

interface DepartmentItem {
  id?: number | string;
  name: string;
  code?: string;
}

interface StaffItem {
  id?: number | string;
  username?: string;
  full_name?: string;
  role?: string;
  profile_photo?: string;
}

interface Notifier {
  success: (msg: string, desc?: string, opts?: Record<string, unknown>) => void;
  error: (msg: string, desc?: string, opts?: Record<string, unknown>) => void;
}

interface CreatedStaffSummary {
  full_name: string;
  username: string;
  role: string;
  department: string;
  institutional_id?: string;
  academic_year?: string;
  email: string;
  phone_number: string;
  profile_photo?: string;
  [key: string]: unknown;
}

interface CreateStaffModalProps {
  onClose: () => void;
  onSuccess: (staff?: CreatedStaffSummary) => void;
  departments: DepartmentItem[];
  staffList: StaffItem[];
  notify: Notifier;
}

const RESERVED_HANDLES = new Set(['admin', 'administrator', 'root', 'system', 'staff', 'user', 'demo']);

const getAcademicYearMeta = (y: string) => {
  const str = y.trim();
  if (str.includes('2023') || str.includes('2027') || /\b(4|iv)\b/i.test(str)) {
    return {
      badge: '4th Year',
      label: str,
      sublabel: 'Final Year Mentorship Roster',
      badgeColor: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30',
    };
  }
  if (str.includes('2024') || str.includes('2028') || /\b(3|iii)\b/i.test(str)) {
    return {
      badge: '3rd Year',
      label: str,
      sublabel: 'Pre-Final Year Mentorship Roster',
      badgeColor: 'bg-purple-50 text-purple-700 dark:bg-purple-500/15 dark:text-purple-300 border border-purple-200 dark:border-purple-500/30',
    };
  }
  if (str.includes('2025') || str.includes('2029') || /\b(2|ii)\b/i.test(str)) {
    return {
      badge: '2nd Year',
      label: str,
      sublabel: 'Second Year Mentorship Roster',
      badgeColor: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300 border border-sky-200 dark:border-sky-500/30',
    };
  }
  if (str.includes('2026') || str.includes('2030') || /\b(1|i)\b/i.test(str)) {
    return {
      badge: '1st Year',
      label: str,
      sublabel: 'First Year Mentorship Roster',
      badgeColor: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30',
    };
  }
  return {
    badge: str.length <= 4 ? `${str} Yr` : str.split('-')[0],
    label: str,
    sublabel: `Academic Batch (${str})`,
    badgeColor: 'bg-blue-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300 border border-blue-200 dark:border-brand-500/30',
  };
};

const ROLE_OPTIONS: DropdownOption[] = [
  { value: 'Faculty Mentor', label: 'Faculty Mentor', badge: 'FAC', badgeColor: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/30', sublabel: 'Student mentoring & intervention access', icon: GraduationCap },
  { value: 'Staff Mentor', label: 'Staff Mentor', badge: 'STF', badgeColor: 'bg-blue-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300 border-blue-200 dark:border-brand-500/30', sublabel: 'Student support & academic guidance', icon: User },
  { value: 'Department HOD', label: 'Department HOD', badge: 'HOD', badgeColor: 'bg-purple-50 text-purple-700 dark:bg-purple-500/15 dark:text-purple-300 border-purple-200 dark:border-purple-500/30', sublabel: 'Department-level academic oversight', icon: Building2 },
  { value: 'Placement Coordinator', label: 'Placement Coordinator', badge: 'PLC', badgeColor: 'bg-cyan-50 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300 border-cyan-200 dark:border-cyan-500/30', sublabel: 'Institution-wide placement & recruitment access', icon: Briefcase },
  { value: 'Student Coordinator', label: 'Student Coordinator', badge: 'STC', badgeColor: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30', sublabel: 'Student cohort coordination & guidance', icon: Users },
  { value: 'Principal', label: 'Principal', badge: 'PRN', badgeColor: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300 border-blue-200 dark:border-blue-500/30', sublabel: 'Head of Institution', icon: Building2 },
  { value: 'Management', label: 'Management', badge: 'MGT', badgeColor: 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600', sublabel: 'Institution Trust & Management', icon: Briefcase },
  { value: 'Administrator', label: 'Administrator', badge: 'ADM', badgeColor: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 border-amber-200 dark:border-amber-500/30', sublabel: 'Institutional administration & management', icon: Key },
  { value: 'Super Admin', label: 'Super Admin', badge: 'S-ADM', badgeColor: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300 border-rose-200 dark:border-rose-500/30', sublabel: 'Full system control & root access', icon: Shield },
];

const STEPS = [
  { num: 1, title: 'Role & Scope' },
  { num: 2, title: 'Identity & Contact' },
  { num: 3, title: 'Security & Review' },
];

export const CreateStaffModal: React.FC<CreateStaffModalProps> = ({
  onClose, onSuccess, departments, staffList, notify
}) => {
  const storeVersion = useStudentStoreVersion();
  useEscapeKey(onClose);

  const [activeStep, setActiveStep] = useState<number>(1);
  const [createdStaffSummary, setCreatedStaffSummary] = useState<CreatedStaffSummary | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    institutional_id: '',
    username: '',
    full_name: '',
    email: '',
    phone_number: '',
    password: '',
    confirm_password: '',
    role: 'Faculty Mentor',
    department_id: departments.length > 0 ? String(departments[0].id) : '1',
    hod_department_ids: departments.length > 0 ? [String(departments[0].id)] : ['1'],
    academic_year_ids: [] as string[],
    designation: '',
    date_of_birth: '',
    require_password_change: true,
    reporting_manager: 'none',
    reporting_managers: [] as string[],
    account_status: 'Active',
    consent_checked: false,
    send_email: true,
  });

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showSummaryPassword, setShowSummaryPassword] = useState(false);
  const formContainerRef = useRef<HTMLDivElement>(null);

  const academicYearOptions = useMemo(() => {
    const allEntities = storeVersion >= 0 ? studentLiveStore.getAllEntities() : {};
    const students = Object.values(allEntities) as Array<{ academic_year?: string }>;
    const years = new Set<string>(['2023-2027', '2024-2028', '2025-2029', '2026-2030']);
    students.forEach(s => {
      if (s.academic_year && s.academic_year.trim()) {
        years.add(s.academic_year.trim());
      }
    });
    const sortedYears = Array.from(years).sort((a, b) => (a > b ? 1 : -1));
    const options: MultiSelectOption[] = [
      {
        value: 'ALL',
        label: 'All Academic Years / Batches',
        badge: 'ALL',
        badgeColor: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30',
        sublabel: 'Full Department Cohort Scope',
      },
      ...sortedYears.map(y => {
        const meta = getAcademicYearMeta(y);
        return { value: y, label: meta.label, badge: meta.badge, badgeColor: meta.badgeColor, sublabel: meta.sublabel };
      }),
    ];
    return options;
  }, [storeVersion]);

  const departmentOptions: MultiSelectOption[] = useMemo(() => {
    const opts: MultiSelectOption[] = [
      {
        value: '0',
        label: 'All Departments (Global)',
        badge: 'ALL',
        badgeColor: 'bg-blue-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300 border border-blue-200 dark:border-brand-500/30',
      },
    ];
    departments.forEach(d => {
      const labelStr = d.code && d.name.endsWith(`(${d.code})`)
        ? d.name.slice(0, -(d.code.length + 2)).trim()
        : d.name;
      opts.push({
        value: String(d.id),
        label: labelStr,
        badge: d.code || 'DEP',
        badgeColor: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700',
      });
    });
    return opts;
  }, [departments]);

  const staffOptions: DropdownOption[] = useMemo(() => {
    const isReportingRole = (role?: string) => {
      const r = (role || '').trim().toLowerCase();
      return r.includes('admin') || r === 'administrator' || r.includes('hod') || r.includes('head');
    };
    const eligibleStaff = (staffList || []).filter(s => isReportingRole(s.role));
    return [
      { value: 'none', label: 'None (Top Level)' },
      ...eligibleStaff.map(s => ({
        value: String(s.id),
        label: s.full_name || s.username,
        sublabel: s.role,
      })),
    ];
  }, [staffList]);

  const existingUsernameSet = useMemo(() => {
    const set = new Set((staffList || []).map(s => (s.username || '').toLowerCase().trim()));
    RESERVED_HANDLES.forEach(h => set.add(h));
    return set;
  }, [staffList]);

  const selectedRoleOption = useMemo(
    () => ROLE_OPTIONS.find(r => r.value === formData.role) || ROLE_OPTIONS[0],
    [formData.role]
  );

  const selectedRoleIcon = selectedRoleOption.icon || User;

  const clearError = (key: string) => {
    if (formErrors[key]) {
      setFormErrors(prev => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleProfilePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      notify.error('Profile photo must be less than 5 MB', '', { category: 'ADMIN' });
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => setProfilePhotoPreview(reader.result as string);
    reader.readAsDataURL(file);
  };

  const generateUniqueUsername = (overrideName?: string) => {
    const nameToUse = overrideName !== undefined ? overrideName : formData.full_name;
    let clean = (nameToUse || '')
      .trim()
      .toLowerCase()
      .replace(/^(dr|prof|mr|mrs|ms|er)\.?\s+/i, '')
      .replace(/[^a-z0-9\s.]/g, '')
      .trim();
    if (!clean) clean = 'staff';

    const parts = clean.split(/[\s.]+/).filter(Boolean);
    const firstName = parts[0] || 'staff';
    const lastName = parts.length > 1 ? parts[parts.length - 1] : '';

    const deptObj = departments.find(d => String(d.id) === String(formData.department_id));
    const deptCode = (deptObj?.code || deptObj?.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    const roleTag = formData.role === 'Student Coordinator'
      ? 'stc'
      : ['Faculty Mentor', 'Staff Mentor'].includes(formData.role)
        ? 'fac'
        : formData.role === 'Department HOD'
          ? 'hod'
          : formData.role === 'Placement Coordinator'
            ? 'plc'
            : 'adm';

    const rawCandidates: string[] = [];
    if (firstName && lastName) rawCandidates.push(`${firstName}.${lastName}`);
    if (firstName && deptCode) rawCandidates.push(`${firstName}.${deptCode}`);
    if (firstName && roleTag) rawCandidates.push(`${firstName}.${roleTag}`);
    if (firstName && lastName && deptCode) rawCandidates.push(`${firstName}.${lastName}.${deptCode}`);
    if (firstName) rawCandidates.push(`${firstName}.nec`, `${firstName}.staff`);

    for (let i = 1; i <= 30; i++) {
      const num = i.toString().padStart(2, '0');
      rawCandidates.push(`${firstName}${num}`);
      if (lastName) rawCandidates.push(`${firstName}.${lastName}${num}`);
    }

    const validCandidates: string[] = [];
    const seen = new Set<string>();
    for (const c of rawCandidates) {
      const lower = c.toLowerCase().trim();
      if (!seen.has(lower) && !existingUsernameSet.has(lower)) {
        seen.add(lower);
        validCandidates.push(c);
      }
    }

    if (validCandidates.length === 0) {
      let suffix = 1;
      while (existingUsernameSet.has(`${firstName}${suffix.toString().padStart(2, '0')}`) || existingUsernameSet.has(`${firstName}${suffix}`)) {
        suffix++;
      }
      validCandidates.push(`${firstName}${suffix.toString().padStart(2, '0')}`);
    }

    const currentVal = (formData.username || '').trim().toLowerCase();
    const currentIndex = validCandidates.findIndex(c => c.toLowerCase() === currentVal);
    const nextIndex = currentIndex !== -1 ? (currentIndex + 1) % validCandidates.length : 0;
    const chosen = validCandidates[nextIndex];

    setFormData(prev => ({ ...prev, username: chosen }));
    clearError('username');
    return chosen;
  };

  const generateStaffId = () => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const p1 = Array.from({ length: 3 }, () => chars.charAt(Math.floor(Math.random() * chars.length))).join('');
    const p2 = Array.from({ length: 4 }, () => chars.charAt(Math.floor(Math.random() * chars.length))).join('');
    const prefixMap: Record<string, string> = {
      'Department HOD': 'HOD',
      'Placement Coordinator': 'PLC',
      'Student Coordinator': 'STC',
      'Administrator': 'ADMIN',
      'Super Admin': 'SUPERADMIN',
      'Principal': 'PRIN',
      'Management': 'MGMT',
      'Faculty Mentor': 'FACULTY',
      'Staff Mentor': 'STAFF',
    };
    const rolePrefix = prefixMap[formData.role] || 'STAFF';
    setFormData(prev => ({ ...prev, institutional_id: `NEC-${rolePrefix}-${p1}-${p2}` }));
    clearError('institutional_id');
  };

  const handleDOBChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value.replace(/\D/g, '');
    if (val.length > 8) val = val.substring(0, 8);
    let formatted = val;
    if (val.length > 2) formatted = val.substring(0, 2) + '/' + val.substring(2);
    if (val.length > 4) formatted = val.substring(0, 2) + '/' + val.substring(2, 4) + '/' + val.substring(4);
    setFormData(prev => ({ ...prev, date_of_birth: formatted }));
    clearError('date_of_birth');
  };

  const isValidDate = (dateStr: string) => {
    if (dateStr.length !== 10) return false;
    const [dd, mm, yyyy] = dateStr.split('/');
    const d = parseInt(dd, 10);
    const m = parseInt(mm, 10);
    const y = parseInt(yyyy, 10);
    if (m < 1 || m > 12) return false;
    const daysInMonth = new Date(y, m, 0).getDate();
    return d > 0 && d <= daysInMonth && y > 1900 && y < 2100;
  };

  const pwReqs = {
    length: formData.password.length >= 8,
    upper: /[A-Z]/.test(formData.password),
    lower: /[a-z]/.test(formData.password),
    number: /[0-9]/.test(formData.password),
    special: /[^A-Za-z0-9]/.test(formData.password),
  };
  const allReqsMet = Boolean(formData.password) && Object.values(pwReqs).every(Boolean);
  const strengthScore = Object.values(pwReqs).filter(Boolean).length;
  const strengthStr = strengthScore <= 2 ? 'Weak' : strengthScore <= 4 ? 'Fair' : 'Strong';
  const passwordsMatch = Boolean(formData.password) && formData.password === formData.confirm_password;
  const isGlobalRole = ['Principal', 'Management', 'Administrator', 'Super Admin'].includes(formData.role);

  const handleRoleChange = (newRole: string) => {
    setFormData(prev => {
      const updated = { ...prev, role: newRole };
      if (['Placement Coordinator', 'Student Coordinator', 'Principal', 'Management', 'Administrator', 'Super Admin'].includes(newRole)) {
        updated.hod_department_ids = ['0', ...departments.map(d => String(d.id))];
        updated.department_id = '0';
        updated.academic_year_ids = ['ALL'];
      } else if (newRole === 'Department HOD') {
        if (updated.academic_year_ids.length === 0) updated.academic_year_ids = ['ALL'];
        if (updated.hod_department_ids.length === 0 && departments.length > 0) {
          updated.hod_department_ids = [String(departments[0].id)];
          updated.department_id = String(departments[0].id);
        }
      }
      return updated;
    });
    clearError('role');
    clearError('department');
    clearError('academic_year');
  };

  const collectStepErrors = (step: number): Record<string, string> => {
    const errors: Record<string, string> = {};
    if (step === 1) {
      if (formData.hod_department_ids.length === 0 && !formData.department_id) {
        errors.department = 'Please select at least one department.';
      }
      if (['Faculty Mentor', 'Staff Mentor'].includes(formData.role) && formData.academic_year_ids.length === 0) {
        errors.academic_year = 'Please select at least one academic year or All Years.';
      }
    } else if (step === 2) {
      if (!formData.full_name.trim()) errors.full_name = 'Full name is required.';
      if (!formData.username.trim()) {
        errors.username = 'Username is required.';
      } else {
        const uLower = formData.username.trim().toLowerCase();
        if ((staffList || []).some(s => (s.username || '').toLowerCase().trim() === uLower)) {
          errors.username = `Username '@${formData.username.trim()}' is already taken.`;
        }
      }
      if (!formData.institutional_id.trim()) errors.institutional_id = 'Institutional Staff ID is required.';
      if (!formData.date_of_birth.trim()) errors.date_of_birth = 'Date of birth is required.';
      else if (!isValidDate(formData.date_of_birth)) errors.date_of_birth = 'Use valid DD/MM/YYYY format.';
      if (!formData.email.trim() || !formData.email.includes('@') || !formData.email.includes('.')) {
        errors.email = 'Valid email address is required.';
      }
      if (!formData.phone_number.trim()) errors.phone_number = 'Phone number is required.';
    } else if (step === 3) {
      if (!formData.password) errors.password = 'Initial password is required.';
      else if (!allReqsMet) errors.password = 'Password must meet all requirements below.';
      if (formData.password && !passwordsMatch) errors.confirm_password = 'Passwords do not match.';
      if (!formData.consent_checked) errors.consent = 'Please confirm the institutional authorization checkbox.';
    }
    return errors;
  };

  const handleNextStep = () => {
    const errors = collectStepErrors(activeStep);
    setFormErrors(errors);
    if (Object.keys(errors).length === 0 && activeStep < 3) {
      setActiveStep(prev => prev + 1);
      formContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleStepClick = (targetStep: number) => {
    if (targetStep <= activeStep) {
      setFormErrors({});
      setActiveStep(targetStep);
      return;
    }
    const errors = collectStepErrors(activeStep);
    setFormErrors(errors);
    if (Object.keys(errors).length === 0) {
      setActiveStep(targetStep);
      formContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const allErrors = {
      ...collectStepErrors(1),
      ...collectStepErrors(2),
      ...collectStepErrors(3),
    };

    if (Object.keys(allErrors).length > 0) {
      setFormErrors(allErrors);
      if (allErrors.department || allErrors.academic_year) setActiveStep(1);
      else if (allErrors.full_name || allErrors.username || allErrors.institutional_id || allErrors.date_of_birth || allErrors.email || allErrors.phone_number) setActiveStep(2);
      else setActiveStep(3);
      formContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setIsSubmitting(true);
    setFormErrors({});

    try {
      const isAllDepts = formData.hod_department_ids.includes('0') || formData.department_id === '0';
      let deptIdsToSend: number[] | undefined;
      if (isAllDepts) {
        deptIdsToSend = departments.map(d => Number(d.id)).filter(id => id > 0);
      } else if (formData.hod_department_ids.length > 0) {
        deptIdsToSend = formData.hod_department_ids.filter(id => id !== '0').map(id => parseInt(id, 10));
      }

      const primaryDeptId = (deptIdsToSend && deptIdsToSend.length > 0)
        ? deptIdsToSend[0]
        : (formData.department_id && formData.department_id !== '0'
          ? parseInt(formData.department_id, 10)
          : (isGlobalRole ? null : (departments[0]?.id || 1)));

      let academicYearToSend: string | undefined;
      if (formData.academic_year_ids.includes('ALL') || (isGlobalRole && formData.academic_year_ids.length === 0)) {
        academicYearToSend = 'All Years';
      } else if (formData.academic_year_ids.length > 0) {
        academicYearToSend = formData.academic_year_ids.join(', ');
      }

      let formattedDOB: string | undefined;
      if (formData.date_of_birth.length === 10) {
        const [dd, mm, yyyy] = formData.date_of_birth.split('/');
        formattedDOB = `${yyyy}-${mm}-${dd}`;
      }

      const validManagers = (formData.reporting_managers || [])
        .filter(id => id && id !== 'none')
        .map(id => parseInt(id, 10));
      const fallbackManager = (!formData.reporting_manager || formData.reporting_manager === 'none')
        ? undefined
        : parseInt(formData.reporting_manager, 10);

      const payload = {
        institutional_id: formData.institutional_id.trim() || undefined,
        username: formData.username.trim(),
        full_name: formData.full_name.trim(),
        email: formData.email.trim().toLowerCase(),
        phone_number: formData.phone_number.trim(),
        password: formData.password.trim() || undefined,
        role: formData.role,
        department_id: primaryDeptId,
        hod_department_ids: deptIdsToSend,
        academic_year: academicYearToSend,
        designation: formData.designation.trim() || undefined,
        date_of_birth: formattedDOB,
        is_active: formData.account_status === 'Active',
        require_password_change: true,
        reporting_manager_id: validManagers.length > 0 ? validManagers[0] : fallbackManager,
        reporting_manager_ids: validManagers.length > 0 ? validManagers : (fallbackManager ? [fallbackManager] : undefined),
        send_email: formData.send_email,
        profile_photo: profilePhotoPreview || undefined,
      };

      const res = await api.post('/admin/staff', payload);
      const serverStaff = res.data?.staff || {};
      const deptCode = (departments.find(d => String(d.id) === String(payload.department_id))?.code) || 'INSTITUTIONAL';
      const createdStaff: CreatedStaffSummary = {
        ...payload,
        ...serverStaff,
        institutional_id: serverStaff.institutional_id || payload.institutional_id || '',
        profile_photo: serverStaff.profile_photo || payload.profile_photo || profilePhotoPreview || '',
        full_name: serverStaff.full_name || payload.full_name || payload.username,
        department: serverStaff.department || deptCode,
        departments: serverStaff.departments || [deptCode],
        assigned_count: 0,
      };

      setCreatedStaffSummary(createdStaff);
      notify.success(`Staff account '${formData.username}' created successfully!`, '', { category: 'ADMIN' });
      onSuccess(createdStaff);
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { detail?: string } } };
      const safeErrMsg = apiErr?.response?.data?.detail || 'Unable to create staff account. Please try again.';
      setSubmitError(safeErrMsg);
      notify.error(safeErrMsg, '', { category: 'ADMIN' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const takenStaffMatch = useMemo(() => {
    const uLower = formData.username.trim().toLowerCase();
    if (!uLower) return null;
    return (staffList || []).find(s => (s.username || '').toLowerCase().trim() === uLower) || null;
  }, [formData.username, staffList]);

  const inputCls = (hasError?: boolean) =>
    `w-full h-11 px-3.5 rounded-xl border text-sm font-medium bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition-colors ${
      hasError
        ? 'border-rose-500 dark:border-rose-500'
        : 'border-slate-300 dark:border-slate-700 focus:border-brand-600 dark:focus:border-brand-400'
    }`;

  const deptSummaryLabel = useMemo(() => {
    if (formData.hod_department_ids.includes('0')) return 'All Departments';
    const names = formData.hod_department_ids
      .map(id => departments.find(d => String(d.id) === id))
      .filter(Boolean)
      .map(d => d.code || d.name);
    return names.length > 0 ? names.join(', ') : 'Not selected';
  }, [formData.hod_department_ids, departments]);

  return (
    <GlobalModalBackdrop
      isOpen={true}
      onClose={onClose}
      zIndex={100000}
      className="flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/65 dark:bg-black/80 overflow-hidden"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Create Staff Account"
        data-modal-active="true"
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#111827] rounded-t-3xl sm:rounded-2xl w-full max-w-3xl shadow-2xl flex flex-col h-[93dvh] sm:h-auto sm:max-h-[90vh] overflow-hidden border-t sm:border border-slate-200 dark:border-slate-800 select-text"
      >
        <SwipeHandle
          onClose={onClose}
          className="sm:hidden pt-2.5 pb-1 bg-white dark:bg-[#111827] shrink-0"
          pillClassName="bg-slate-300 dark:bg-slate-700"
        />

        {/* Clean Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-white dark:bg-[#111827]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-brand-50 dark:bg-brand-500/15 text-brand-600 dark:text-brand-400 border border-brand-200/80 dark:border-brand-500/25 flex items-center justify-center shrink-0">
              <User className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight truncate">
                Create Staff Account
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Add a faculty mentor, HOD, or administrator to Nandha Engineering College
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer shrink-0 border border-slate-200 dark:border-slate-700"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Success View */}
        {createdStaffSummary ? (
          <div className="flex-1 p-6 sm:p-10 overflow-y-auto flex flex-col items-center justify-center text-center space-y-5 bg-slate-50/50 dark:bg-[#0B1120]">
            {createdStaffSummary.profile_photo ? (
              <div className="relative">
                <img
                  src={createdStaffSummary.profile_photo}
                  alt={createdStaffSummary.full_name || createdStaffSummary.username}
                  className="w-20 h-20 rounded-full object-cover border-4 border-emerald-500 shadow-md"
                />
                <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-emerald-500 text-white flex items-center justify-center border-2 border-white dark:border-[#0B1120]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                </span>
              </div>
            ) : (
              <div className="w-16 h-16 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-200 dark:border-emerald-500/30">
                <CheckCircle2 className="w-8 h-8" />
              </div>
            )}

            <div className="max-w-md space-y-1.5">
              <h3 className="text-xl font-bold text-slate-900 dark:text-white">Account Created</h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                The staff account has been provisioned and added to the institutional directory.
              </p>
            </div>

            <div className="w-full max-w-md bg-white dark:bg-[#111827] rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800 text-left space-y-3 shadow-xs">
              {[
                ...(createdStaffSummary.institutional_id
                  ? [{ key: 'institutional_id', label: 'Staff ID', value: String(createdStaffSummary.institutional_id), mono: true }]
                  : []),
                { key: 'name', label: 'Full Name', value: createdStaffSummary.full_name || createdStaffSummary.username, mono: false },
                { key: 'username', label: 'Username', value: createdStaffSummary.username, mono: true },
                { key: 'email', label: 'Email', value: createdStaffSummary.email, mono: false },
              ].map(row => (
                <div key={row.key} className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-100 dark:border-slate-800 text-xs">
                  <span className="text-slate-500 dark:text-slate-400 font-medium">{row.label}</span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`font-semibold truncate ${row.mono ? 'font-mono text-brand-600 dark:text-brand-400' : 'text-slate-900 dark:text-white'}`}>
                      {row.value}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyToClipboard(row.value);
                        if (ok) {
                          setCopiedField(row.key);
                          notify?.success('Copied to clipboard', `${row.label} copied`);
                          setTimeout(() => setCopiedField(null), 2000);
                        }
                      }}
                      className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-brand-600 cursor-pointer shrink-0"
                      title={`Copy ${row.label.toLowerCase()}`}
                    >
                      {copiedField === row.key ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              ))}
              {formData.password && (
                <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-100 dark:border-slate-800 text-xs">
                  <span className="text-slate-500 dark:text-slate-400 font-medium">Initial Password</span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono font-semibold truncate text-slate-900 dark:text-white">
                      {showSummaryPassword ? formData.password : '••••••••••••'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSummaryPassword(prev => !prev)}
                      className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer shrink-0"
                      title={showSummaryPassword ? 'Hide password' : 'Show password'}
                    >
                      {showSummaryPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyToClipboard(formData.password);
                        if (ok) {
                          setCopiedField('password');
                          notify?.success('Copied to clipboard', 'Initial password copied');
                          setTimeout(() => setCopiedField(null), 2000);
                        }
                      }}
                      className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-brand-600 cursor-pointer shrink-0"
                      title="Copy initial password"
                    >
                      {copiedField === 'password' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              )}
              <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-100 dark:border-slate-800 text-xs">
                <span className="text-slate-500 dark:text-slate-400 font-medium">Role</span>
                <span className="px-2 py-0.5 rounded-md font-semibold text-xs bg-blue-50 dark:bg-blue-950/50 text-brand-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60">
                  {createdStaffSummary.role}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-slate-500 dark:text-slate-400 font-medium">Academic Scope</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {String(createdStaffSummary.academic_year || 'All Years')}
                </span>
              </div>
            </div>

            {formData.send_email && (
              <div className="inline-flex items-center gap-2 text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 px-3.5 py-2 rounded-xl border border-emerald-200 dark:border-emerald-500/25 text-xs font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Welcome email with Staff ID &amp; password queued to {createdStaffSummary.email}</span>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-7 py-2.5 rounded-xl font-semibold text-sm text-white bg-brand-600 hover:bg-brand-700 transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            {/* Clean 3-Step Bar */}
            <div className="px-4 sm:px-6 py-2.5 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="grid grid-cols-3 gap-2">
                {STEPS.map((s) => {
                  const isCurrent = activeStep === s.num;
                  const isCompleted = activeStep > s.num;
                  return (
                    <button
                      key={s.num}
                      type="button"
                      onClick={() => handleStepClick(s.num)}
                      className={`flex items-center justify-center sm:justify-start gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer border ${
                        isCurrent
                          ? 'bg-white dark:bg-[#111827] text-brand-700 dark:text-brand-300 border-brand-300 dark:border-brand-700 shadow-2xs'
                          : isCompleted
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                            : 'bg-transparent text-slate-500 dark:text-slate-400 border-transparent hover:bg-white/70 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                          isCurrent
                            ? 'bg-brand-600 text-white'
                            : isCompleted
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {isCompleted ? <Check className="w-3 h-3 stroke-[3]" /> : s.num}
                      </span>
                      <span className="truncate hidden sm:inline">{s.title}</span>
                      <span className="truncate sm:hidden text-[11px]">{s.title.split(' ')[0]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Scrollable Form Body */}
            <div ref={formContainerRef} className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-5 bg-white dark:bg-[#111827]">
              {Object.keys(formErrors).length > 0 && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 flex items-start gap-2.5 text-rose-800 dark:text-rose-200 text-xs">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-semibold">Please check the highlighted fields:</div>
                    <ul className="list-disc list-inside space-y-0.5 text-rose-700 dark:text-rose-300">
                      {Object.values(formErrors).map((msg, idx) => (
                        <li key={idx}>{msg}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {submitError && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 flex items-start gap-2.5 text-rose-800 dark:text-rose-200 text-xs">
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">Could not create account</div>
                    <p className="mt-0.5 text-rose-700 dark:text-rose-300">{submitError}</p>
                  </div>
                </div>
              )}

              <form id="create-staff-form" onSubmit={handleCreate} className="space-y-5" autoComplete="off">
                {/* STEP 1: ROLE & SCOPE */}
                {activeStep === 1 && (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                        Institutional Role <span className="text-rose-500">*</span>
                      </label>
                      <CustomDropdown
                        options={ROLE_OPTIONS}
                        label=""
                        value={formData.role}
                        onChange={handleRoleChange}
                        placeholder="Select role..."
                        icon={selectedRoleIcon}
                        triggerClassName="w-full h-11 min-h-[44px] py-2 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-brand-500 text-sm font-medium text-slate-900 dark:text-white"
                      />
                      {selectedRoleOption.sublabel && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                          {selectedRoleOption.sublabel}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            Department Scope <span className="text-rose-500">*</span>
                          </label>
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {formData.hod_department_ids.includes('0') ? 'All Depts' : `${formData.hod_department_ids.filter(id => id !== '0').length} selected`}
                          </span>
                        </div>
                        <CustomMultiSelectDropdown
                          label=""
                          options={departmentOptions}
                          selectedValues={formData.hod_department_ids}
                          onChange={(newIds) => {
                            const cleanIds = newIds.filter(id => id !== '0');
                            setFormData(prev => ({
                              ...prev,
                              hod_department_ids: newIds,
                              department_id: cleanIds.length > 0 ? cleanIds[0] : (newIds.includes('0') ? '0' : ''),
                            }));
                            clearError('department');
                          }}
                          icon={Building2}
                          placeholder="Select departments..."
                          colorTheme="indigo"
                          triggerClassName="flex items-center justify-between w-full h-11 min-h-[44px] py-2 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-brand-500 text-slate-900 dark:text-white text-sm font-medium cursor-pointer"
                        />
                        {formErrors.department && <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{formErrors.department}</p>}
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            Academic Year <span className="text-rose-500">*</span>
                          </label>
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {formData.academic_year_ids.includes('ALL') ? 'All Years' : `${formData.academic_year_ids.filter(id => id !== 'ALL').length} selected`}
                          </span>
                        </div>
                        <CustomMultiSelectDropdown
                          label=""
                          options={academicYearOptions}
                          selectedValues={formData.academic_year_ids}
                          onChange={(newIds) => {
                            setFormData(prev => ({ ...prev, academic_year_ids: newIds }));
                            clearError('academic_year');
                          }}
                          icon={GraduationCap}
                          placeholder="Select academic year..."
                          colorTheme="emerald"
                          triggerClassName="flex items-center justify-between w-full h-11 min-h-[44px] py-2 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-brand-500 text-slate-900 dark:text-white text-sm font-medium cursor-pointer"
                        />
                        {formErrors.academic_year && <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{formErrors.academic_year}</p>}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                          Designation <span className="text-slate-400 font-normal">(Optional)</span>
                        </label>
                        <input
                          type="text"
                          value={formData.designation}
                          onChange={e => setFormData(prev => ({ ...prev, designation: e.target.value }))}
                          placeholder="e.g. Assistant Professor"
                          className={inputCls(false)}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                          Reporting Manager / HOD <span className="text-slate-400 font-normal">(Optional)</span>
                        </label>
                        <CustomDropdown
                          options={staffOptions}
                          label=""
                          isMulti={true}
                          values={formData.reporting_managers}
                          onMultiChange={(vals) => {
                            setFormData(prev => ({
                              ...prev,
                              reporting_managers: vals,
                              reporting_manager: vals.length > 0 ? vals[0] : 'none',
                            }));
                          }}
                          placeholder="Select HOD / Admin..."
                          icon={User}
                          triggerClassName="w-full h-11 min-h-[44px] py-2 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-brand-500 text-sm font-medium text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 2: IDENTITY & CONTACT */}
                {activeStep === 2 && (
                  <div className="space-y-4">
                    {/* Compact Optional Profile Photo Strip */}
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-12 h-12 rounded-full overflow-hidden border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center justify-center shrink-0">
                          {profilePhotoPreview ? (
                            <img src={profilePhotoPreview} alt="Staff avatar preview" className="w-full h-full object-cover" />
                          ) : (
                            <User className="w-5 h-5 text-slate-400" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                            Profile Photo <span className="text-slate-400 font-normal">(Optional)</span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            JPG, PNG or WEBP up to 5 MB
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <label className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 transition-colors">
                          <Camera className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                          <span>{profilePhotoPreview ? 'Change' : 'Upload'}</span>
                          <input
                            type="file"
                            className="hidden"
                            accept="image/png, image/jpeg, image/webp"
                            onChange={handleProfilePhotoChange}
                          />
                        </label>
                        {profilePhotoPreview && (
                          <button
                            type="button"
                            onClick={() => setProfilePhotoPreview(null)}
                            className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-transparent hover:border-rose-200 cursor-pointer"
                            title="Remove photo"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                          Full Legal Name <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={formData.full_name}
                          onChange={e => {
                            const val = e.target.value;
                            setFormData(prev => {
                              const next = { ...prev, full_name: val };
                              if (!prev.username.trim()) {
                                const clean = val.trim().toLowerCase().replace(/^(dr|prof|mr|mrs|ms|er)\.?\s+/i, '').replace(/[^a-z0-9\s.]/g, '').trim();
                                if (clean) {
                                  const firstName = clean.split(/[\s.]+/).filter(Boolean)[0] || 'staff';
                                  let candidate = firstName;
                                  if (existingUsernameSet.has(candidate)) {
                                    let idx = 1;
                                    while (existingUsernameSet.has(`${firstName}${idx.toString().padStart(2, '0')}`)) idx++;
                                    candidate = `${firstName}${idx.toString().padStart(2, '0')}`;
                                  }
                                  next.username = candidate;
                                }
                              }
                              return next;
                            });
                            clearError('full_name');
                          }}
                          placeholder="e.g. Dr. A. Ramanathan"
                          className={inputCls(Boolean(formErrors.full_name))}
                        />
                        {formErrors.full_name && <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{formErrors.full_name}</p>}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                          Username <span className="text-rose-500">*</span>
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={formData.username}
                            onChange={e => {
                              setFormData(prev => ({ ...prev, username: e.target.value }));
                              clearError('username');
                            }}
                            placeholder="e.g. ramanathan.cs"
                            className={`${inputCls(Boolean(formErrors.username || takenStaffMatch))} flex-1 min-w-0 font-mono`}
                          />
                          <button
                            type="button"
                            onClick={() => generateUniqueUsername()}
                            className="h-11 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                            title="Suggest unique username"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                            <span>Suggest</span>
                          </button>
                        </div>
                        {takenStaffMatch ? (
                          <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">
                            Already assigned to {takenStaffMatch.full_name || takenStaffMatch.username}. Click Suggest for an available handle.
                          </p>
                        ) : formErrors.username ? (
                          <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{formErrors.username}</p>
                        ) : null}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                          Institutional Staff ID <span className="text-rose-500">*</span>
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={formData.institutional_id}
                            onChange={e => {
                              setFormData(prev => ({ ...prev, institutional_id: e.target.value }));
                              clearError('institutional_id');
                            }}
                            placeholder="e.g. NEC-FAC-098"
                            className={`${inputCls(Boolean(formErrors.institutional_id))} flex-1 min-w-0 font-mono`}
                          />
                          <button
                            type="button"
                            onClick={generateStaffId}
                            className="h-11 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                            title="Generate Staff ID"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                            <span>Generate</span>
                          </button>
                        </div>
                        {formErrors.institutional_id && <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{formErrors.institutional_id}</p>}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                          Date of Birth <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          name="staff_dob_ignore_autofill"
                          id="staff_dob_ignore_autofill"
                          autoComplete="off"
                          value={formData.date_of_birth}
                          onChange={handleDOBChange}
                          placeholder="DD/MM/YYYY"
                          className={inputCls(Boolean(formErrors.date_of_birth))}
                        />
                        {formErrors.date_of_birth && <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{formErrors.date_of_birth}</p>}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                          Email Address <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="email"
                          value={formData.email}
                          onChange={e => {
                            setFormData(prev => ({ ...prev, email: e.target.value }));
                            clearError('email');
                          }}
                          placeholder="faculty@nandhaengg.org"
                          className={inputCls(Boolean(formErrors.email))}
                        />
                        {formErrors.email && <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{formErrors.email}</p>}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                          Phone Number <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="tel"
                          value={formData.phone_number}
                          onChange={e => {
                            setFormData(prev => ({ ...prev, phone_number: e.target.value }));
                            clearError('phone_number');
                          }}
                          placeholder="+91 98765 43210"
                          className={inputCls(Boolean(formErrors.phone_number))}
                        />
                        {formErrors.phone_number && <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{formErrors.phone_number}</p>}
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 3: SECURITY & REVIEW */}
                {activeStep === 3 && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                          Initial Password <span className="text-rose-500">*</span>
                        </label>
                        <div className="relative">
                          <input
                            type={showPassword ? 'text' : 'password'}
                            value={formData.password}
                            onChange={e => {
                              setFormData(prev => ({ ...prev, password: e.target.value }));
                              clearError('password');
                            }}
                            placeholder="Minimum 8 characters"
                            className={`${inputCls(Boolean(formErrors.password))} pr-11 [&::-ms-reveal]:hidden [&::-ms-clear]:hidden`}
                          />
                          <div className="absolute inset-y-0 right-1.5 flex items-center">
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => setShowPassword(prev => !prev)}
                              className="no-tap-scale w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 cursor-pointer"
                              aria-label={showPassword ? 'Hide password' : 'Show password'}
                            >
                              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                        {formErrors.password && <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{formErrors.password}</p>}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                          Confirm Password <span className="text-rose-500">*</span>
                        </label>
                        <div className="relative">
                          <input
                            type={showConfirmPassword ? 'text' : 'password'}
                            value={formData.confirm_password}
                            onChange={e => {
                              setFormData(prev => ({ ...prev, confirm_password: e.target.value }));
                              clearError('confirm_password');
                            }}
                            placeholder="Re-enter password"
                            className={`${inputCls(Boolean(formErrors.confirm_password || (formData.confirm_password && !passwordsMatch)))} pr-11 [&::-ms-reveal]:hidden [&::-ms-clear]:hidden`}
                          />
                          <div className="absolute inset-y-0 right-1.5 flex items-center">
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => setShowConfirmPassword(prev => !prev)}
                              className="no-tap-scale w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 cursor-pointer"
                              aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                            >
                              {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                        {formErrors.confirm_password ? (
                          <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">{formErrors.confirm_password}</p>
                        ) : formData.confirm_password ? (
                          <p className={`text-xs mt-1 font-medium ${passwordsMatch ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {passwordsMatch ? 'Passwords match' : 'Passwords do not match'}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    {/* Compact Password Strength Bar & Checklist */}
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Password Requirements</span>
                        <span className={`font-semibold ${
                          !formData.password
                            ? 'text-slate-400'
                            : strengthStr === 'Strong'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : strengthStr === 'Fair'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-rose-600 dark:text-rose-400'
                        }`}>
                          {formData.password ? strengthStr : 'Enter password'}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ${
                            !formData.password
                              ? 'w-0'
                              : strengthScore <= 2
                                ? 'bg-rose-500 w-1/3'
                                : strengthScore <= 4
                                  ? 'bg-amber-500 w-2/3'
                                  : 'bg-emerald-500 w-full'
                          }`}
                        />
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                        {[
                          { ok: pwReqs.length, label: '8+ chars' },
                          { ok: pwReqs.upper, label: 'Uppercase' },
                          { ok: pwReqs.lower, label: 'Lowercase' },
                          { ok: pwReqs.number, label: 'Number' },
                          { ok: pwReqs.special, label: 'Symbol (@#$%)' },
                        ].map(item => (
                          <span key={item.label} className={`inline-flex items-center gap-1 font-medium ${item.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>
                            {item.ok ? <Check className="w-3.5 h-3.5 stroke-[2.5]" /> : <span className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600" />}
                            {item.label}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Concise Account Summary */}
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">Account Summary</span>
                        <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/50 text-brand-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60 font-semibold">
                          {formData.role}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <div className="truncate"><span className="text-slate-400">Name:</span> {formData.full_name || '—'}</div>
                        <div className="truncate font-mono"><span className="font-sans text-slate-400">Login:</span> @{formData.username || '—'}</div>
                        <div className="truncate"><span className="text-slate-400">Dept:</span> {deptSummaryLabel}</div>
                        <div className="truncate"><span className="text-slate-400">Access:</span> {isGlobalRole ? 'Institutional Admin + Reports' : 'Profiles, Progress & Reports'}</div>
                      </div>
                    </div>

                    {/* Delivery & Compliance Checkboxes */}
                    <div className="space-y-2.5">
                      <label className="flex items-center gap-3 p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
                        <input
                          type="checkbox"
                          checked={formData.send_email}
                          onChange={e => setFormData(prev => ({ ...prev, send_email: e.target.checked }))}
                          className="w-4 h-4 accent-brand-600 rounded cursor-pointer shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">Send welcome email with Staff ID &amp; login password</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Emails the Staff ID, username, initial password, and setup link to {formData.email || 'official email'}.</div>
                        </div>
                      </label>

                      <label className={`flex items-start gap-3 p-3.5 rounded-xl border transition-colors cursor-pointer ${
                        formErrors.consent
                          ? 'bg-rose-50/60 dark:bg-rose-950/20 border-rose-400 dark:border-rose-700'
                          : formData.consent_checked
                            ? 'bg-blue-50/40 dark:bg-brand-950/20 border-brand-300 dark:border-brand-700'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                      }`}>
                        <input
                          type="checkbox"
                          checked={formData.consent_checked}
                          onChange={e => {
                            setFormData(prev => ({ ...prev, consent_checked: e.target.checked }));
                            clearError('consent');
                          }}
                          className="w-4 h-4 accent-brand-600 rounded cursor-pointer shrink-0 mt-0.5"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            Institutional authorization confirmation <span className="text-rose-500">*</span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed mt-0.5">
                            I confirm this staff member is authorized to access student academic records at Nandha Engineering College.
                          </p>
                        </div>
                      </label>
                    </div>
                  </div>
                )}
              </form>
            </div>

            {/* Clean Footer */}
            <div className="px-4 sm:px-6 py-3.5 bg-slate-50 dark:bg-slate-900/70 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom,0.875rem))] sm:pb-3.5">
              <div className="hidden sm:flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Step {activeStep} of 3</span>
              </div>

              <div className="flex items-center gap-2.5 w-full sm:w-auto justify-between sm:justify-end">
                {activeStep === 1 ? (
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={isSubmitting}
                    className="flex-1 sm:flex-none px-4 h-10 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setFormErrors({});
                      setActiveStep(prev => Math.max(1, prev - 1));
                    }}
                    disabled={isSubmitting}
                    className="flex-1 sm:flex-none px-4 h-10 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Back</span>
                  </button>
                )}

                {activeStep < 3 ? (
                  <button
                    type="button"
                    onClick={handleNextStep}
                    className="flex-1 sm:flex-none px-5 h-10 rounded-xl text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 transition-colors inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <span>Continue</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    form="create-staff-form"
                    type="submit"
                    disabled={isSubmitting}
                    className="flex-1 sm:flex-none px-5 h-10 rounded-xl text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Creating...</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-4 h-4" />
                        <span>Create Account</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </GlobalModalBackdrop>
  );
};
