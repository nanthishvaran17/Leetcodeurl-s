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
  defaultTemplate: string;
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
  profile_metadata?: Record<string, any> | null;
}

export interface ResolveInChargeOptions {
  isMenteeScoped?: boolean;
  isWeeklyPerformance?: boolean;
  officialCoordinator?: string;
  staffFallback?: string;
  hodFallback?: string;
}

export const TEMPLATE_VARIABLES: { token: string; label: string }[] = [
  { token: '{college}', label: 'College' },
  { token: '{department}', label: 'Department' },
  { token: '{report_title}', label: 'Report Title' },
  { token: '{contest}', label: 'Contest' },
  { token: '{date}', label: 'Date' },
  { token: '{in_charge_role}', label: 'Role' },
  { token: '{in_charge_name}', label: 'Your Name' },
  { token: '{total}', label: 'Enrolled' },
  { token: '{attended}', label: 'Attended' },
  { token: '{attended_pct}', label: 'Attended %' },
  { token: '{absent}', label: 'Absent' },
  { token: '{absent_pct}', label: 'Absent %' },
  { token: '{q4}', label: '4/4 Solved' },
  { token: '{q3}', label: '3/4 Solved' },
  { token: '{q2}', label: '2/4 Solved' },
  { token: '{q1}', label: '1/4 Solved' },
  { token: '{q0}', label: '0 Solved' },
  { token: '{active_solvers}', label: '1+ Solvers' },
  { token: '{high_performers}', label: '3+/4 Solvers' },
  { token: '{total_solves}', label: 'Total Solves' },
  { token: '{avg_solves}', label: 'Avg Solves' },
  { token: '{solvers_list}', label: 'Solvers List' },
  { token: '{leaderboard_list}', label: 'Leaderboard' },
  { token: '{absentees_list}', label: 'Absentees List' },
  { token: '{portal_url}', label: 'Portal URL' },
];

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
export const WHATSAPP_CUSTOM_TEMPLATES_KEY = 'nec_whatsapp_custom_templates_v1';

const TEMPLATE_HEADER = `*{college}*
*{department}*
----------------------------------------
*{report_title}*
*Contest:* {contest}
*Date:* {date}
*{in_charge_role}:* {in_charge_name}
----------------------------------------`;

const TEMPLATE_COUNTS_SIMPLE = `*PARTICIPATION OVERVIEW*
- Total Enrolled Students: *{total}*
- Total Attended: *{attended}*
- Absent / Not Participated: *{absent}*

*PROBLEM SOLVE BREAKDOWN*
- 4/4 Questions Solved: *{q4}*
- 3/4 Questions Solved: *{q3}*
- 2/4 Questions Solved: *{q2}*
- 1/4 Questions Solved: *{q1}*
- 0 Questions Solved: *{q0}*`;

const TEMPLATE_COUNTS_WITH_PCT = `*PARTICIPATION OVERVIEW*
- Total Enrolled Students: *{total}*
- Total Attended: *{attended}* ({attended_pct})
- Absent / Not Participated: *{absent}* ({absent_pct})

*PROBLEM SOLVE BREAKDOWN*
- 4/4 Questions Solved: *{q4}*
- 3/4 Questions Solved: *{q3}*
- 2/4 Questions Solved: *{q2}*
- 1/4 Questions Solved: *{q1}*
- 0 Questions Solved: *{q0}*`;

const TEMPLATE_PERCENTAGE_BODY = `*PARTICIPATION OVERVIEW*
- Total Enrolled Students: *{total}* (100.0%)
- Total Attended: *{attended}* ({attended_pct})
- Absent / Not Participated: *{absent}* ({absent_pct})

*PROBLEM SOLVE BREAKDOWN (%)*
- 4/4 Questions Solved: *{q4}* ({q4_pct} attended | {q4_overall_pct} overall)
- 3/4 Questions Solved: *{q3}* ({q3_pct} attended | {q3_overall_pct} overall)
- 2/4 Questions Solved: *{q2}* ({q2_pct} attended | {q2_overall_pct} overall)
- 1/4 Questions Solved: *{q1}* ({q1_pct} attended | {q1_overall_pct} overall)
- 0 Questions Solved: *{q0}* ({q0_pct} attended | {q0_overall_pct} overall)

*PASS & PERFORMANCE ANALYTICS*
- Active Solvers (1+ Solved): *{active_solvers}* ({active_solvers_pct} of attended | {active_solvers_overall_pct} overall)
- High Performers (3+/4 Solved): *{high_performers}* ({high_performers_pct} of attended)
- Total Contest Solves: *{total_solves}* | Avg per Participant: *{avg_solves}*`;

export function renderWhatsAppTemplate(
  template: string,
  variables: Record<string, string | number | undefined | null>
): string {
  let out = template;
  Object.entries(variables).forEach(([key, val]) => {
    const safeVal = val !== undefined && val !== null ? String(val) : '';
    out = out.split(`{${key}}`).join(safeVal);
  });
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

const DEFAULT_SAMPLE_VARS: Record<string, string> = {
  college: 'NANDHA ENGINEERING COLLEGE (AUTONOMOUS)',
  department: 'Department of Computer Science and Engineering (Cyber Security)',
  report_title: 'WEEKLY CONTEST — STUDENT PERFORMANCE REPORT (SAMPLE PREVIEW)',
  contest: 'Weekly Contest (Sample)',
  date: 'DD.MM.YYYY',
  in_charge_role: 'Staff In-Charge',
  in_charge_name: 'Faculty Member',
  total: '60',
  attended: '45',
  attended_pct: '75.0%',
  absent: '15',
  absent_pct: '25.0%',
  q4: '2',
  q3: '8',
  q2: '20',
  q1: '15',
  q0: '0',
  q4_pct: '4.4%',
  q3_pct: '17.8%',
  q2_pct: '44.4%',
  q1_pct: '33.3%',
  q0_pct: '0.0%',
  q4_overall_pct: '3.3%',
  q3_overall_pct: '13.3%',
  q2_overall_pct: '33.3%',
  q1_overall_pct: '25.0%',
  q0_overall_pct: '0.0%',
  active_solvers: '45',
  active_solvers_pct: '100.0%',
  active_solvers_overall_pct: '75.0%',
  high_performers: '10',
  high_performers_pct: '22.2%',
  total_solves: '87',
  avg_solves: '1.93',
  benchmark_section: '',
  portal_url: 'https://nandha-leetcode.duckdns.org/',
  solvers_list: `*STUDENT SOLVERS DIRECTORY*
----------------------------------------
*4/4 SOLVERS (ALL PROBLEMS SOLVED):*
1. <Student Name 1> (<Reg No>)
2. <Student Name 2> (<Reg No>)

*3/4 SOLVERS:*
1. <Student Name 3> (<Reg No>)`,
  leaderboard_list: `*TOP PERFORMERS / LEADERBOARD*
----------------------------------------
1. <Student Name 1> (<Reg No>) - *4/4 Solved* | Score: 18 | Rating: 1700+
2. <Student Name 2> (<Reg No>) - *4/4 Solved* | Score: 18 | Rating: 1650+`,
  absentees_list: `*ABSENT / NON-PARTICIPATED STUDENTS (FOLLOW-UP)*
----------------------------------------
Total Absentees: *<Absent Count> students*

1. <Absentee Name 1> (<Reg No>) - <Dept>

*Action Required:* Faculty mentors are requested to follow up with the non-participating students listed above.`,
};

const TEMPLATE_PORTAL_FOOTER = `----------------------------------------
*Portal:* {portal_url}`;

const SUMMARY_TPL = `${TEMPLATE_HEADER}\n\n${TEMPLATE_COUNTS_SIMPLE}\n\n${TEMPLATE_PORTAL_FOOTER}`;
const PERCENTAGE_TPL = `${TEMPLATE_HEADER}\n\n${TEMPLATE_PERCENTAGE_BODY}\n\n${TEMPLATE_PORTAL_FOOTER}`;
const SOLVERS_TPL = `${TEMPLATE_HEADER}\n\n${TEMPLATE_COUNTS_WITH_PCT}\n\n{solvers_list}\n\n${TEMPLATE_PORTAL_FOOTER}`;
const LEADERBOARD_TPL = `${TEMPLATE_HEADER}\n\n${TEMPLATE_COUNTS_WITH_PCT}\n\n{leaderboard_list}\n\n${TEMPLATE_PORTAL_FOOTER}`;
const ABSENTEES_TPL = `${TEMPLATE_HEADER}\n\n${TEMPLATE_COUNTS_WITH_PCT}\n\n{absentees_list}\n\n${TEMPLATE_PORTAL_FOOTER}`;

export const WHATSAPP_REPORT_PRESETS: WhatsAppReportPreset[] = [
  {
    id: 'summary',
    shortLabel: 'Simple Count',
    title: '1. Simple Count Only',
    description: 'Pure counts only — Enrolled, Attended, Absent & 4/4 to 0 solves (no %)',
    badge: 'DEFAULT',
    defaultTemplate: SUMMARY_TPL,
    samplePreview: renderWhatsAppTemplate(SUMMARY_TPL, DEFAULT_SAMPLE_VARS),
  },
  {
    id: 'percentage',
    shortLabel: 'With %',
    title: '2. Analytics & Pass Rate (%)',
    description: 'Full header + dual % share, pass rate, total & avg contest solves',
    badge: 'PASS %',
    defaultTemplate: PERCENTAGE_TPL,
    samplePreview: renderWhatsAppTemplate(PERCENTAGE_TPL, DEFAULT_SAMPLE_VARS),
  },
  {
    id: 'solvers',
    shortLabel: 'With Names',
    title: '3. Detailed Data + Solver Names',
    description: 'Full header + counts + student names for 4/4, 3/4 & 2/4 tiers',
    badge: 'NAMES',
    defaultTemplate: SOLVERS_TPL,
    samplePreview: renderWhatsAppTemplate(SOLVERS_TPL, DEFAULT_SAMPLE_VARS),
  },
  {
    id: 'leaderboard',
    shortLabel: 'Top Solvers',
    title: '4. Top Performers & Leaderboard',
    description: 'Full header + counts + Top 20 rank, score & LeetCode rating list',
    badge: 'TOP 20',
    defaultTemplate: LEADERBOARD_TPL,
    samplePreview: renderWhatsAppTemplate(LEADERBOARD_TPL, DEFAULT_SAMPLE_VARS),
  },
  {
    id: 'absentees',
    shortLabel: 'Absentees',
    title: '5. Absentees Follow-Up Roster',
    description: 'Full header + counts + non-participating student follow-up list',
    badge: 'FOLLOW-UP',
    defaultTemplate: ABSENTEES_TPL,
    samplePreview: renderWhatsAppTemplate(ABSENTEES_TPL, DEFAULT_SAMPLE_VARS),
  },
];

export type CustomTemplatesMap = Partial<Record<WhatsAppShareFormat, string>>;

const VALID_IDS = new Set<WhatsAppShareFormat>([
  'summary',
  'percentage',
  'solvers',
  'leaderboard',
  'absentees',
]);

export function getSavedWhatsAppShareFormat(profileMeta?: Record<string, any> | null): WhatsAppShareFormat {
  try {
    if (typeof window !== 'undefined') {
      const raw = localStorage.getItem(WHATSAPP_REPORT_PRESET_KEY) as WhatsAppShareFormat | null;
      if (raw && VALID_IDS.has(raw)) return raw;
    }
    const metaVal = profileMeta?.whatsapp_report_preset as WhatsAppShareFormat | undefined;
    if (metaVal && VALID_IDS.has(metaVal)) return metaVal;
    return 'summary';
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

export function getSavedCustomTemplates(profileMeta?: Record<string, any> | null): CustomTemplatesMap {
  const result: CustomTemplatesMap = {};
  try {
    if (profileMeta?.whatsapp_custom_templates && typeof profileMeta.whatsapp_custom_templates === 'object') {
      Object.entries(profileMeta.whatsapp_custom_templates).forEach(([k, v]) => {
        if (VALID_IDS.has(k as WhatsAppShareFormat) && typeof v === 'string' && v.trim()) {
          result[k as WhatsAppShareFormat] = v;
        }
      });
    }
    if (typeof window !== 'undefined') {
      const raw = localStorage.getItem(WHATSAPP_CUSTOM_TEMPLATES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          Object.entries(parsed).forEach(([k, v]) => {
            if (VALID_IDS.has(k as WhatsAppShareFormat) && typeof v === 'string' && v.trim()) {
              result[k as WhatsAppShareFormat] = v;
            }
          });
        }
      }
    }
  } catch {
    // ignore parse/storage errors
  }
  return result;
}

export function getCustomTemplateForFormat(
  format: WhatsAppShareFormat,
  profileMeta?: Record<string, any> | null
): string | null {
  const all = getSavedCustomTemplates(profileMeta);
  const val = all[format];
  return val && val.trim().length > 0 ? val : null;
}

export function saveCustomTemplateForFormat(
  format: WhatsAppShareFormat,
  templateText: string
): CustomTemplatesMap {
  const current = getSavedCustomTemplates();
  const next: CustomTemplatesMap = { ...current };
  if (templateText.trim()) {
    next[format] = templateText;
  } else {
    delete next[format];
  }
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(WHATSAPP_CUSTOM_TEMPLATES_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

export function resetCustomTemplateForFormat(format: WhatsAppShareFormat): CustomTemplatesMap {
  const current = getSavedCustomTemplates();
  const next: CustomTemplatesMap = { ...current };
  delete next[format];
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(WHATSAPP_CUSTOM_TEMPLATES_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

export function buildPresetSamplePreview(
  preset: WhatsAppReportPreset,
  user?: WhatsAppUserIdentity | null,
  overrideTemplate?: string | null
): string {
  const vars: Record<string, string> = { ...DEFAULT_SAMPLE_VARS };
  if (user) {
    const { roleLabel, personName } = resolveWhatsAppInCharge(user);
    vars.in_charge_role = roleLabel;
    vars.in_charge_name = personName;
    const rawDept = String(
      user.department_name || user.department || user.department_code || ''
    ).trim();
    const deptClean = rawDept.replace(/^Department\s+of\s+/i, '').trim();
    if (deptClean) {
      vars.department = deptClean.toUpperCase() === 'ALL'
        ? 'All Departments'
        : `Department of ${deptClean}`;
    }
  }
  const tplToRender = (overrideTemplate && overrideTemplate.trim()) ? overrideTemplate : preset.defaultTemplate;
  return renderWhatsAppTemplate(tplToRender, vars);
}
