/**
 * commandCenterService.ts
 * 
 * TypeScript API client for the Command Center Operations & Scoped Analytics.
 * All endpoints backed by real-time SQLite database data.
 */

import api from './api';

// Types 

export interface DeptHealth {
  health_score: number;
  participation_score: number;
  consistency_score: number;
  growth_score: number;
  contest_performance_score: number;
  difficulty_progress_score: number;
  total_students: number;
  active_this_week: number;
  inactive_count: number;
  at_risk_count: number;
  improving_count: number;
  avg_rating: number;
  avg_solved: number;
}

export interface ExecutiveBrief {
  improved: string;
  attention: string;
  skill: string;
  action: string;
}

export interface NeedsAttentionMetrics {
  inactive_count: number;
  declining_count: number;
  contest_verification_count: number;
  improving_count: number;
}

export interface DeptBenchmark {
  department_id: number;
  department_name: string;
  department_code: string;
  student_count: number;
  active_count: number;
  inactive_count?: number;
  improving_count?: number;
  avg_rating: number;
  avg_solved: number;
  participation_rate_pct: number;
  health_score: number;
  growth_rate_pct: string;
  rank?: number;
  active_score?: number;
  coding_engagement?: string;
  completion_rate?: number;
  at_risk_students?: number;
  faculty_mentors?: number;
  performance_trend?: string;
  health_status?: string;
}

export interface DepartmentStaffStudent {
  id: number;
  reg_no: string;
  name: string;
  year_level: string;
  leetcode_username?: string | null;
  total_solved: number;
  easy_solved?: number;
  medium_solved?: number;
  hard_solved?: number;
  contest_rating?: number;
  contest_attended?: boolean;
  contest_solved?: number | null;
  risk_level?: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL' | string | null;
  last_updated?: string | null;
}

export interface DepartmentStaffItem {
  id: number;
  name: string;
  username: string;
  email: string;
  role?: string;
  assigned_count: number;
  active_students: number;
  inactive_students?: number;
  completed_students: number;
  completion_rate: number;
  target_10_rate?: number;
  total_solved: number;
  avg_solved: number;
  sunday_contest_attended?: number;
  sunday_contest_turnout_pct?: number;
  sunday_contest_session_name?: string | null;
  at_risk_count?: number;
  students?: DepartmentStaffStudent[];
}

export interface DepartmentIntelligenceDetails {
  department?: {
    id: number;
    name: string;
    code: string;
    total_students: number;
    active_count?: number;
    avg_solved?: number;
    completion_rate?: number;
    health_status?: string;
    rank?: number | null;
    total_departments?: number;
    total_staff: number;
    sunday_contest_session_name?: string | null;
  };
  hod?: {
    id: number | null;
    name: string;
    username: string;
    email: string;
    role: string;
  } | null;
  staff_list?: DepartmentStaffItem[];
  top_performers: {
    rank: number;
    student_id: number;
    name: string;
    register_number: string;
    total_solved: number;
    last_active: string | null;
  }[];
  at_risk_students: {
    student_id: number;
    name: string;
    register_number: string;
    risk_level: string;
    risk_score: number;
    explanation: string;
    total_solved: number;
    last_active: string | null;
  }[];
}

export interface YearBenchmark {
  year: string;
  year_level: string;
  student_count: number;
  active_count: number;
  inactive_count?: number;
  avg_rating: number;
  avg_solved: number;
  participation_pct: number;
  health_score: number;
}

export interface StaffRecord {
  id: number;
  username: string;
  email: string;
  full_name?: string;
  profile_photo?: string;
  department_id?: number;
  department_code?: string;
  assigned_count: number;
  active_count?: number;
  max_allowed?: number;
  workload_status?: string;
  role?: string;
  is_active?: boolean;
  joined_date?: string;
  last_active?: string;
  coding_activity?: number;
  sunday_contest_attended?: number;
  sunday_contest_turnout_pct?: number;
  sunday_contest_session_name?: string;
  sunday_contest_session_date?: string;
  institutional_id?: string;
}

export interface FacultyWorkloadItem {
  faculty_id: number;
  faculty_name: string;
  email: string;
  department_id?: number;
  department_code?: string;
  assigned_students: number;
  active_students: number;
  max_capacity: number;
  workload_status: string;
  students?: Array<{
    id: number;
    reg_no: string;
    name: string;
    year_level: string;
    total_solved: number;
    is_active: boolean;
  }>;
}

export interface HODDashboardHeader {
  hod_name: string;
  department_name: string;
  department_code: string;
  academic_year: string;
  health_status: string;
  last_sync: string;
}

export interface HODKPISummary {
  total_staff: number;
  total_students: number;
  total_allocated: number;
  completed: number;
  pending: number;
  unassigned: number;
  overall_progress: number;
  progress_status: 'GREEN' | 'AMBER' | 'RED' | 'GOOD' | 'WATCH' | 'ACTION';
  has_data: boolean;
}

export interface HODActionItem {
  id: string;
  severity: 'URGENT' | 'ATTENTION';
  type: string;
  title: string;
  reason: string;
  count: number;
  action_label: string;
  target_tab: string;
}

export interface HeatmapSectionItem {
  section: string;
  student_count: number;
  progress_pct: number | null;
  status: 'GREEN' | 'AMBER' | 'RED' | 'NO_DATA';
}

export interface HeatmapYearRow {
  year: string;
  year_level: string;
  sections: HeatmapSectionItem[];
}

export interface InstitutionalSkillGap {
  id: string;
  name: string;
  topic_slug?: string;
  solve: string;
  solvePct: number;
  target: string;
  targetPct: number;
  status: string;
  color: 'rose' | 'amber' | 'blue';
  deficit: string;
  total_students?: number;
  proficient_students?: number;
  gap_students?: number;
  avg_solved?: number;
  diagnosis: string;
  rootCauses: string[];
  sprintPlan: {
    duration: string;
    phase1Title: string;
    phase1Desc: string;
    phase2Title: string;
    phase2Desc: string;
    mentorDirectives: string[];
  };
  problems: {
    number: number;
    title: string;
    slug: string;
    difficulty: 'Easy' | 'Medium' | 'Hard';
    pattern: string;
    url: string;
  }[];
}

export interface CommandCenterSummary {
  header?: HODDashboardHeader;
  kpi_summary?: HODKPISummary;
  action_items?: HODActionItem[];
  heatmap_matrix?: HeatmapYearRow[];
  department_health: DeptHealth;
  executive_brief?: ExecutiveBrief;
  needs_attention?: NeedsAttentionMetrics;
  benchmarks: {
    department_matrix: DeptBenchmark[];
    year_matrix: YearBenchmark[];
  };
  skill_gaps?: InstitutionalSkillGap[];
  staff_list?: StaffRecord[];
  unassigned_student_count?: number;
  refreshed_at: string;
}

export interface StudentRecord {
  id: number;
  reg_no: string;
  name: string;
  year_level: string;
  department_id: number;
  department_name: string;
  department_code: string;
  leetcode_username: string;
  email: string;
  is_active: boolean;
  allocation?: string;
  total_solved: number;
  weekly_change?: string;
  contest_standing?: string;
  contest_attended?: boolean;
  contest_status?: string;
  contest_session_name?: string;
  contest_session_date?: string;
  status?: 'ACTIVE' | 'INACTIVE' | 'IMPROVING' | 'DECLINING';
  assigned_staff?: string;
  assigned_faculty_id?: number | null;
  contest_rating: number;
  easy_solved: number;
  medium_solved: number;
  hard_solved: number;
  last_updated: string;
}

export interface StudentListResponse {
  total: number;
  page: number;
  page_size: number;
  students: StudentRecord[];
}

export interface StudentAddPayload {
  reg_no: string;
  name: string;
  department_id: number;
  year_level: string;
  leetcode_username: string;
  email?: string;
  section_id?: number;
  allocation?: string;
}

export interface StudentUpdatePayload {
  name?: string;
  department_id?: number;
  year_level?: string;
  leetcode_username?: string;
  email?: string;
  section_id?: number;
  allocation?: string;
}

export interface DepartmentRecord {
  id: number;
  name: string;
  code: string;
  student_count: number;
  faculty_count?: number;
  hod_name?: string;
  hod_email?: string;
  total_solved?: number;
  completion_rate?: number;
}

// API Functions 

export async function getCommandCenterSummary(params?: {
  dept_id?: number;
  staff_id?: number;
  year_level?: string;
  section_id?: number;
  section?: string;
  refresh?: boolean;
}): Promise<CommandCenterSummary> {
  const res = await api.get<CommandCenterSummary>('/command-center/summary', { params });
  return res.data;
}

export async function getCommandCenterStudents(params: {
  page?: number;
  page_size?: number;
  search?: string;
  dept_id?: number;
  staff_id?: number;
  year_level?: string;
  section?: string;
  status_filter?: string;
  topic_gap?: string;
  allocation_filter?: string;
  include_inactive?: boolean;
}): Promise<StudentListResponse> {
  const res = await api.get<StudentListResponse>('/command-center/students', { params });
  return res.data;
}

export async function getCommandCenterSkillGaps(params?: {
  dept_id?: number;
  year_level?: string;
}): Promise<InstitutionalSkillGap[]> {
  const res = await api.get<InstitutionalSkillGap[]>('/command-center/skill-gaps', { params });
  return res.data;
}

export async function getFacultyWorkload(dept_id?: number): Promise<{ total_faculty: number; faculty_workload: FacultyWorkloadItem[] }> {
  const res = await api.get('/command-center/faculty/workload', { params: { dept_id } });
  return res.data;
}

export async function assignStudentsBatch(faculty_id: number, student_ids: number[]): Promise<any> {
  const res = await api.post('/command-center/faculty/assign-batch', { faculty_id, student_ids });
  return res.data;
}

export async function unassignStudentsBatch(faculty_id: number, student_ids: number[]): Promise<any> {
  const res = await api.post('/command-center/faculty/unassign-batch', { faculty_id, student_ids });
  return res.data;
}

export async function autoDistributeDepartment(department_id: number): Promise<any> {
  const res = await api.post('/command-center/faculty/auto-distribute', { department_id });
  return res.data;
}

export async function getReportData(params: {
  report_type: string;
  dept_id?: number;
  year_level?: string;
  section?: string;
  staff_id?: number;
  status_filter?: string;
}): Promise<any> {
  const res = await api.get('/command-center/reports/data', { params });
  return res.data;
}

export async function addStudent(payload: StudentAddPayload): Promise<{ success: boolean; student_id: number; message: string }> {
  const res = await api.post('/command-center/students/add', payload);
  return res.data;
}

export async function updateStudent(regNo: string, payload: StudentUpdatePayload): Promise<{ success: boolean; message: string }> {
  const res = await api.put(`/command-center/students/${encodeURIComponent(regNo)}`, payload);
  return res.data;
}

export async function deleteStudent(regNo: string): Promise<{ success: boolean; message: string }> {
  const res = await api.delete(`/command-center/students/${encodeURIComponent(regNo)}`);
  return res.data;
}

export async function getCommandCenterDepartments(): Promise<DepartmentRecord[]> {
  const res = await api.get<DepartmentRecord[]>('/command-center/departments');
  return res.data;
}

export async function getYearMatrix() {
  const res = await api.get('/command-center/year-matrix');
  return res.data;
}

export async function getDepartmentIntelligenceDetails(deptId: number): Promise<DepartmentIntelligenceDetails> {
  const res = await api.get(`/command-center/department/${deptId}/details`);
  return res.data;
}

export async function askCommandCenterAI(query: string): Promise<any> {
  const res = await api.post('/command-center/ai-query', { query });
  return res.data;
}
