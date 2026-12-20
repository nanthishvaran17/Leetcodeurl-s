export type AuthState =
  | 'INITIALIZING'
  | 'AUTH_INITIALIZING'
  | 'AUTH_REDIRECT_PROCESSING'
  | 'UNAUTHENTICATED'
  | 'AUTH_UNAUTHENTICATED'
  | 'AUTHENTICATING'
  | 'AUTHENTICATED_PENDING_BACKEND'
  | 'AUTHORIZED'
  | 'AUTH_ERROR'
  | 'SESSION_EXPIRED'
  | 'UNAUTHORIZED'
  | 'NETWORK_ERROR';

export interface AuthUser {
  uid: string;
  name: string;
  email: string;
  photoURL?: string;
  profile_photo?: string | null;
  role: 'student' | 'staff' | 'admin' | 'Super Admin' | 'hod' | 'faculty' | string;
  registerNo?: string | null;
  department?: string | null;
  department_id?: number | null;
  department_code?: string | null;
  department_name?: string | null;
  section_id?: number | null;
  year?: string | null;
  section?: string | null;
  leetcodeUsername?: string | null;
  isProfileLinked: boolean;
  id?: number;
  username?: string;
  full_name?: string | null;
  displayName?: string | null;
  institutional_id?: string | null;
  designation?: string | null;
  staff_verification_status?: string;
  phone_number?: string | null;
  date_of_birth?: string | null;
  is_2fa_enabled?: boolean;
  college?: string | null;
  allow_management_audit_access?: boolean;
  allow_management_admin_settings?: boolean;
  role_key?: string;
  allowed_pages?: string[];
  /** HOD multi-department scope: list of department IDs this HOD is authorized to access.
   *  Empty array means global access (for Admin/Principal/Management roles). */
  authorized_department_ids?: number[];
  /** Corresponding department codes for the above IDs (e.g. ["CSE", "IT"]) */
  authorized_department_codes?: string[];
  profile_metadata?: Record<string, any> | null;
}

// Role type-guard helpers
export function isHodRole(user: AuthUser | null): boolean {
  if (!user) return false;
  const r = (user.role || '').trim().toLowerCase();
  return r === 'hod' || r === 'department hod' || r === 'department_hod' || r === 'head of department' || r === 'placement coordinator' || r === 'placement_coordinator' || r === 'placement officer' || r === 'placement_officer' || r === 'placement';
}

export function isPlacementCoordinator(user: AuthUser | null): boolean {
  if (!user) return false;
  const r = (user.role || '').trim().toLowerCase();
  return ['placement coordinator', 'placement_coordinator', 'placement officer', 'placement_officer', 'placement'].includes(r);
}

export function isStudentCoordinator(user: AuthUser | null): boolean {
  if (!user) return false;
  const r = (user.role || '').trim().toLowerCase();
  return ['student coordinator', 'student_coordinator'].includes(r);
}

export function isStaffRole(user: AuthUser | null): boolean {
  if (!user) return false;
  const r = (user.role || '').trim().toLowerCase();
  return [
    'staff', 'faculty', 'professor', 'assistant professor', 'associate professor',
    'mentor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor',
    'class mentor', 'class_mentor', 'advisor', 'class advisor',
    'student coordinator', 'student_coordinator', 'stc',
    'placement coordinator', 'placement_coordinator', 'plc', 'placement officer', 'placement_officer',
    'coordinator', 'academic coordinator'
  ].includes(r) || r.includes('staff') || r.includes('faculty') || r.includes('mentor');
}

export function isGlobalAccessRole(user: AuthUser | null): boolean {
  if (!user) return false;
  // If the user has a department assigned or authorized codes, they are strictly DEPARTMENT-SCOPED, NOT global!
  const hasDeptScope = Boolean(
    user.department_id ||
    user.department ||
    user.department_code ||
    (Array.isArray(user.authorized_department_codes) && user.authorized_department_codes.length > 0) ||
    (Array.isArray(user.authorized_department_ids) && user.authorized_department_ids.length > 0)
  );
  if (hasDeptScope) return false;

  const r = (user.role || '').trim().toLowerCase();
  return [
    'admin', 'administrator', 'super admin', 'super_admin', 'principal', 'management', 'director', 'executive'
  ].includes(r);
}

/**
 * College filter access check:
 * Returns true ONLY for Admin and Management roles.
 * Staff, HOD, Faculty, Principal, and Students CANNOT view or switch colleges.
 * Their scope is strictly locked to their own college (NEC or NCT).
 */
export function isCollegeFilterAllowed(user: AuthUser | null): boolean {
  if (!user) return false;
  const r = (user.role || '').trim().toLowerCase();
  return [
    'admin',
    'administrator',
    'super admin',
    'super_admin',
    'management',
    'director',
    'executive',
    'trust',
    'trustee',
  ].includes(r);
}

export function getUserCollege(user: AuthUser | null): 'NEC' | 'NCT' {
  if (!user) return 'NEC';
  const c = ((user as any).college || '').trim().toUpperCase();
  if (c === 'NCT') return 'NCT';
  if (c === 'NEC') return 'NEC';
  const instId = (user.institutional_id || '').trim().toUpperCase();
  if (instId.startsWith('NCT')) return 'NCT';
  const email = (user.email || '').trim().toLowerCase();
  if (email.includes('@nct') || email.includes('.nct.')) return 'NCT';
  return 'NEC';
}

export interface AuthContextType {
  user: AuthUser | null;
  token: string | null;
  authState: AuthState;
  authError: string | null;
  authNotice: string | null;
  login: (token: string, user: any) => void;
  signInWithGoogle: () => Promise<void>;
  sendOtp: (email: string) => Promise<any>;
  verifyOtp: (email: string, otp: string) => Promise<any>;
  logout: () => Promise<void>;
  clearAuthError: () => void;
  isAuthenticated: boolean;
  /** true when current user is HOD role */
  isHodScoped: boolean;
  /** true when current user has global (all-department) access */
  isGlobalAccess: boolean;
  /** HOD's authorized department IDs, or [] for global-access roles */
  authorizedDepartmentIds: number[];
  /** HOD's authorized department codes, or [] for global-access roles */
  authorizedDepartmentCodes: string[];
}
