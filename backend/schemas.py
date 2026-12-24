import datetime
import json
from pydantic import BaseModel, ConfigDict, field_validator
from typing import List, Optional, Any, Dict, Union

# Department Schemas
class DepartmentBase(BaseModel):
    name: str
    code: str

class DepartmentCreate(DepartmentBase):
    pass

class DepartmentOut(DepartmentBase):
    id: int
    created_at: datetime.datetime
    student_count: Optional[int] = 0
    is_active: Optional[bool] = True
    model_config = ConfigDict(from_attributes=True)

# Section Schemas
class SectionBase(BaseModel):
    name: str
    department_id: int
    year_level: str

    @field_validator("year_level", mode="before")
    @classmethod
    def _normalize_section_year(cls, v: Any) -> str:
        from backend.config.report_config import coerce_year_roman
        return coerce_year_roman(v, default="III") or "III"

class SectionCreate(SectionBase):
    pass

class SectionOut(SectionBase):
    id: int
    model_config = ConfigDict(from_attributes=True)

# Student Schemas
class StudentBase(BaseModel):
    reg_no: str
    name: str
    department_id: int
    year_level: str
    section_id: Optional[int] = None
    email: Optional[str] = None
    phone_number: Optional[str] = None
    leetcode_url: Optional[str] = None
    primary_leetcode_id: Optional[str] = None
    secondary_leetcode_id: Optional[str] = None
    secondary_status: Optional[str] = None
    codeforces_username: Optional[str] = None
    hackerrank_username: Optional[str] = None
    allocation: Optional[str] = None
    accommodation: Optional[str] = None
    gender: Optional[str] = None
    twelfth_cutoff: Optional[float] = None
    college: Optional[str] = "NEC"
    institutional_email: Optional[str] = None
    is_active: bool = True

    @field_validator("year_level", mode="before")
    @classmethod
    def _normalize_student_year(cls, v: Any) -> str:
        from backend.config.report_config import coerce_year_roman
        return coerce_year_roman(v, default="III") or "III"


class StudentCreate(StudentBase):
    pass

class StudentUpdate(BaseModel):
    name: Optional[str] = None
    department_id: Optional[int] = None
    year_level: Optional[str] = None
    section_id: Optional[int] = None
    email: Optional[str] = None
    phone_number: Optional[str] = None
    leetcode_url: Optional[str] = None
    codeforces_username: Optional[str] = None
    hackerrank_username: Optional[str] = None
    allocation: Optional[str] = None
    accommodation: Optional[str] = None
    gender: Optional[str] = None
    twelfth_cutoff: Optional[float] = None
    college: Optional[str] = None

    @field_validator("year_level", mode="before")
    @classmethod
    def _normalize_update_year(cls, v: Any) -> Optional[str]:
        if v is None:
            return None
        from backend.config.report_config import coerce_year_roman
        return coerce_year_roman(v, default=str(v).strip())
    is_active: Optional[bool] = None

class LeetCodeStatsOut(BaseModel):
    total_solved: Optional[int] = None
    easy_solved: Optional[int] = None
    medium_solved: Optional[int] = None
    hard_solved: Optional[int] = None
    contest_rating: Optional[float] = None
    contest_global_ranking: Optional[int] = None
    public_profile_ranking: Optional[int] = None
    recent_contest_name: Optional[str] = None
    recent_contest_score: Optional[str] = None
    status: Optional[str] = "pending"
    sync_status: Optional[str] = "not_started"
    validation_status: Optional[str] = None
    source: Optional[str] = None
    error_message: Optional[str] = None
    error_code: Optional[str] = None
    last_successful_sync: Optional[datetime.datetime] = None
    last_verified_at: Optional[datetime.datetime] = None
    last_attempt_at: Optional[datetime.datetime] = None
    retry_count: Optional[int] = 0
    fetch_duration: Optional[float] = None
    last_updated: Optional[datetime.datetime] = None
    official_contests: Optional[int] = 0
    virtual_contests: Optional[int] = 0
    model_config = ConfigDict(from_attributes=True)

    @field_validator('contest_rating', mode='before')
    @classmethod
    def clean_unrated_1500(cls, v):
        if v is not None:
            try:
                if float(v) <= 0:
                    return None
            except (ValueError, TypeError):
                return None
        return v

class ContestResultOut(BaseModel):
    contest_name: Optional[str] = "Weekly Contest"
    contest_number: Optional[int] = None
    contest_date: Optional[str] = None
    questions_solved: Optional[int] = 0
    questions_total: Optional[int] = 4
    score_display: Optional[str] = "Not Attended"
    contest_rank: Optional[int] = None
    contest_rating: Optional[float] = None
    top_percentage: Optional[float] = None
    status: Optional[str] = "NOT_ATTENDED"
    fetched_at: Optional[str] = None

    @field_validator('contest_rating', mode='before')
    @classmethod
    def clean_unrated_1500(cls, v):
        if v is not None:
            try:
                if float(v) <= 0:
                    return None
            except (ValueError, TypeError):
                return None
        return v

class CanonicalProfileOut(BaseModel):
    canonical_username: Optional[str] = None
    profile_url: Optional[str] = None
    real_name: Optional[str] = None
    avatar_url: Optional[str] = None
    about_me: Optional[str] = None
    school: Optional[str] = None
    company: Optional[str] = None
    country: Optional[str] = None
    reputation: Optional[int] = None
    verification_status: Optional[str] = "PENDING_USERNAME"
    sync_state: Optional[str] = "PENDING_USERNAME"
    error_code: Optional[str] = None
    error_message: Optional[str] = None
    last_verified_at: Optional[datetime.datetime] = None
    last_synced_at: Optional[datetime.datetime] = None
    model_config = ConfigDict(from_attributes=True)

class CanonicalProblemStatsOut(BaseModel):
    total_solved: Optional[int] = None
    easy_solved: Optional[int] = None
    medium_solved: Optional[int] = None
    hard_solved: Optional[int] = None
    total_submission_count: Optional[int] = None
    profile_global_ranking: Optional[int] = None
    model_config = ConfigDict(from_attributes=True)

class CanonicalContestOut(BaseModel):
    contest_rating: Optional[float] = None
    contest_global_ranking: Optional[int] = None
    attended_count: Optional[int] = None
    top_percentage: Optional[float] = None
    most_recent_contest_name: Optional[str] = None
    most_recent_contest_type: Optional[str] = None
    model_config = ConfigDict(from_attributes=True)

    @field_validator('contest_rating', mode='before')
    @classmethod
    def clean_unrated_1500(cls, v):
        if v is not None:
            try:
                if float(v) <= 0:
                    return None
            except (ValueError, TypeError):
                return None
        return v

class CanonicalActivityOut(BaseModel):
    total_active_days: Optional[int] = None
    current_streak: Optional[int] = None
    longest_streak: Optional[int] = None
    model_config = ConfigDict(from_attributes=True)

class SecondaryAccountOut(BaseModel):
    id: Optional[int] = None
    leetcode_username: str
    username: Optional[str] = None
    profile_url: Optional[str] = None
    is_verified: bool = True
    model_config = ConfigDict(from_attributes=True)

class StudentOut(StudentBase):
    id: int
    username: Optional[str] = None
    canonical_username: Optional[str] = None
    profile_url: Optional[str] = None
    real_name: Optional[str] = None
    avatar_url: Optional[str] = None
    sync_state: Optional[str] = "PENDING_USERNAME"
    joining_date: Optional[Union[datetime.datetime, datetime.date, str]] = None
    version: Optional[int] = None
    department: Optional[DepartmentOut] = None
    section: Optional[SectionOut] = None
    stats: Optional[LeetCodeStatsOut] = None
    leetcode_accounts: List[SecondaryAccountOut] = []
    secondary_accounts: List[SecondaryAccountOut] = []

    lc_profile: Optional[CanonicalProfileOut] = None
    lc_problem_stats: Optional[CanonicalProblemStatsOut] = None
    lc_contest_standing: Optional[CanonicalContestOut] = None
    lc_activity: Optional[CanonicalActivityOut] = None
    dsa_skills: Optional[List[Dict[str, Any]]] = None
    recent_submissions: Optional[List[Dict[str, Any]]] = None
    
    contest_global_ranking: Optional[int] = None
    public_profile_ranking: Optional[int] = None
    global_rank: Optional[int] = None
    college_rank: Optional[int] = None
    dept_rank: Optional[int] = None
    year_rank: Optional[int] = None
    section_rank: Optional[int] = None
    weekly_progress: Optional[int] = 0
    streak_count: Optional[int] = 0
    longest_streak: Optional[int] = 0
    total_active_days: Optional[int] = 0
    consistency_score: Optional[float] = 0.0
    badge_list: List[str] = []
    contest_status: Optional[str] = None
    contest_solved: Optional[int] = 0
    contest_score_display: Optional[str] = None
    contest_name: Optional[str] = None
    contest_number: Optional[int] = None
    has_virtual: Optional[bool] = False
    model_config = ConfigDict(from_attributes=True, extra="allow")
    @field_validator('badge_list', mode='before')
    @classmethod
    def parse_badge_list(cls, v):
        import json
        if isinstance(v, str):
            try:
                parsed = json.loads(v)
                return [s.strip() for s in parsed if isinstance(s, str)] if isinstance(parsed, list) else []
            except Exception:
                return []
        return v if isinstance(v, list) else []

class StudentListOut(StudentBase):
    id: int
    username: Optional[str] = None
    canonical_username: Optional[str] = None
    profile_url: Optional[str] = None
    real_name: Optional[str] = None
    avatar_url: Optional[str] = None
    sync_state: Optional[str] = "PENDING_USERNAME"
    joining_date: Optional[Union[datetime.datetime, datetime.date, str]] = None
    version: Optional[int] = None
    department: Optional[DepartmentOut] = None
    section: Optional[SectionOut] = None
    stats: Optional[LeetCodeStatsOut] = None
    
    contest_global_ranking: Optional[int] = None
    public_profile_ranking: Optional[int] = None
    global_rank: Optional[int] = None
    college_rank: Optional[int] = None
    dept_rank: Optional[int] = None
    year_rank: Optional[int] = None
    section_rank: Optional[int] = None
    weekly_progress: Optional[int] = 0
    streak_count: Optional[int] = 0
    longest_streak: Optional[int] = 0
    total_active_days: Optional[int] = 0
    consistency_score: Optional[float] = 0.0
    badge_list: List[str] = []
    contest_status: Optional[str] = None
    contest_solved: Optional[int] = 0
    contest_score_display: Optional[str] = None
    contest_name: Optional[str] = None
    contest_number: Optional[int] = None
    has_virtual: Optional[bool] = False
    model_config = ConfigDict(from_attributes=True, extra="allow")
    @field_validator('badge_list', mode='before')
    @classmethod
    def parse_badge_list(cls, v):
        import json
        if isinstance(v, str):
            try:
                parsed = json.loads(v)
                return [s.strip() for s in parsed if isinstance(s, str)] if isinstance(parsed, list) else []
            except Exception:
                return []
        return v if isinstance(v, list) else []

class StudentPaginatedOut(BaseModel):
    total: int
    items: List[StudentListOut]
    page: int
    limit: int
    total_pages: int

class LeaderboardPaginatedOut(BaseModel):
    total: int
    items: List[StudentOut]
    page: int
    limit: int
    total_pages: int
    longest_streak: Optional[int] = 0
    total_active_days: Optional[int] = 0
    consistency_score: Optional[float] = 0.0
    badge_list: List[str] = []

    public_contest_result: Optional[ContestResultOut] = None
    virtual_contest_result: Optional[ContestResultOut] = None
    overall_participation_mode: Optional[str] = "NONE"
    contest_status: Optional[str] = None
    model_config = ConfigDict(from_attributes=True)

# Auth & User Schemas
class UserLogin(BaseModel):
    username: str
    password: str
    totp_code: Optional[str] = None

class TwoFactorChallengePayload(BaseModel):
    temp_token: str
    code: str

class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: Dict[str, Any]

class UserCreate(BaseModel):
    full_name: str
    username: str
    email: str
    password: Optional[str] = None
    role: str = "Faculty"
    designation: Optional[str] = None
    department_id: Optional[int] = None
    hod_department_ids: Optional[List[int]] = None
    section_id: Optional[int] = None
    academic_year: Optional[str] = None
    reporting_manager_id: Optional[int] = None
    is_active: bool = True
    require_password_change: bool = True

class UserUpdate(BaseModel):
    full_name: Optional[str] = None
    email: Optional[str] = None
    phone_number: Optional[str] = None
    designation: Optional[str] = None
    role: Optional[str] = None
    department_id: Optional[int] = None
    hod_department_ids: Optional[List[int]] = None
    reporting_manager_id: Optional[int] = None
    is_active: Optional[bool] = None

class UserOut(BaseModel):
    id: int
    username: str
    email: str
    role: str
    department_id: Optional[int] = None
    section_id: Optional[int] = None
    is_active: bool
    last_login: Optional[datetime.datetime] = None
    model_config = ConfigDict(from_attributes=True)

class VerifyDobRequest(BaseModel):
    identifier: Optional[str] = None
    name: Optional[str] = None
    email: Optional[str] = None
    institutional_id: Optional[str] = None
    date_of_birth: str

class ForgotPasswordRequest(BaseModel):
    identifier: Optional[str] = None
    name: Optional[str] = None
    institutional_id: Optional[str] = None
    email: Optional[str] = None
    date_of_birth: str

class ForgotPasswordVerifyRequest(BaseModel):
    identifier: Optional[str] = None
    name: Optional[str] = None
    institutional_id: Optional[str] = None
    email: Optional[str] = None
    otp: str

class ResetPasswordSubmitRequest(BaseModel):
    identifier: Optional[str] = None
    name: Optional[str] = None
    institutional_id: Optional[str] = None
    email: Optional[str] = None
    otp: Optional[str] = None
    reset_token: Optional[str] = None
    new_password: str

# Weekly Session Schemas
class WeeklySessionOut(BaseModel):
    id: int
    academic_year: str
    week_number: int
    session_date: str
    start_time: str
    end_time: str
    status: str
    created_at: datetime.datetime
    completed_at: Optional[datetime.datetime] = None
    model_config = ConfigDict(from_attributes=True)

class DashboardScope(BaseModel):
    total_students: int
    total_departments: int
    total_sections: int

class DashboardSync(BaseModel):
    is_running: bool
    processed: int
    total: int
    percentage: float

class DashboardVerification(BaseModel):
    verified: int
    pending: int
    failed: int
    no_username: int

class DashboardPerformance(BaseModel):
    total_problems_solved: int
    active_students: int
    average_problems_solved: float
    average_weekly_progress: float
    highest_contest_rating: float
    top_college_ranker: Optional[str] = None

class DashboardSessionContext(BaseModel):
    current_session: Optional[WeeklySessionOut] = None
    is_session_live: bool = False
    session_phase: str = "SCHEDULED"
    next_session_countdown_seconds: int = 86400

class DashboardSummary(BaseModel):
    scope: DashboardScope
    sync: DashboardSync
    verification: DashboardVerification
    performance: DashboardPerformance
    session: DashboardSessionContext
    model_config = ConfigDict(from_attributes=True)

# Audit Log Schema
class AuditLogOut(BaseModel):
    id: int
    user_name: Optional[str]
    action: str
    details: Optional[str]
    ip_address: Optional[str]
    timestamp: datetime.datetime
    model_config = ConfigDict(from_attributes=True)

class StudentStatSnapshotOut(BaseModel):
    id: int
    student_id: int
    total_solved: Optional[int] = None
    easy_solved: Optional[int] = None
    medium_solved: Optional[int] = None
    hard_solved: Optional[int] = None
    contest_rating: Optional[float] = None
    global_rank: Optional[int] = None
    delta_total: Optional[int] = None
    delta_easy: Optional[int] = None
    delta_medium: Optional[int] = None
    delta_hard: Optional[int] = None
    delta_rating: Optional[float] = None
    growth_status: Optional[str] = "VERIFIED"
    captured_at: Optional[datetime.datetime] = None
    sync_run_id: Optional[str] = None
    source: Optional[str] = "sync"
    is_verified: Optional[bool] = True
    model_config = ConfigDict(from_attributes=True)

    @field_validator('contest_rating', mode='before')
    @classmethod
    def clean_unrated_1500(cls, v):
        if v is not None:
            try:
                if float(v) <= 0:
                    return None
            except (ValueError, TypeError):
                return None
        return v

class ImproverOut(BaseModel):
    student_id: int
    reg_no: str
    name: str
    department_code: str
    year_level: str
    section_name: Optional[str] = None
    username: Optional[str] = None
    profile_url: Optional[str] = None
    total_solved: Optional[int] = 0
    easy_solved: int = 0
    medium_solved: int = 0
    hard_solved: int = 0
    delta_solved: Optional[int] = None
    delta_easy: Optional[int] = None
    delta_medium: Optional[int] = None
    delta_hard: Optional[int] = None
    delta_rating: Optional[float] = None
    growth_status: Optional[str] = "VERIFIED"
    current_status: Optional[str] = None
    conflict_reason: Optional[str] = None
    baseline: Optional[Dict[str, Any]] = None
    current: Optional[Dict[str, Any]] = None
    current_contest_rating: Optional[float] = None

    @field_validator('current_contest_rating', mode='before')
    @classmethod
    def clean_improver_unrated_1500(cls, v):
        if v is not None:
            try:
                if float(v) <= 0:
                    return None
            except (ValueError, TypeError):
                return None
        return v

class SendOtpRequest(BaseModel):
    email: str

class VerifyOtpRequest(BaseModel):
    email: str
    otp: str
    request_id: Optional[str] = None

class AIAssistantContext(BaseModel):
    page: Optional[str] = None
    section: Optional[str] = None
    department: Optional[str] = None
    year: Optional[str] = None
    contest: Optional[str] = None
    role: Optional[str] = None

class AIAssistantMessage(BaseModel):
    sender: str
    text: str

class AIAssistantRequest(BaseModel):
    message: str
    mode: Optional[str] = "institutional" # "operations" | "institutional"
    history: Optional[List[Dict[str, Any]]] = None
    context: Optional[AIAssistantContext] = None

class AIAssistantResponse(BaseModel):
    success: bool
    answer: str
    why: Optional[str] = None
    evidence: Optional[str] = None
    confidence: Optional[str] = "VERIFIED"
    actionLabel: Optional[str] = None
    actionTab: Optional[str] = None
    source: str
    dataStatus: str
    requestId: str
    clarifyingOptions: Optional[List[str]] = None
    pdfAvailable: Optional[bool] = None
    downloadUrl: Optional[str] = None
    tableData: Optional[List[Dict[str, Any]]] = None
