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

export const WHATSAPP_REPORT_PRESET_KEY = 'nec_whatsapp_report_preset';

export const WHATSAPP_REPORT_PRESETS: WhatsAppReportPreset[] = [
  {
    id: 'summary',
    shortLabel: 'Simple Count',
    title: '1. Simple Count Only',
    description: 'Clean Enrolled, Attended, Absent & 4/4 to 0 solve counts',
    badge: 'DEFAULT',
    samplePreview: `*PARTICIPATION OVERVIEW*
- Total Enrolled Students: *63*
- Total Attended: *41* (65.1%)
- Absent / Not Participated: *22* (34.9%)

*PROBLEM SOLVE BREAKDOWN*
- 4/4 Questions Solved: *1*
- 3/4 Questions Solved: *6*
- 2/4 Questions Solved: *20*
- 1/4 Questions Solved: *14*
- 0 Questions Solved: *0*`,
  },
  {
    id: 'percentage',
    shortLabel: 'With %',
    title: '2. Count + Percentage Analytics',
    description: 'Solve counts with percentage share & pass-rate analytics',
    badge: 'PASS %',
    samplePreview: `*PARTICIPATION OVERVIEW*
- Total Enrolled Students: *63*
- Total Attended: *41* (65.1%)
- Absent / Not Participated: *22* (34.9%)

*PROBLEM SOLVE BREAKDOWN (% OF ATTENDED)*
- 4/4 Questions Solved: *1* (2.4%)
- 3/4 Questions Solved: *6* (14.6%)
- 2/4 Questions Solved: *20* (48.8%)
- 1/4 Questions Solved: *14* (34.1%)
- 0 Questions Solved: *0* (0.0%)

*PASS & SOLVE RATE ANALYTICS*
- Active Solvers (1+ Solved): *41* (100.0% of attended | 65.1% overall)
- High Performers (3+/4 Solved): *7* (17.1% of attended)`,
  },
  {
    id: 'solvers',
    shortLabel: 'With Names',
    title: '3. Detailed Data + Solver Names',
    description: 'Classic counts + student solver names for 4/4, 3/4, 2/4',
    badge: 'NAMES',
    samplePreview: `*PROBLEM SOLVE BREAKDOWN*
- 4/4 Questions Solved: *1*
- 3/4 Questions Solved: *6*

*STUDENT SOLVERS DIRECTORY*
----------------------------------------
*4/4 SOLVERS (ALL PROBLEMS SOLVED) - 1 Student:*
1. ARJUN KUMAR S (732224CC008)`,
  },
  {
    id: 'leaderboard',
    shortLabel: 'Top Solvers',
    title: '4. Top Performers & Leaderboard',
    description: 'Classic counts + Top 20 rank, score & LeetCode rating list',
    badge: 'TOP 20',
    samplePreview: `*TOP PERFORMERS / LEADERBOARD*
----------------------------------------
1. ARJUN KUMAR S (732224CC008) - *4/4 Solved* | Score: 18 | Rating: 1742
2. DIVYA SHREE R (732224CC019) - *3/4 Solved* | Score: 12 | Rating: 1615`,
  },
  {
    id: 'absentees',
    shortLabel: 'Absentees',
    title: '5. Absentees Follow-Up Roster',
    description: 'Classic counts + department-grouped non-participating list',
    badge: 'FOLLOW-UP',
    samplePreview: `*ABSENT / NON-PARTICIPATED STUDENTS (FOLLOW-UP)*
----------------------------------------
Total Absentees: *22 students*

1. KARTHICK M (732224CC014) - CSE(CS)
*Action Required:* Faculty mentors are requested to follow up...`,
  },
];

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
