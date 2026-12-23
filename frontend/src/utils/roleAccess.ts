import type { AuthUser } from '../services/auth/authTypes';

export const CORE_ALWAYS_ALLOWED_PAGES = new Set(['dashboard', 'account-settings']);

const ROLE_ALIAS_MAP: Record<string, string> = {
  placement_coordinator: 'placement_coordinator',
  'placement coordinator': 'placement_coordinator',
  'placement officer': 'placement_coordinator',
  placement_officer: 'placement_coordinator',
  placement: 'placement_coordinator',
  plc: 'placement_coordinator',
  student_coordinator: 'student_coordinator',
  'student coordinator': 'student_coordinator',
  coordinator: 'student_coordinator',
  'academic coordinator': 'student_coordinator',
  stc: 'student_coordinator',
  hod: 'hod',
  'department hod': 'hod',
  department_hod: 'hod',
  'head of department': 'hod',
  head_of_department: 'hod',
  faculty: 'faculty',
  'faculty mentor': 'faculty',
  faculty_mentor: 'faculty',
  professor: 'faculty',
  'assistant professor': 'faculty',
  'associate professor': 'faculty',
  instructor: 'faculty',
  mentor: 'faculty',
  staff: 'staff',
  'staff mentor': 'staff',
  staff_mentor: 'staff',
  'class mentor': 'staff',
  class_mentor: 'staff',
  advisor: 'staff',
  'class advisor': 'staff',
  principal: 'principal',
  management: 'management',
  director: 'management',
  executive: 'management',
  trust: 'management',
  trustee: 'management',
  dean: 'management',
  student: 'student',
  administrator: 'administrator',
  admin: 'administrator',
  super_admin: 'super_admin',
  'super admin': 'super_admin',
  superadmin: 'super_admin',
};

export function normalizeRoleKey(rawRole?: string | null): string {
  const clean = String(rawRole || '').trim().toLowerCase();
  if (clean in ROLE_ALIAS_MAP) return ROLE_ALIAS_MAP[clean];
  if (clean.includes('super')) return 'super_admin';
  if (clean.includes('admin')) return 'administrator';
  if (clean.includes('placement') || clean === 'plc') return 'placement_coordinator';
  if (clean.includes('student') && (clean.includes('coord') || clean === 'stc')) return 'student_coordinator';
  if (clean.includes('hod') || clean.includes('head of department')) return 'hod';
  if (clean.includes('principal')) return 'principal';
  if (clean.includes('management') || clean.includes('director') || clean.includes('dean') || clean.includes('trust')) {
    return 'management';
  }
  if (clean.includes('faculty') || clean.includes('professor') || clean.includes('instructor')) return 'faculty';
  if (clean.includes('staff') || clean.includes('mentor') || clean.includes('advisor')) return 'staff';
  if (clean.includes('student')) return 'student';
  return 'faculty';
}

export function normalizePageId(tab: string): string {
  const t = String(tab || '').trim().toLowerCase();
  if (!t || t === 'landing') return 'landing';
  if (t === 'data-quality') return 'quality';
  if (t === 'account' || t === 'profile-settings') return 'account-settings';
  if (t === 'department') return 'departments';
  if (t === 'hod' || t === 'command-center') return 'hod-command-center';
  if (t === 'faculty') return 'faculty-action-center';
  if (t === 'hr' || t === 'hr-finder' || t === 'candidate-finder' || t === 'candidate-requirements' || t === 'placement-finder') {
    return 'hr-candidate-finder';
  }
  if (t === 'issues' || t === 'student-data-issues' || t === 'not-started-issues') return 'data-issues';
  if (t === 'audit-log') return 'audit';
  if (t === 'ai-control-center') return 'ai-control';
  if (t === 'code-plagiarism' || t === 'plagiarism' || t === 'code-audit' || t === 'contest-code-audit') return 'code-similarity';
  if (t === 'contest' || t === 'contests' || t === 'post930' || t === 'post-930') return 'weekly-contest';
  if (t === 'roster' || t === 'leaderboard') return 'students';
  if (t === 'export') return 'reports';
  return t;
}

export function isPageAllowedForUser(
  user: AuthUser | null | undefined,
  tab: string,
  fallbackCheck?: (normalizedTab: string) => boolean
): boolean {
  const normalized = normalizePageId(tab);

  // Public / core utility pages that never get locked out for authenticated users
  if (normalized === 'landing' || normalized === 'profile' || normalized === 'for-colleges') {
    return true;
  }

  if (user && Array.isArray(user.allowed_pages) && user.allowed_pages.length > 0) {
    if (CORE_ALWAYS_ALLOWED_PAGES.has(normalized)) return true;
    return user.allowed_pages.includes(normalized) || user.allowed_pages.includes(tab);
  }

  if (fallbackCheck) {
    return fallbackCheck(normalized);
  }
  return true;
}

export interface ExtraNavPageMeta {
  id: string;
  label: string;
  section: 'PORTALS' | 'ACADEMIC' | 'OPERATIONS';
  badge?: string;
  badgeColor?: 'amber' | 'emerald' | 'indigo' | 'purple' | 'rose';
}

export const EXTRA_NAV_PAGES: ExtraNavPageMeta[] = [
  { id: 'hod-command-center', label: 'Department Leadership', section: 'PORTALS', badge: 'HOD', badgeColor: 'purple' },
  { id: 'staff-dashboard', label: 'My Mentee Cohort', section: 'PORTALS', badge: 'COHORT', badgeColor: 'emerald' },
  { id: 'faculty-action-center', label: 'Faculty Portal', section: 'PORTALS', badge: 'STAFF', badgeColor: 'indigo' },
  { id: 'hr-candidate-finder', label: 'Placement Portal', section: 'PORTALS', badge: 'HIRE', badgeColor: 'purple' },
  { id: 'growth', label: 'Growth Intelligence', section: 'PORTALS' },
  { id: 'messages', label: 'Messages', section: 'PORTALS', badge: 'NEW', badgeColor: 'indigo' },
  { id: 'departments', label: 'Departments & Sections', section: 'ACADEMIC' },
  { id: 'weekly-contest', label: 'Weekly Contest Tracker', section: 'ACADEMIC', badge: 'LIVE', badgeColor: 'emerald' },
  { id: 'integrity-monitor', label: 'Contest Integrity', section: 'ACADEMIC' },
  { id: 'code-similarity', label: 'Code Similarity Audit', section: 'ACADEMIC', badge: 'NEW', badgeColor: 'indigo' },
  { id: 'students', label: 'Student Leaderboard', section: 'ACADEMIC' },
  { id: 'compare', label: 'Student Comparison', section: 'ACADEMIC' },
  { id: 'quality', label: 'Data Quality Board', section: 'ACADEMIC' },
  { id: 'data-issues', label: 'Student Data Issues', section: 'ACADEMIC', badge: 'RECOVERY', badgeColor: 'rose' },
  { id: 'reports', label: 'Reports & Export', section: 'OPERATIONS', badge: 'EXPORT', badgeColor: 'emerald' },
  { id: 'public', label: 'Public Shareable View', section: 'OPERATIONS' },
  { id: 'system-health', label: 'Institutional Operations', section: 'OPERATIONS', badge: 'PROD', badgeColor: 'emerald' },
  { id: 'audit', label: 'Audit Log', section: 'OPERATIONS', badge: 'AUDIT', badgeColor: 'rose' },
  { id: 'ai-control', label: 'AI Control Center', section: 'OPERATIONS' },
  { id: 'settings', label: 'Admin Settings', section: 'OPERATIONS', badge: 'CONFIG', badgeColor: 'purple' },
  { id: 'dev-studio', label: 'Developer Studio', section: 'OPERATIONS', badge: 'LIVE', badgeColor: 'emerald' },
];
