export type WhatsAppShareFormat =
  | 'summary'
  | 'percentage'
  | 'solvers'
  | 'leaderboard'
  | 'absentees';

export interface WhatsAppReportPreset {
  id: WhatsAppShareFormat;
  shortLabel: string;
  title: string;
  description: string;
  badge: string;
  samplePreview: string;
}

export interface WhatsAppUserIdentity {
  full_name?: string | null;
  name?: string | null;
  displayName?: string | null;
  username?: string | null;
  role?: string | null;
  designation?: string | null;
  department?: string | null;
  department_name?: string | null;
  department_code?: string | null;
}

export interface ResolveInChargeOptions {
  isMenteeScoped?: boolean;
  isWeeklyPerformance?: boolean;
  officialCoordinator?: string;
  staffFallback?: string;
  hodFallback?: string;
}

export function resolveWhatsAppInCharge(
  user: WhatsAppUserIdentity | null | undefined,
  options: ResolveInChargeOptions = {}
): { roleLabel: string; personName: string } {
  const rawName = String(
    user?.full_name ||
    user?.displayName ||
    user?.name ||
    user?.username ||
    ''
  ).trim();
  const rawRole = String(user?.role || '').toLowerCase().trim();

  const isPrincipal = ['principal', 'director', 'dean', 'management'].some(
    r => rawRole === r || rawRole.includes(r)
  );
  const isAdminUser = ['admin', 'superadmin', 'super_admin', 'super admin', 'administrator'].some(
    r => rawRole === r || rawRole.includes(r)
  );
  const isPlacementCoord = ['placement coordinator', 'placement_coordinator', 'placement officer', 'placement_officer', 'placement', 'plc'].some(
    r => rawRole === r || rawRole.includes(r)
  );
  const isHodRoleUser = !isPlacementCoord && ['hod', 'department hod', 'department_hod', 'head of department'].some(
    r => rawRole === r || rawRole.includes(r)
  );
  const isCoordinatorRole = !isPlacementCoord && (
    ['coordinator', 'academic coordinator', 'student coordinator', 'student_coordinator', 'stc'].some(
      r => rawRole === r || rawRole.includes(r)
    )
  );
  const isStaffOrFaculty = !isPrincipal && !isAdminUser && !isHodRoleUser && !isPlacementCoord && !isCoordinatorRole && [
    'staff', 'faculty', 'professor', 'assistant professor', 'associate professor',
    'mentor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor',
    'class mentor', 'class_mentor', 'advisor', 'class advisor', 'tutor'
  ].some(r => rawRole.includes(r));

  if (isPrincipal) {
    return {
      roleLabel: rawRole.includes('management') ? 'Management' : 'Principal / Executive',
      personName: rawName || 'Office of the Principal',
    };
  }
  if (isAdminUser) {
    return {
      roleLabel: 'Institutional Admin',
      personName: (!rawName || rawName.toLowerCase() === 'admin') ? 'Administrator' : rawName,
    };
  }
  if (isHodRoleUser) {
    return {
      roleLabel: 'HOD',
      personName: rawName || options.hodFallback || 'Head of Department',
    };
  }
  if (isPlacementCoord) {
    return {
      roleLabel: 'Placement Coordinator',
      personName: rawName || options.officialCoordinator || 'Placement Coordinator',
    };
  }
  if (isCoordinatorRole) {
    return {
      roleLabel: rawRole.includes('student') ? 'Student Coordinator' : 'Academic Coordinator',
      personName: rawName || options.officialCoordinator || 'Coordinator',
    };
  }
  if (isStaffOrFaculty) {
    const customDesig = String(user?.designation || '').trim();
    const roleLabel = options.isMenteeScoped
      ? 'Faculty Mentor'
      : (customDesig && !['staff', 'faculty'].includes(customDesig.toLowerCase()) ? customDesig : 'Staff In-Charge');
    return {
      roleLabel,
      personName: rawName || options.staffFallback || 'Faculty Mentor',
    };
  }
  if (options.isWeeklyPerformance && options.officialCoordinator) {
    return {
      roleLabel: 'Coordinator',
      personName: options.officialCoordinator,
    };
  }
  if (rawName) {
    return {
      roleLabel: String(user?.designation || '').trim() || 'In-Charge',
      personName: rawName.toLowerCase() === 'admin' ? 'Administrator' : rawName,
    };
  }
  return { roleLabel: 'Staff In-Charge', personName: options.staffFallback || 'Faculty Member' };
}

export const WHATSAPP_REPORT_PRESET_KEY = 'nec_whatsapp_report_preset';

const buildSampleHeader = (
  deptDisplay: string,
  roleLabel: string,
  personName: string
) => `*NANDHA ENGINEERING COLLEGE (AUTONOMOUS)*
*${deptDisplay}*
----------------------------------------
*WEEKLY CONTEST 530 — STUDENT PERFORMANCE REPORT (III YEAR)*
*Contest:* Weekly Contest 530
*Date:* 29.11.2026
*${roleLabel}:* ${personName}
----------------------------------------`;

const SAMPLE_HEADER = buildSampleHeader(
  'Department of Computer Science and Engineering (Cyber Security)',
  'Staff In-Charge',
  'Faculty Member'
);

const SAMPLE_COUNTS_SIMPLE = `*PARTICIPATION OVERVIEW*
- Total Enrolled Students: *63*
- Total Attended: *41*
- Absent / Not Participated: *22*

*PROBLEM SOLVE BREAKDOWN*
- 4/4 Questions Solved: *1*
- 3/4 Questions Solved: *6*
- 2/4 Questions Solved: *20*
- 1/4 Questions Solved: *14*
- 0 Questions Solved: *0*`;

const SAMPLE_COUNTS = `*PARTICIPATION OVERVIEW*
- Total Enrolled Students: *63*
- Total Attended: *41* (65.1%)
- Absent / Not Participated: *22* (34.9%)

*PROBLEM SOLVE BREAKDOWN*
- 4/4 Questions Solved: *1*
- 3/4 Questions Solved: *6*
- 2/4 Questions Solved: *20*
- 1/4 Questions Solved: *14*
- 0 Questions Solved: *0*`;

export const WHATSAPP_REPORT_PRESETS: WhatsAppReportPreset[] = [
  {
    id: 'summary',
    shortLabel: 'Simple Count',
    title: '1. Simple Count Only',
    description: 'Pure counts only — Enrolled, Attended, Absent & 4/4 to 0 solves (no %)',
    badge: 'DEFAULT',
    samplePreview: `${SAMPLE_HEADER}

${SAMPLE_COUNTS_SIMPLE}`,
  },
  {
    id: 'percentage',
    shortLabel: 'With %',
    title: '2. Analytics & Pass Rate (%)',
    description: 'Full header + dual % share, pass rate, total & avg contest solves',
    badge: 'PASS %',
    samplePreview: `${SAMPLE_HEADER}

*PARTICIPATION OVERVIEW*
- Total Enrolled Students: *63* (100.0%)
- Total Attended: *41* (65.1%)
- Absent / Not Participated: *22* (34.9%)

*PROBLEM SOLVE BREAKDOWN (%)*
- 4/4 Questions Solved: *1* (2.4% attended | 1.6% overall)
- 3/4 Questions Solved: *6* (14.6% attended | 9.5% overall)
- 2/4 Questions Solved: *20* (48.8% attended | 31.7% overall)
- 1/4 Questions Solved: *14* (34.1% attended | 22.2% overall)
- 0 Questions Solved: *0* (0.0% attended | 0.0% overall)

*PASS & PERFORMANCE ANALYTICS*
- Active Solvers (1+ Solved): *41* (100.0% of attended | 65.1% overall)
- High Performers (3+/4 Solved): *7* (17.1% of attended)
- Total Contest Solves: *76* | Avg per Participant: *1.85*`,
  },
  {
    id: 'solvers',
    shortLabel: 'With Names',
    title: '3. Detailed Data + Solver Names',
    description: 'Full header + counts + student names for 4/4, 3/4 & 2/4 tiers',
    badge: 'NAMES',
    samplePreview: `${SAMPLE_HEADER}

${SAMPLE_COUNTS}

*STUDENT SOLVERS DIRECTORY*
----------------------------------------
*4/4 SOLVERS (ALL PROBLEMS SOLVED) - 1 Student:*
1. ARJUN KUMAR S (732224CC008)

*3/4 SOLVERS - 6 Students:*
1. DIVYA SHREE R (732224CC019)
2. KAVIN RAJ P (732224CC027)`,
  },
  {
    id: 'leaderboard',
    shortLabel: 'Top Solvers',
    title: '4. Top Performers & Leaderboard',
    description: 'Full header + counts + Top 20 rank, score & LeetCode rating list',
    badge: 'TOP 20',
    samplePreview: `${SAMPLE_HEADER}

${SAMPLE_COUNTS}

*TOP PERFORMERS / LEADERBOARD*
----------------------------------------
1. ARJUN KUMAR S (732224CC008) - *4/4 Solved* | Score: 18 | Rating: 1742
2. DIVYA SHREE R (732224CC019) - *3/4 Solved* | Score: 12 | Rating: 1615
3. KAVIN RAJ P (732224CC027) - *3/4 Solved* | Score: 12 | Rating: 1580`,
  },
  {
    id: 'absentees',
    shortLabel: 'Absentees',
    title: '5. Absentees Follow-Up Roster',
    description: 'Full header + counts + non-participating student follow-up list',
    badge: 'FOLLOW-UP',
    samplePreview: `${SAMPLE_HEADER}

${SAMPLE_COUNTS}

*ABSENT / NON-PARTICIPATED STUDENTS (FOLLOW-UP)*
----------------------------------------
Total Absentees: *22 students*

1. KARTHICK M (732224CC014) - CSE(CS)
2. PRIYANKA V (732224CC031) - CSE(CS)

*Action Required:* Faculty mentors are requested to follow up with the non-participating students listed above.`,
  },
];

export function buildPresetSamplePreview(
  preset: WhatsAppReportPreset,
  user?: WhatsAppUserIdentity | null
): string {
  if (!user) return preset.samplePreview;
  const { roleLabel, personName } = resolveWhatsAppInCharge(user);
  const rawDept = String(
    user.department_name || user.department || user.department_code || ''
  ).trim();
  const deptClean = rawDept.replace(/^Department\s+of\s+/i, '').trim();
  const deptDisplay = !deptClean || deptClean.toUpperCase() === 'ALL'
    ? 'All Departments'
    : `Department of ${deptClean}`;
  const customHeader = buildSampleHeader(deptDisplay, roleLabel, personName);
  return preset.samplePreview.replace(SAMPLE_HEADER, customHeader);
}

const VALID_IDS = new Set<WhatsAppShareFormat>([
  'summary',
  'percentage',
  'solvers',
  'leaderboard',
  'absentees',
]);

export function getSavedWhatsAppShareFormat(): WhatsAppShareFormat {
  try {
    if (typeof window === 'undefined') return 'summary';
    const raw = localStorage.getItem(WHATSAPP_REPORT_PRESET_KEY) as WhatsAppShareFormat | null;
    return raw && VALID_IDS.has(raw) ? raw : 'summary';
  } catch {
    return 'summary';
  }
}

export function setSavedWhatsAppShareFormat(format: WhatsAppShareFormat): void {
  try {
    if (typeof window !== 'undefined' && VALID_IDS.has(format)) {
      localStorage.setItem(WHATSAPP_REPORT_PRESET_KEY, format);
    }
  } catch {
    // ignore storage errors
  }
}
