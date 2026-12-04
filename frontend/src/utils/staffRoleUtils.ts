/**
 * Staff Role Utilities for LeetCode Web
 * Determines mentee eligibility and leadership scope across the institution.
 */

/**
 * Determines whether a staff member's role qualifies for having assigned student mentees.
 * 
 * Rules:
 * - Executive / Leadership roles (Principal, Department HOD, Admin, Super Admin, Management, Director)
 *   do NOT mentor student cohorts. Assigned Mentees does not apply to them.
 * - Faculty, Faculty Mentors, Staff Mentors, Proctors, and Placement Coordinators ARE eligible for assigned mentees.
 */
export function isRoleEligibleForMentees(role?: string, mentoringRole?: string): boolean {
  const r = (role || '').trim().toLowerCase();
  const mr = (mentoringRole || '').trim().toLowerCase();

  if (!r && !mr) return false;

  // Non-mentoring administrative & leadership roles
  const nonMentoringKeywords = [
    'principal',
    'hod',
    'department hod',
    'admin',
    'administrator',
    'super admin',
    'super_admin',
    'management',
    'director',
    'trustee',
    'dean'
  ];

  if (nonMentoringKeywords.some(keyword => r === keyword || r.includes(keyword) || mr === keyword || mr.includes(keyword))) {
    return false;
  }

  const mentoringKeywords = [
    'faculty',
    'mentor',
    'proctor',
    'placement',
    'coordinator',
    'plc',
    'staff'
  ];

  if (mentoringKeywords.some(keyword => r.includes(keyword) || mr.includes(keyword))) {
    return true;
  }

  return false;
}

export function formatStaffName(rawName?: string, rawUsername?: string): string {
  const name = (rawName || rawUsername || '').trim();
  if (!name) return 'Staff Member';
  // Insert space after dot if followed directly by an alphabet without space, e.g. "Dr.C.Siva" -> "Dr. C. Siva"
  return name.replace(/\.([A-Za-z])/g, '. $1').replace(/\s+/g, ' ').trim();
}

export function getStaffInitials(name: string): string {
  if (!name) return 'S';
  const clean = name.replace(/^(Mr|Mrs|Ms|Dr|Prof)\.?\s*/i, '').trim();
  const parts = clean.split(/[ ._\-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  if (parts.length === 1 && parts[0].length >= 2) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  const allParts = name.split(/[ ._\-]+/).filter(Boolean);
  if (allParts.length >= 2) {
    return (allParts[0][0] + allParts[1][0]).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || 'S';
}
