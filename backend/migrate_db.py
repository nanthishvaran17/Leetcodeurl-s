import sqlite3
import os
from sqlalchemy import text, inspect as _inspect

from backend.database import engine
from backend.models import Base

def run_db_migrations():
    # Force drop report_cache if it exists but is missing filter_hash
    try:
        from sqlalchemy import inspect
        inspector = inspect(engine)
        if "report_cache" in inspector.get_table_names():
            cols = {c["name"] for c in inspector.get_columns("report_cache")}
            if "filter_hash" not in cols:
                with engine.begin() as conn:
                    conn.execute(text("DROP TABLE report_cache;"))
                print("[PG Migration] Dropped outdated report_cache table to let create_all recreate it.")
    except Exception as e:
        print(f"[PG Migration] Could not drop report_cache: {e}")

    # ====================================================================
    # STEP 1: Create all tables defined in models that don't yet exist
    # (Works for both SQLite and PostgreSQL — safe to re-run)
    # ====================================================================
    Base.metadata.create_all(bind=engine)

    # ====================================================================
    # STEP 2: PostgreSQL-safe column migrations using ALTER TABLE IF NOT EXISTS
    # These run on the live Render PostgreSQL DB without breaking SQLite
    # ====================================================================
    from sqlalchemy import text as sql_text
    from backend.database import db_url as _db_url

    if "postgresql" in _db_url or "postgres" in _db_url:
        table_cols_map = {}
        try:
            with engine.connect() as _conn:
                _res = _conn.execute(sql_text("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public';"))
                for _row in _res:
                    _tn, _cn = _row[0], _row[1]
                    if _tn not in table_cols_map:
                        table_cols_map[_tn] = set()
                    table_cols_map[_tn].add(_cn)
        except Exception as _insp_err:
            table_cols_map = {}

        pg_migrations = [
            # users table 
            ("users", "institutional_id", "ALTER TABLE users ADD COLUMN IF NOT EXISTS institutional_id VARCHAR(50)"),
            ("users", "full_name", "ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name VARCHAR(200)"),
            ("users", "designation", "ALTER TABLE users ADD COLUMN IF NOT EXISTS designation VARCHAR(100)"),
            ("users", "phone_number", "ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_number VARCHAR(30)"),
            ("users", "whatsapp_verified", "ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_verified BOOLEAN DEFAULT FALSE"),
            ("users", "date_of_birth", "ALTER TABLE users ADD COLUMN IF NOT EXISTS date_of_birth DATE"),
            ("users", "profile_photo", "ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_photo TEXT"),
            ("users", "department_id", "ALTER TABLE users ADD COLUMN IF NOT EXISTS department_id INTEGER"),
            ("users", "section_id", "ALTER TABLE users ADD COLUMN IF NOT EXISTS section_id INTEGER"),
            ("users", "academic_year", "ALTER TABLE users ADD COLUMN IF NOT EXISTS academic_year VARCHAR(20)"),
            ("users", "mentoring_role", "ALTER TABLE users ADD COLUMN IF NOT EXISTS mentoring_role VARCHAR(50)"),
            ("users", "require_password_change", "ALTER TABLE users ADD COLUMN IF NOT EXISTS require_password_change BOOLEAN DEFAULT FALSE"),
            ("users", "last_login", "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login TIMESTAMP"),
            ("users", "last_login_ip", "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_ip VARCHAR(50)"),
            ("users", "last_login_device", "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_device VARCHAR(255)"),
            ("users", "last_activity", "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_activity TIMESTAMP"),
            ("users", "totp_secret", "ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret VARCHAR(64)"),
            ("users", "is_2fa_enabled", "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_2fa_enabled BOOLEAN DEFAULT FALSE"),
            ("users", "webauthn_challenge", "ALTER TABLE users ADD COLUMN IF NOT EXISTS webauthn_challenge VARCHAR(255)"),
            ("users", "created_at", "ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at TIMESTAMP"),
            ("users", "reporting_manager_id", "ALTER TABLE users ADD COLUMN IF NOT EXISTS reporting_manager_id INTEGER"),
            ("users", "profile_metadata", "ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_metadata JSONB"),
            # departments table
            ("departments", "is_active", "ALTER TABLE departments ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE"),
            # report_jobs table
            ("report_jobs", "institution_id", "ALTER TABLE report_jobs ADD COLUMN IF NOT EXISTS institution_id VARCHAR(100)"),
            ("report_jobs", "department_id", "ALTER TABLE report_jobs ADD COLUMN IF NOT EXISTS department_id VARCHAR(100)"),
            ("report_jobs", "role", "ALTER TABLE report_jobs ADD COLUMN IF NOT EXISTS role VARCHAR(50)"),
            # students table 
            ("students", "people_id", "ALTER TABLE students ADD COLUMN IF NOT EXISTS people_id VARCHAR(50)"),
            ("students", "phone_number", "ALTER TABLE students ADD COLUMN IF NOT EXISTS phone_number VARCHAR(30)"),
            ("students", "whatsapp_verified", "ALTER TABLE students ADD COLUMN IF NOT EXISTS whatsapp_verified BOOLEAN DEFAULT FALSE"),
            ("students", "date_of_birth", "ALTER TABLE students ADD COLUMN IF NOT EXISTS date_of_birth DATE"),
            ("students", "batch", "ALTER TABLE students ADD COLUMN IF NOT EXISTS batch VARCHAR(50)"),
            ("students", "institutional_email", "ALTER TABLE students ADD COLUMN IF NOT EXISTS institutional_email VARCHAR(150)"),
            ("students", "email_status", "ALTER TABLE students ADD COLUMN IF NOT EXISTS email_status VARCHAR(50) DEFAULT 'pending'"),
            ("students", "allocation", "ALTER TABLE students ADD COLUMN IF NOT EXISTS allocation VARCHAR(50)"),
            ("students", "codeforces_username", "ALTER TABLE students ADD COLUMN IF NOT EXISTS codeforces_username VARCHAR(100)"),
            ("students", "hackerrank_username", "ALTER TABLE students ADD COLUMN IF NOT EXISTS hackerrank_username VARCHAR(100)"),
            ("students", "version", "ALTER TABLE students ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 1"),
            ("students", "joining_date", "ALTER TABLE students ADD COLUMN IF NOT EXISTS joining_date TIMESTAMP"),
            ("students", "created_at", "ALTER TABLE students ADD COLUMN IF NOT EXISTS created_at TIMESTAMP"),
            # weekly_sessions table 
            ("weekly_sessions", "academic_year", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS academic_year VARCHAR(20) DEFAULT '2026-27'"),
            ("weekly_sessions", "week_number", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS week_number INTEGER"),
            ("weekly_sessions", "session_code", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS session_code VARCHAR(50)"),
            ("weekly_sessions", "contest_id", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS contest_id VARCHAR(100)"),
            ("weekly_sessions", "start_time", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS start_time VARCHAR(20) DEFAULT '08:00'"),
            ("weekly_sessions", "end_time", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS end_time VARCHAR(20) DEFAULT '09:30'"),
            ("weekly_sessions", "baseline_snapshot_id", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS baseline_snapshot_id VARCHAR(100)"),
            ("weekly_sessions", "final_snapshot_id", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS final_snapshot_id VARCHAR(100)"),
            ("weekly_sessions", "total_students", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS total_students INTEGER DEFAULT 0"),
            ("weekly_sessions", "official_participants", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS official_participants INTEGER DEFAULT 0"),
            ("weekly_sessions", "virtual_participants", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS virtual_participants INTEGER DEFAULT 0"),
            ("weekly_sessions", "not_participated", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS not_participated INTEGER DEFAULT 0"),
            ("weekly_sessions", "failed_verification", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS failed_verification INTEGER DEFAULT 0"),
            ("weekly_sessions", "dataset_hash", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS dataset_hash VARCHAR(64)"),
            ("weekly_sessions", "sync_status", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS sync_status VARCHAR(30) DEFAULT 'PENDING'"),
            ("weekly_sessions", "last_synced", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS last_synced TIMESTAMP"),
            ("weekly_sessions", "created_at", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS created_at TIMESTAMP"),
            ("weekly_sessions", "completed_at", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP"),
            ("weekly_sessions", "finalized_at", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS finalized_at TIMESTAMP"),
            ("weekly_sessions", "session_data_hash", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS session_data_hash VARCHAR(128)"),
            ("weekly_sessions", "reconciliation_summary", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS reconciliation_summary TEXT"),
            ("weekly_sessions", "pipeline_state", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS pipeline_state VARCHAR(50)"),
            ("weekly_sessions", "pipeline_last_updated", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS pipeline_last_updated TIMESTAMP"),
            ("weekly_sessions", "pipeline_error", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS pipeline_error TEXT"),
            ("weekly_sessions", "manual_review_required_at", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS manual_review_required_at TIMESTAMP WITH TIME ZONE"),
            ("weekly_sessions", "manual_review_reason", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS manual_review_reason TEXT"),
            ("weekly_sessions", "last_successful_source_fetch", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS last_successful_source_fetch TIMESTAMP WITH TIME ZONE"),
            ("weekly_sessions", "last_reconciliation_attempt", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS last_reconciliation_attempt TIMESTAMP WITH TIME ZONE"),
            ("weekly_sessions", "reconciliation_failure_count", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS reconciliation_failure_count INTEGER DEFAULT 0"),
            ("weekly_sessions", "last_error_code", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS last_error_code VARCHAR(100)"),
            ("weekly_sessions", "last_error_message_safe", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS last_error_message_safe TEXT"),
            ("weekly_sessions", "finalization_method", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS finalization_method VARCHAR(50)"),
            ("weekly_sessions", "finalized_by", "ALTER TABLE weekly_sessions ADD COLUMN IF NOT EXISTS finalized_by VARCHAR(150)"),
            # leetcode_profile_stats 
            ("leetcode_profile_stats", "source_total_solved", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS source_total_solved INTEGER"),
            ("leetcode_profile_stats", "derived_total_solved", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS derived_total_solved INTEGER"),
            ("leetcode_profile_stats", "public_profile_ranking", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS public_profile_ranking INTEGER"),
            ("leetcode_profile_stats", "active_days", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS active_days INTEGER"),
            ("leetcode_profile_stats", "max_streak", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS max_streak INTEGER"),
            ("leetcode_profile_stats", "recent_accepted", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS recent_accepted INTEGER"),
            ("leetcode_profile_stats", "recent_contest_name", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS recent_contest_name VARCHAR(150)"),
            ("leetcode_profile_stats", "recent_contest_score", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS recent_contest_score VARCHAR(20)"),
            ("leetcode_profile_stats", "sync_status", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS sync_status VARCHAR(50) DEFAULT 'not_started'"),
            ("leetcode_profile_stats", "validation_status", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS validation_status VARCHAR(50)"),
            ("leetcode_profile_stats", "source", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS source VARCHAR(100)"),
            ("leetcode_profile_stats", "error_message", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS error_message TEXT"),
            ("leetcode_profile_stats", "error_code", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS error_code VARCHAR(50)"),
            ("leetcode_profile_stats", "last_successful_sync", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS last_successful_sync TIMESTAMP"),
            ("leetcode_profile_stats", "last_verified_at", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS last_verified_at TIMESTAMP"),
            ("leetcode_profile_stats", "last_attempt_at", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMP"),
            ("leetcode_profile_stats", "retry_count", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS retry_count INTEGER DEFAULT 0"),
            ("leetcode_profile_stats", "contest_sync_status", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS contest_sync_status VARCHAR(50)"),
            ("leetcode_profile_stats", "contest_last_verified_at", "ALTER TABLE leetcode_profile_stats ADD COLUMN IF NOT EXISTS contest_last_verified_at TIMESTAMP"),
            ("student_stat_snapshots", "contest_global_ranking", "ALTER TABLE student_stat_snapshots ADD COLUMN IF NOT EXISTS contest_global_ranking INTEGER"),
            ("student_stat_snapshots", "delta_total", "ALTER TABLE student_stat_snapshots ADD COLUMN IF NOT EXISTS delta_total INTEGER DEFAULT 0"),
            ("student_stat_snapshots", "delta_easy", "ALTER TABLE student_stat_snapshots ADD COLUMN IF NOT EXISTS delta_easy INTEGER DEFAULT 0"),
            ("student_stat_snapshots", "delta_medium", "ALTER TABLE student_stat_snapshots ADD COLUMN IF NOT EXISTS delta_medium INTEGER DEFAULT 0"),
            ("student_stat_snapshots", "delta_hard", "ALTER TABLE student_stat_snapshots ADD COLUMN IF NOT EXISTS delta_hard INTEGER DEFAULT 0"),
            ("student_stat_snapshots", "delta_rating", "ALTER TABLE student_stat_snapshots ADD COLUMN IF NOT EXISTS delta_rating DOUBLE PRECISION DEFAULT 0.0"),
            ("student_stat_snapshots", "sync_run_id", "ALTER TABLE student_stat_snapshots ADD COLUMN IF NOT EXISTS sync_run_id VARCHAR(100)"),
            ("student_stat_snapshots", "source", "ALTER TABLE student_stat_snapshots ADD COLUMN IF NOT EXISTS source VARCHAR(50) DEFAULT 'sync'"),
            ("student_stat_snapshots", "is_verified", "ALTER TABLE student_stat_snapshots ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT TRUE"),
            # weekly_public_results 
            ("weekly_public_results", "state", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS state VARCHAR(30) DEFAULT 'PENDING'"),
            ("weekly_public_results", "previous_state", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS previous_state VARCHAR(30)"),
            ("weekly_public_results", "state_changed_at", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS state_changed_at TIMESTAMP"),
            ("weekly_public_results", "last_error_code", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS last_error_code VARCHAR(50)"),
            ("weekly_public_results", "evidence_json", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS evidence_json TEXT"),
            ("weekly_public_results", "record_hash", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS record_hash VARCHAR(128)"),
            ("weekly_public_results", "data_fetch_status", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS data_fetch_status VARCHAR(50) DEFAULT 'DATA_UNAVAILABLE'"),
            ("weekly_public_results", "confidence", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS confidence VARCHAR(50) DEFAULT 'UNVERIFIED'"),
            ("weekly_public_results", "verification_evidence", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS verification_evidence TEXT"),
            ("weekly_public_results", "retry_count", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS retry_count INTEGER DEFAULT 0"),
            ("weekly_public_results", "last_fetched_at", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS last_fetched_at TIMESTAMP"),
            ("weekly_public_results", "classification_signal", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS classification_signal VARCHAR(100)"),
            ("weekly_public_results", "solve_timeline", "ALTER TABLE weekly_public_results ADD COLUMN IF NOT EXISTS solve_timeline JSONB"),
            # weekly_virtual_results 
            ("weekly_virtual_results", "state", "ALTER TABLE weekly_virtual_results ADD COLUMN IF NOT EXISTS state VARCHAR(30) DEFAULT 'VALIDATED'"),
            ("weekly_virtual_results", "evidence_json", "ALTER TABLE weekly_virtual_results ADD COLUMN IF NOT EXISTS evidence_json TEXT"),
            ("weekly_virtual_results", "record_hash", "ALTER TABLE weekly_virtual_results ADD COLUMN IF NOT EXISTS record_hash VARCHAR(128)"),
            ("weekly_virtual_results", "classification_signal", "ALTER TABLE weekly_virtual_results ADD COLUMN IF NOT EXISTS classification_signal VARCHAR(100)"),
            ("weekly_virtual_results", "solve_timeline", "ALTER TABLE weekly_virtual_results ADD COLUMN IF NOT EXISTS solve_timeline JSONB"),
            # student_contest_participations
            ("student_contest_participations", "classification_signal", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS classification_signal VARCHAR(100)"),
            ("student_contest_participations", "solve_timeline", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS solve_timeline JSONB"),
            ("student_contest_participations", "live_solves_count", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS live_solves_count INTEGER DEFAULT 0"),
            # contest_participations
            ("contest_participations", "classification_signal", "ALTER TABLE contest_participations ADD COLUMN IF NOT EXISTS classification_signal VARCHAR(100)"),
            ("contest_participations", "solve_timeline", "ALTER TABLE contest_participations ADD COLUMN IF NOT EXISTS solve_timeline JSONB"),
            ("contest_participations", "live_solves_count", "ALTER TABLE contest_participations ADD COLUMN IF NOT EXISTS live_solves_count INTEGER DEFAULT 0"),
            # weekly_student_progress 
            ("weekly_student_progress", "academic_year", "ALTER TABLE weekly_student_progress ADD COLUMN IF NOT EXISTS academic_year VARCHAR(20)"),
            ("weekly_student_progress", "year_rank", "ALTER TABLE weekly_student_progress ADD COLUMN IF NOT EXISTS year_rank INTEGER"),
            ("weekly_student_progress", "section_rank", "ALTER TABLE weekly_student_progress ADD COLUMN IF NOT EXISTS section_rank INTEGER"),
            ("weekly_student_progress", "progress_rank", "ALTER TABLE weekly_student_progress ADD COLUMN IF NOT EXISTS progress_rank INTEGER"),
            ("weekly_student_progress", "streak_count", "ALTER TABLE weekly_student_progress ADD COLUMN IF NOT EXISTS streak_count INTEGER DEFAULT 0"),
            ("weekly_student_progress", "consistency_score", "ALTER TABLE weekly_student_progress ADD COLUMN IF NOT EXISTS consistency_score FLOAT DEFAULT 0.0"),
            ("weekly_student_progress", "badge_list", "ALTER TABLE weekly_student_progress ADD COLUMN IF NOT EXISTS badge_list TEXT"),
            ("weekly_student_progress", "composite_score", "ALTER TABLE weekly_student_progress ADD COLUMN IF NOT EXISTS composite_score FLOAT DEFAULT 0.0"),
            # admin_sessions 
            ("admin_sessions", "revoked_at", "ALTER TABLE admin_sessions ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMP"),
            ("admin_sessions", "ip_hash", "ALTER TABLE admin_sessions ADD COLUMN IF NOT EXISTS ip_hash VARCHAR(128)"),
            ("admin_sessions", "user_agent_hash", "ALTER TABLE admin_sessions ADD COLUMN IF NOT EXISTS user_agent_hash VARCHAR(128)"),
            # contest_participations 
            ("contest_participations", "source_username", "ALTER TABLE contest_participations ADD COLUMN IF NOT EXISTS source_username VARCHAR(100)"),
            # student_contest_participations 
            ("student_contest_participations", "solved_problems", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS solved_problems TEXT"),
            ("student_contest_participations", "confidence", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS confidence VARCHAR(50) DEFAULT 'HIGH'"),
            ("student_contest_participations", "participation_mode", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS participation_mode VARCHAR(30)"),
            ("student_contest_participations", "verification_level", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS verification_level VARCHAR(50)"),
            ("student_contest_participations", "verification_evidence", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS verification_evidence TEXT"),
            ("student_contest_participations", "official_attendance_state", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS official_attendance_state VARCHAR(30)"),
            ("student_contest_participations", "is_frozen", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS is_frozen BOOLEAN DEFAULT FALSE"),
            ("student_contest_participations", "frozen_at", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS frozen_at TIMESTAMP WITH TIME ZONE"),
            ("student_contest_participations", "post_contest_solves_count", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS post_contest_solves_count INTEGER DEFAULT 0"),
            ("student_contest_participations", "updated_at", "ALTER TABLE student_contest_participations ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP"),
            # hod_snapshots 
            ("hod_snapshots", "academic_year", "ALTER TABLE hod_snapshots ADD COLUMN IF NOT EXISTS academic_year VARCHAR(20) DEFAULT '2026-27'"),
            ("hod_snapshots", "status", "ALTER TABLE hod_snapshots ADD COLUMN IF NOT EXISTS status VARCHAR(30) DEFAULT 'READY'"),
            ("hod_snapshots", "created_by", "ALTER TABLE hod_snapshots ADD COLUMN IF NOT EXISTS created_by VARCHAR(100) DEFAULT 'HOD / System'"),
            ("hod_snapshots", "verified_at", "ALTER TABLE hod_snapshots ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP"),
            # official_weekly_snapshots 
            ("official_weekly_snapshots", "is_superseded", "ALTER TABLE official_weekly_snapshots ADD COLUMN IF NOT EXISTS is_superseded BOOLEAN DEFAULT FALSE"),
            ("official_weekly_snapshots", "superseded_by_id", "ALTER TABLE official_weekly_snapshots ADD COLUMN IF NOT EXISTS superseded_by_id INTEGER"),
            ("official_weekly_snapshots", "session_data_hash", "ALTER TABLE official_weekly_snapshots ADD COLUMN IF NOT EXISTS session_data_hash VARCHAR(128)"),
            ("official_weekly_snapshots", "reconciliation_summary", "ALTER TABLE official_weekly_snapshots ADD COLUMN IF NOT EXISTS reconciliation_summary TEXT"),
            ("official_weekly_snapshots", "snapshot_version", "ALTER TABLE official_weekly_snapshots ADD COLUMN IF NOT EXISTS snapshot_version INTEGER DEFAULT 1"),
            # scheduled_job_executions table 
            ("scheduled_job_executions", "error_message", "ALTER TABLE scheduled_job_executions ADD COLUMN IF NOT EXISTS error_message TEXT"),
            ("scheduled_job_executions", "last_error", "ALTER TABLE scheduled_job_executions ADD COLUMN IF NOT EXISTS last_error TEXT"),
            ("scheduled_job_executions", "next_run", "ALTER TABLE scheduled_job_executions ADD COLUMN IF NOT EXISTS next_run TIMESTAMP"),
            # conversations table 
            ("conversations", "last_message_preview", "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS last_message_preview VARCHAR(255)"),
            ("conversations", "last_message_at", "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMP"),
            ("conversations", "unread_count_1", "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS unread_count_1 INTEGER DEFAULT 0"),
            ("conversations", "unread_count_2", "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS unread_count_2 INTEGER DEFAULT 0"),
            ("conversations", "pinned_by_users", "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS pinned_by_users TEXT DEFAULT '[]'"),
            ("conversations", "archived_by_users", "ALTER TABLE conversations ADD COLUMN IF NOT EXISTS archived_by_users TEXT DEFAULT '[]'"),
            # messages table 
            ("messages", "delivered_at", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMP"),
            ("messages", "read_at", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS read_at TIMESTAMP"),
            ("messages", "edited_at", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMP"),
            ("messages", "is_edited", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_edited BOOLEAN DEFAULT FALSE"),
            ("messages", "is_deleted_everyone", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_deleted_everyone BOOLEAN DEFAULT FALSE"),
            ("messages", "deleted_by_users", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_by_users TEXT DEFAULT '[]'"),
            ("messages", "reply_to_message_id", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_message_id VARCHAR(100)"),
            ("messages", "client_message_id", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS client_message_id VARCHAR(100)"),
            ("messages", "t0_client_send", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS t0_client_send BIGINT"),
            ("messages", "t1_server_receive", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS t1_server_receive BIGINT"),
            ("messages", "t2_auth_persist", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS t2_auth_persist BIGINT"),
            ("messages", "t3_fanout", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS t3_fanout BIGINT"),
            ("messages", "reactions", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS reactions TEXT DEFAULT '{}'"),
            ("messages", "attachment_file_id", "ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_file_id VARCHAR(100)"),
            # notification_files table 
            ("notification_files", "file_size", "ALTER TABLE notification_files ADD COLUMN IF NOT EXISTS file_size INTEGER"),
            ("notification_files", "entity_type", "ALTER TABLE notification_files ADD COLUMN IF NOT EXISTS entity_type VARCHAR(60)"),
            ("notification_files", "entity_id", "ALTER TABLE notification_files ADD COLUMN IF NOT EXISTS entity_id VARCHAR(100)"),
            ("notification_files", "access_scope", "ALTER TABLE notification_files ADD COLUMN IF NOT EXISTS access_scope VARCHAR(100) DEFAULT 'ALL'"),
            ("notification_files", "allowed_user_ids", "ALTER TABLE notification_files ADD COLUMN IF NOT EXISTS allowed_user_ids TEXT"),
            ("notification_files", "is_deleted", "ALTER TABLE notification_files ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN DEFAULT FALSE"),
            ("notification_files", "expires_at", "ALTER TABLE notification_files ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP"),
            # notification_preferences table 
            ("notification_preferences", "push_enabled", "ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS push_enabled BOOLEAN DEFAULT TRUE"),
            ("notification_preferences", "email_enabled", "ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS email_enabled BOOLEAN DEFAULT TRUE"),
            ("notification_preferences", "categories_json", "ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS categories_json TEXT"),
            # report_cache
            ("report_cache", "filter_hash", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS filter_hash VARCHAR(64)"),
            ("report_cache", "report_type", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS report_type VARCHAR(100)"),
            ("report_cache", "format", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS format VARCHAR(20)"),
            ("report_cache", "filters_json", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS filters_json TEXT"),
            ("report_cache", "user_scope", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS user_scope VARCHAR(100)"),
            ("report_cache", "filename", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS filename VARCHAR(255)"),
            ("report_cache", "mime_type", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS mime_type VARCHAR(100)"),
            ("report_cache", "storage_path", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS storage_path VARCHAR(500)"),
            ("report_cache", "download_url", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS download_url VARCHAR(500)"),
            ("report_cache", "data_version", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS data_version VARCHAR(100)"),
            ("report_cache", "status", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS status VARCHAR(30)"),
            ("report_cache", "generated_at", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS generated_at TIMESTAMP"),
            ("report_cache", "expires_at", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP"),
            ("report_cache", "generation_time_ms", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS generation_time_ms FLOAT"),
            ("report_cache", "file_size_bytes", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS file_size_bytes INTEGER"),
            ("report_cache", "error_message", "ALTER TABLE report_cache ADD COLUMN IF NOT EXISTS error_message TEXT"),
            # weekly_session_snapshots
            ("weekly_session_snapshots", "is_sequence_broken", "ALTER TABLE weekly_session_snapshots ADD COLUMN IF NOT EXISTS is_sequence_broken BOOLEAN DEFAULT FALSE"),
            # admin_audit_logs
            ("admin_audit_logs", "audit_id", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS audit_id VARCHAR(100)"),
            ("admin_audit_logs", "event_timestamp", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS event_timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP"),
            ("admin_audit_logs", "admin_user_id", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS admin_user_id INTEGER"),
            ("admin_audit_logs", "admin_name", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS admin_name VARCHAR(150)"),
            ("admin_audit_logs", "admin_email", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS admin_email VARCHAR(150)"),
            ("admin_audit_logs", "admin_role", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS admin_role VARCHAR(50) DEFAULT 'ADMIN'"),
            ("admin_audit_logs", "access_level", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS access_level VARCHAR(50) DEFAULT 'LEVEL_1'"),
            ("admin_audit_logs", "action", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS action VARCHAR(100)"),
            ("admin_audit_logs", "action_type", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS action_type VARCHAR(50) DEFAULT 'GENERAL'"),
            ("admin_audit_logs", "action_classification", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS action_classification VARCHAR(50) DEFAULT 'SECURITY_ACCESS'"),
            ("admin_audit_logs", "status", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS status VARCHAR(30) DEFAULT 'SUCCESS'"),
            ("admin_audit_logs", "severity", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS severity VARCHAR(30) DEFAULT 'INFO'"),
            ("admin_audit_logs", "target_type", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS target_type VARCHAR(50)"),
            ("admin_audit_logs", "target_id", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS target_id VARCHAR(100)"),
            ("admin_audit_logs", "resource_name", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS resource_name VARCHAR(150)"),
            ("admin_audit_logs", "route", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS route VARCHAR(255)"),
            ("admin_audit_logs", "http_method", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS http_method VARCHAR(10)"),
            ("admin_audit_logs", "ip_address", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS ip_address VARCHAR(50)"),
            ("admin_audit_logs", "client_ip", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS client_ip VARCHAR(50)"),
            ("admin_audit_logs", "ip_version", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS ip_version VARCHAR(10) DEFAULT 'IPv4'"),
            ("admin_audit_logs", "session_id", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS session_id VARCHAR(100)"),
            ("admin_audit_logs", "request_id", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS request_id VARCHAR(100)"),
            ("admin_audit_logs", "correlation_id", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS correlation_id VARCHAR(100)"),
            ("admin_audit_logs", "browser", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS browser VARCHAR(100)"),
            ("admin_audit_logs", "browser_version", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS browser_version VARCHAR(50)"),
            ("admin_audit_logs", "operating_system", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS operating_system VARCHAR(100)"),
            ("admin_audit_logs", "device_type", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS device_type VARCHAR(50)"),
            ("admin_audit_logs", "user_agent_category", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS user_agent_category VARCHAR(100)"),
            ("admin_audit_logs", "user_agent", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS user_agent VARCHAR(500)"),
            ("admin_audit_logs", "authentication_status", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS authentication_status VARCHAR(50) DEFAULT 'AUTHENTICATED'"),
            ("admin_audit_logs", "authorization_result", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS authorization_result VARCHAR(50) DEFAULT 'ALLOWED'"),
            ("admin_audit_logs", "permission_checked", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS permission_checked VARCHAR(100)"),
            ("admin_audit_logs", "risk_level", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS risk_level VARCHAR(30) DEFAULT 'LOW'"),
            ("admin_audit_logs", "denial_reason", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS denial_reason TEXT"),
            ("admin_audit_logs", "request_timestamp", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS request_timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP"),
            ("admin_audit_logs", "response_timestamp", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS response_timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP"),
            ("admin_audit_logs", "response_status", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS response_status INTEGER DEFAULT 200"),
            ("admin_audit_logs", "response_time_ms", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS response_time_ms DOUBLE PRECISION DEFAULT 0.0"),
            ("admin_audit_logs", "trace_id", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS trace_id VARCHAR(100)"),
            ("admin_audit_logs", "event_hash", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS event_hash VARCHAR(100)"),
            ("admin_audit_logs", "previous_event_hash", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS previous_event_hash VARCHAR(100)"),
            ("admin_audit_logs", "integrity_status", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS integrity_status VARCHAR(30) DEFAULT 'VERIFIED'"),
            ("admin_audit_logs", "institution_id", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS institution_id VARCHAR(50) DEFAULT 'NEC'"),
            ("admin_audit_logs", "institution_branding_version", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS institution_branding_version VARCHAR(50) DEFAULT 'v1.0'"),
            ("admin_audit_logs", "institution_logo_reference", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS institution_logo_reference VARCHAR(100) DEFAULT 'nandha_emblem.png'"),
            ("admin_audit_logs", "description", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS description TEXT"),
            ("admin_audit_logs", "metadata_json", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS metadata_json JSONB"),
            ("admin_audit_logs", "created_at", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP"),
            ("admin_audit_logs", "updated_at", "ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP"),
            ("student_risk_profiles", "calculation_version", "ALTER TABLE student_risk_profiles ADD COLUMN IF NOT EXISTS calculation_version INTEGER DEFAULT 1"),
        ]

        for t_name, c_name, migration_sql in pg_migrations:
            # Skip if table exists and column is already present
            if t_name in table_cols_map and c_name in table_cols_map[t_name]:
                continue
            try:
                with engine.begin() as pg_conn:
                    pg_conn.execute(sql_text(migration_sql))
                    print(f"[PG Migration] Added column {c_name} to {t_name}")
            except Exception as _col_err:
                print(f"[PG Migration] Note ({t_name}.{c_name}): {_col_err}")

        # Ensure weekly_verification_records exists in PostgreSQL
        try:
            with engine.begin() as pg_conn:
                pg_conn.execute(sql_text("""
                    CREATE TABLE IF NOT EXISTS weekly_verification_records (
                        id SERIAL PRIMARY KEY,
                        student_id INTEGER NOT NULL REFERENCES students(id),
                        verification_week INTEGER NOT NULL,
                        notification_type VARCHAR(50) NOT NULL,
                        primary_solved INTEGER,
                        secondary_solved INTEGER,
                        status VARCHAR(30),
                        email_dispatched BOOLEAN,
                        timestamp TIMESTAMP,
                        CONSTRAINT uq_weekly_verification_record
                            UNIQUE (student_id, verification_week, notification_type)
                    );
                """))
        except Exception as _wvr_err:
            pass

        # Session Recovery 
        try:
            with engine.begin() as pg_conn:
                pg_conn.execute(sql_text("UPDATE weekly_sessions SET status = 'SCHEDULED' WHERE status = 'FINALIZED' AND id NOT IN (SELECT session_id FROM official_weekly_snapshots)"))
        except Exception as _rec_err:
            pass

        # Fix ALL PostgreSQL primary key auto-increment sequences if out of sync
        try:
            with engine.begin() as pg_conn:
                pg_conn.execute(sql_text("""
                    DO $$
                    DECLARE
                        rec RECORD;
                        max_id BIGINT;
                        seq_name TEXT;
                    BEGIN
                        FOR rec IN 
                            SELECT 
                                tc.table_name, 
                                kcu.column_name
                            FROM information_schema.table_constraints tc
                            JOIN information_schema.key_column_usage kcu 
                                ON tc.constraint_name = kcu.constraint_name
                                AND tc.table_schema = kcu.table_schema
                            WHERE tc.constraint_type = 'PRIMARY KEY'
                              AND tc.table_schema = 'public'
                        LOOP
                            BEGIN
                                seq_name := pg_get_serial_sequence(quote_ident(rec.table_name), rec.column_name);
                                IF seq_name IS NOT NULL THEN
                                    EXECUTE format('SELECT COALESCE(MAX(%I), 0) FROM %I', rec.column_name, rec.table_name) INTO max_id;
                                    IF max_id > 0 THEN
                                        EXECUTE format('SELECT setval(%L, %s, true)', seq_name, max_id);
                                    ELSE
                                        EXECUTE format('SELECT setval(%L, 1, false)', seq_name);
                                    END IF;
                                END IF;
                            EXCEPTION WHEN OTHERS THEN
                                NULL;
                            END;
                        END LOOP;
                    END $$;
                """))
        except Exception as _seq_do_err:
            pass

        # Explicit fallback ensuring all application tables are aligned
        explicit_seq_tables = [
            "departments", "students", "users", "weekly_sessions", "student_contest_participations",
            "lc_topic_stats", "lc_language_stats", "student_stat_snapshots", "student_badges",
            "weekly_public_results", "weekly_virtual_results", "weekly_student_progress",
            "official_weekly_snapshots", "scheduled_job_executions", "faculty_action_audit_logs",
            "faculty_student_assignments", "public_contest_sync_audits", "email_otp_records",
            "email_dispatch_logs", "verification_notifications", "weekly_verification_records",
            "weekly_report_audits", "conversations", "messages", "sync_jobs", "sync_job_items",
            "staff_alerts", "staff_follow_ups", "student_weekly_targets", "report_cache",
            "certificate_records", "admin_sessions", "lc_activity", "lc_submissions",
            "lc_contest_rating_history", "lc_problem_stats", "leetcode_profile_stats"
        ]
        for seq_t in explicit_seq_tables:
            try:
                with engine.begin() as pg_conn:
                    pg_conn.execute(sql_text(f"""
                        SELECT setval(
                            pg_get_serial_sequence('"{seq_t}"', 'id'),
                            GREATEST(COALESCE((SELECT MAX(id) FROM "{seq_t}"), 1), 1),
                            COALESCE((SELECT MAX(id) FROM "{seq_t}"), 0) > 0
                        );
                    """))
            except Exception as _seq_err:
                pass

        print("[PG Migration] PostgreSQL column migrations and sequences applied successfully.")

        # Compound Performance Indexes 
        perf_indexes = [
            "CREATE INDEX IF NOT EXISTS ix_weekly_public_results_session_student ON weekly_public_results (session_id, student_id)",
            "CREATE INDEX IF NOT EXISTS ix_weekly_virtual_results_session_student ON weekly_virtual_results (session_id, student_id)",
            "CREATE INDEX IF NOT EXISTS ix_weekly_student_progress_student_week ON weekly_student_progress (student_id, week_number)",
            "CREATE INDEX IF NOT EXISTS ix_students_active_dept ON students (is_active, department_id)",
            "CREATE INDEX IF NOT EXISTS ix_messages_conv_created ON messages (conversation_id, created_at)",
            "CREATE INDEX IF NOT EXISTS ix_messages_unread_status ON messages (conversation_id, receiver_id, status)",
            "CREATE INDEX IF NOT EXISTS ix_messages_message_id ON messages (message_id)",
            "CREATE INDEX IF NOT EXISTS ix_conversations_conversation_id ON conversations (conversation_id)",
            "CREATE INDEX IF NOT EXISTS ix_student_stat_snapshots_student_captured ON student_stat_snapshots (student_id, captured_at)",
        ]
        for idx_sql in perf_indexes:
            try:
                with engine.begin() as pg_conn:
                    pg_conn.execute(sql_text(idx_sql))
                print(f"[PG Migration] Index applied: {idx_sql.split('ON ')[1].split(' ')[0]}")
            except Exception as _idx_err:
                print(f"[PG Migration] Index note: {_idx_err}")
        return  # Skip SQLite-only section below



    db_paths = [
        os.path.join(os.path.dirname(__file__), "..", "data", "leetcode_tracker.db"),
        os.path.join(os.path.dirname(__file__), "..", "leetcode_tracker.db")
    ]
    for db_path in db_paths:
        if not os.path.exists(db_path):
            continue
        conn = sqlite3.connect(db_path)
        cursor = conn.cursor()

        # Ensure all admin_audit_logs columns exist in SQLite
        try:
            cursor.execute("PRAGMA table_info(admin_audit_logs)")
            aal_cols = {info[1] for info in cursor.fetchall()}
            if aal_cols:
                aal_migrations = [
                    ("audit_id", "ALTER TABLE admin_audit_logs ADD COLUMN audit_id VARCHAR(100)"),
                    ("event_timestamp", "ALTER TABLE admin_audit_logs ADD COLUMN event_timestamp DATETIME DEFAULT CURRENT_TIMESTAMP"),
                    ("admin_user_id", "ALTER TABLE admin_audit_logs ADD COLUMN admin_user_id INTEGER"),
                    ("admin_name", "ALTER TABLE admin_audit_logs ADD COLUMN admin_name VARCHAR(150)"),
                    ("admin_email", "ALTER TABLE admin_audit_logs ADD COLUMN admin_email VARCHAR(150)"),
                    ("admin_role", "ALTER TABLE admin_audit_logs ADD COLUMN admin_role VARCHAR(50) DEFAULT 'ADMIN'"),
                    ("access_level", "ALTER TABLE admin_audit_logs ADD COLUMN access_level VARCHAR(50) DEFAULT 'LEVEL_1'"),
                    ("action", "ALTER TABLE admin_audit_logs ADD COLUMN action VARCHAR(100)"),
                    ("action_type", "ALTER TABLE admin_audit_logs ADD COLUMN action_type VARCHAR(50) DEFAULT 'GENERAL'"),
                    ("action_classification", "ALTER TABLE admin_audit_logs ADD COLUMN action_classification VARCHAR(50) DEFAULT 'SECURITY_ACCESS'"),
                    ("status", "ALTER TABLE admin_audit_logs ADD COLUMN status VARCHAR(30) DEFAULT 'SUCCESS'"),
                    ("severity", "ALTER TABLE admin_audit_logs ADD COLUMN severity VARCHAR(30) DEFAULT 'INFO'"),
                    ("target_type", "ALTER TABLE admin_audit_logs ADD COLUMN target_type VARCHAR(50)"),
                    ("target_id", "ALTER TABLE admin_audit_logs ADD COLUMN target_id VARCHAR(100)"),
                    ("resource_name", "ALTER TABLE admin_audit_logs ADD COLUMN resource_name VARCHAR(150)"),
                    ("route", "ALTER TABLE admin_audit_logs ADD COLUMN route VARCHAR(255)"),
                    ("http_method", "ALTER TABLE admin_audit_logs ADD COLUMN http_method VARCHAR(10)"),
                    ("ip_address", "ALTER TABLE admin_audit_logs ADD COLUMN ip_address VARCHAR(50)"),
                    ("client_ip", "ALTER TABLE admin_audit_logs ADD COLUMN client_ip VARCHAR(50)"),
                    ("ip_version", "ALTER TABLE admin_audit_logs ADD COLUMN ip_version VARCHAR(10) DEFAULT 'IPv4'"),
                    ("session_id", "ALTER TABLE admin_audit_logs ADD COLUMN session_id VARCHAR(100)"),
                    ("request_id", "ALTER TABLE admin_audit_logs ADD COLUMN request_id VARCHAR(100)"),
                    ("correlation_id", "ALTER TABLE admin_audit_logs ADD COLUMN correlation_id VARCHAR(100)"),
                    ("browser", "ALTER TABLE admin_audit_logs ADD COLUMN browser VARCHAR(100)"),
                    ("browser_version", "ALTER TABLE admin_audit_logs ADD COLUMN browser_version VARCHAR(50)"),
                    ("operating_system", "ALTER TABLE admin_audit_logs ADD COLUMN operating_system VARCHAR(100)"),
                    ("device_type", "ALTER TABLE admin_audit_logs ADD COLUMN device_type VARCHAR(50)"),
                    ("user_agent_category", "ALTER TABLE admin_audit_logs ADD COLUMN user_agent_category VARCHAR(100)"),
                    ("user_agent", "ALTER TABLE admin_audit_logs ADD COLUMN user_agent VARCHAR(500)"),
                    ("authentication_status", "ALTER TABLE admin_audit_logs ADD COLUMN authentication_status VARCHAR(50) DEFAULT 'AUTHENTICATED'"),
                    ("authorization_result", "ALTER TABLE admin_audit_logs ADD COLUMN authorization_result VARCHAR(50) DEFAULT 'ALLOWED'"),
                    ("permission_checked", "ALTER TABLE admin_audit_logs ADD COLUMN permission_checked VARCHAR(100)"),
                    ("risk_level", "ALTER TABLE admin_audit_logs ADD COLUMN risk_level VARCHAR(30) DEFAULT 'LOW'"),
                    ("denial_reason", "ALTER TABLE admin_audit_logs ADD COLUMN denial_reason TEXT"),
                    ("request_timestamp", "ALTER TABLE admin_audit_logs ADD COLUMN request_timestamp DATETIME DEFAULT CURRENT_TIMESTAMP"),
                    ("response_timestamp", "ALTER TABLE admin_audit_logs ADD COLUMN response_timestamp DATETIME DEFAULT CURRENT_TIMESTAMP"),
                    ("response_status", "ALTER TABLE admin_audit_logs ADD COLUMN response_status INTEGER DEFAULT 200"),
                    ("response_time_ms", "ALTER TABLE admin_audit_logs ADD COLUMN response_time_ms REAL DEFAULT 0.0"),
                    ("trace_id", "ALTER TABLE admin_audit_logs ADD COLUMN trace_id VARCHAR(100)"),
                    ("event_hash", "ALTER TABLE admin_audit_logs ADD COLUMN event_hash VARCHAR(100)"),
                    ("previous_event_hash", "ALTER TABLE admin_audit_logs ADD COLUMN previous_event_hash VARCHAR(100)"),
                    ("integrity_status", "ALTER TABLE admin_audit_logs ADD COLUMN integrity_status VARCHAR(30) DEFAULT 'VERIFIED'"),
                    ("institution_id", "ALTER TABLE admin_audit_logs ADD COLUMN institution_id VARCHAR(50) DEFAULT 'NEC'"),
                    ("institution_branding_version", "ALTER TABLE admin_audit_logs ADD COLUMN institution_branding_version VARCHAR(50) DEFAULT 'v1.0'"),
                    ("institution_logo_reference", "ALTER TABLE admin_audit_logs ADD COLUMN institution_logo_reference VARCHAR(100) DEFAULT 'nandha_emblem.png'"),
                    ("description", "ALTER TABLE admin_audit_logs ADD COLUMN description TEXT"),
                    ("metadata_json", "ALTER TABLE admin_audit_logs ADD COLUMN metadata_json JSON"),
                    ("created_at", "ALTER TABLE admin_audit_logs ADD COLUMN created_at DATETIME DEFAULT CURRENT_TIMESTAMP"),
                    ("updated_at", "ALTER TABLE admin_audit_logs ADD COLUMN updated_at DATETIME DEFAULT CURRENT_TIMESTAMP"),
                ]
                for cname, csql in aal_migrations:
                    if cname not in aal_cols:
                        try:
                            cursor.execute(csql)
                            conn.commit()
                            print(f"[DB Migration] Added column {cname} to admin_audit_logs table in SQLite.")
                        except Exception as e:
                            print(f"[DB Migration] admin_audit_logs column {cname} note: {e}")
        except Exception as e:
            print(f"[DB Migration] admin_audit_logs table migration note: {e}")

        # Ensure all users columns exist in SQLite
        try:
            cursor.execute("PRAGMA table_info(users)")
            user_cols = {info[1] for info in cursor.fetchall()}
            if user_cols:
                user_migrations_sqlite = [
                    ("full_name", "ALTER TABLE users ADD COLUMN full_name VARCHAR(150)"),
                    ("designation", "ALTER TABLE users ADD COLUMN designation VARCHAR(100)"),
                    ("institutional_id", "ALTER TABLE users ADD COLUMN institutional_id VARCHAR(50)"),
                    ("phone_number", "ALTER TABLE users ADD COLUMN phone_number VARCHAR(30)"),
                    ("whatsapp_verified", "ALTER TABLE users ADD COLUMN whatsapp_verified BOOLEAN DEFAULT 0"),
                    ("date_of_birth", "ALTER TABLE users ADD COLUMN date_of_birth DATE"),
                    ("profile_photo", "ALTER TABLE users ADD COLUMN profile_photo TEXT"),
                    ("department_id", "ALTER TABLE users ADD COLUMN department_id INTEGER"),
                    ("section_id", "ALTER TABLE users ADD COLUMN section_id INTEGER"),
                    ("academic_year", "ALTER TABLE users ADD COLUMN academic_year VARCHAR(20)"),
                    ("mentoring_role", "ALTER TABLE users ADD COLUMN mentoring_role VARCHAR(50)"),
                    ("require_password_change", "ALTER TABLE users ADD COLUMN require_password_change BOOLEAN DEFAULT 0"),
                    ("is_active", "ALTER TABLE users ADD COLUMN is_active BOOLEAN DEFAULT 1"),
                    ("last_login", "ALTER TABLE users ADD COLUMN last_login DATETIME"),
                    ("last_login_ip", "ALTER TABLE users ADD COLUMN last_login_ip VARCHAR(50)"),
                    ("last_login_device", "ALTER TABLE users ADD COLUMN last_login_device VARCHAR(255)"),
                    ("last_activity", "ALTER TABLE users ADD COLUMN last_activity DATETIME"),
                    ("totp_secret", "ALTER TABLE users ADD COLUMN totp_secret VARCHAR(100)"),
                    ("is_2fa_enabled", "ALTER TABLE users ADD COLUMN is_2fa_enabled BOOLEAN DEFAULT 0"),
                    ("created_at", "ALTER TABLE users ADD COLUMN created_at DATETIME"),
                    ("reporting_manager_id", "ALTER TABLE users ADD COLUMN reporting_manager_id INTEGER"),
                ]
                for cname, csql in user_migrations_sqlite:
                    if cname not in user_cols:
                        try:
                            cursor.execute(csql)
                            conn.commit()
                            print(f"[DB Migration] Added column {cname} to users table in SQLite ({db_path}).")
                        except Exception as _uerr:
                            print(f"[DB Migration] users column {cname} note: {_uerr}")
        except Exception as _user_col_err:
            print(f"[DB Migration] users table migration note: {_user_col_err}")

        # Migrate official_weekly_snapshots if unique constraint exists
        try:
            cursor.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='official_weekly_snapshots'")
            row = cursor.fetchone()
            if row and ("UNIQUE (session_id)" in row[0] or "UNIQUE(session_id)" in row[0] or "session_id INTEGER UNIQUE" in row[0]):
                cursor.execute("ALTER TABLE official_weekly_snapshots RENAME TO official_weekly_snapshots_old")
                cursor.execute("""
                CREATE TABLE official_weekly_snapshots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id INTEGER NOT NULL,
                    contest_id VARCHAR(100) NOT NULL,
                    contest_name VARCHAR(150) NOT NULL,
                    contest_date VARCHAR(20) NOT NULL,
                    finalized_at DATETIME,
                    dataset JSON NOT NULL,
                    dataset_hash VARCHAR(100) NOT NULL,
                    student_count INTEGER DEFAULT 273,
                    error_count INTEGER DEFAULT 0,
                    is_superseded BOOLEAN DEFAULT 0,
                    superseded_by_id INTEGER,
                    FOREIGN KEY(session_id) REFERENCES weekly_sessions (id)
                )
                """)
                cursor.execute("CREATE INDEX IF NOT EXISTS idx_official_weekly_snapshots_session_id ON official_weekly_snapshots (session_id)")
                cursor.execute("""
                INSERT INTO official_weekly_snapshots (id, session_id, contest_id, contest_name, contest_date, finalized_at, dataset, dataset_hash, student_count, error_count, is_superseded, superseded_by_id)
                SELECT id, session_id, contest_id, contest_name, contest_date, finalized_at, dataset, dataset_hash, student_count, error_count, 0, NULL
                FROM official_weekly_snapshots_old
                """)
                cursor.execute("DROP TABLE official_weekly_snapshots_old")
                conn.commit()
                print("[DB Migration] Rebuilt official_weekly_snapshots without unique constraint for versioning.")
        except Exception as _snap_err:
            print(f"[DB Migration] Snapshot migration note: {_snap_err}")

        # Ensure public_contest_sync_audits columns exist
        try:
            cursor.execute("PRAGMA table_info(public_contest_sync_audits)")
            cols = [info[1] for info in cursor.fetchall()]
            if "dataset_version" not in cols:
                cursor.execute("ALTER TABLE public_contest_sync_audits ADD COLUMN dataset_version INTEGER DEFAULT 1")
            if "publish_status" not in cols:
                cursor.execute("ALTER TABLE public_contest_sync_audits ADD COLUMN publish_status VARCHAR(50) DEFAULT 'PUBLISHED'")
            if "failure_reason" not in cols:
                cursor.execute("ALTER TABLE public_contest_sync_audits ADD COLUMN failure_reason TEXT")
            conn.commit()
        except Exception as _audit_col_err:
            print(f"[DB Migration] public_contest_sync_audits column migration note: {_audit_col_err}")

        # Register Database-level Snapshot Immutability Trigger
        try:
            cursor.execute("""
            CREATE TRIGGER IF NOT EXISTS trg_prevent_snapshot_mutation
            BEFORE UPDATE OF dataset, dataset_hash, student_count, error_count ON official_weekly_snapshots
            FOR EACH ROW
            WHEN OLD.dataset_hash IS NOT NULL AND NEW.is_superseded = OLD.is_superseded AND NEW.superseded_by_id IS OLD.superseded_by_id
            BEGIN
                SELECT RAISE(ABORT, 'SNAPSHOT_IMMUTABLE: Finalized snapshot cannot be modified in-place. Use snapshot_supersedes() instead.');
            END;
            """)
            conn.commit()
            print("[DB Migration] Registered SQLite snapshot immutability trigger in migrate_db.py.")
        except Exception as _trg_e:
            print(f"[DB Migration] Trigger note: {_trg_e}")

        try:
            cursor.execute("ALTER TABLE email_otp_records ADD COLUMN request_ip_hash VARCHAR(128);")
        except Exception:
            pass  # Already exists

        # Ensure departments table has is_active in SQLite
        try:
            cursor.execute("PRAGMA table_info(departments)")
            dept_cols = [info[1] for info in cursor.fetchall()]
            if "is_active" not in dept_cols:
                cursor.execute("ALTER TABLE departments ADD COLUMN is_active BOOLEAN DEFAULT 1")
                conn.commit()
                print("[DB Migration] Added is_active column to departments table in SQLite.")
        except Exception as _dept_col_err:
            print(f"[DB Migration] departments is_active migration note: {_dept_col_err}")

        # Ensure students table has people_id column in SQLite
        try:
            cursor.execute("PRAGMA table_info(students)")
            stud_cols = [info[1] for info in cursor.fetchall()]
            if "people_id" not in stud_cols:
                cursor.execute("ALTER TABLE students ADD COLUMN people_id VARCHAR(50)")
                conn.commit()
                print("[DB Migration] Added people_id column to students table in SQLite.")
        except Exception as _stud_col_err:
            print(f"[DB Migration] students people_id migration note: {_stud_col_err}")

        # Ensure scheduled_job_executions table has error_message, last_error, next_run in SQLite
        try:
            cursor.execute("PRAGMA table_info(scheduled_job_executions)")
            job_cols = [info[1] for info in cursor.fetchall()]
            if "error_message" not in job_cols:
                cursor.execute("ALTER TABLE scheduled_job_executions ADD COLUMN error_message TEXT")
            if "last_error" not in job_cols:
                cursor.execute("ALTER TABLE scheduled_job_executions ADD COLUMN last_error TEXT")
            if "next_run" not in job_cols:
                cursor.execute("ALTER TABLE scheduled_job_executions ADD COLUMN next_run TIMESTAMP")
            conn.commit()
            print("[DB Migration] Added missing columns to scheduled_job_executions table in SQLite.")
        except Exception as _job_col_err:
            print(f"[DB Migration] scheduled_job_executions column migration note: {_job_col_err}")

        # Ensure student_stat_snapshots table has all columns in SQLite
        try:
            cursor.execute("PRAGMA table_info(student_stat_snapshots)")
            snap_cols = {info[1] for info in cursor.fetchall()}
            if snap_cols:
                snap_migrations = [
                    ("contest_global_ranking", "ALTER TABLE student_stat_snapshots ADD COLUMN contest_global_ranking INTEGER"),
                    ("delta_total", "ALTER TABLE student_stat_snapshots ADD COLUMN delta_total INTEGER DEFAULT 0"),
                    ("delta_easy", "ALTER TABLE student_stat_snapshots ADD COLUMN delta_easy INTEGER DEFAULT 0"),
                    ("delta_medium", "ALTER TABLE student_stat_snapshots ADD COLUMN delta_medium INTEGER DEFAULT 0"),
                    ("delta_hard", "ALTER TABLE student_stat_snapshots ADD COLUMN delta_hard INTEGER DEFAULT 0"),
                    ("delta_rating", "ALTER TABLE student_stat_snapshots ADD COLUMN delta_rating REAL DEFAULT 0.0"),
                    ("sync_run_id", "ALTER TABLE student_stat_snapshots ADD COLUMN sync_run_id VARCHAR(100)"),
                    ("source", "ALTER TABLE student_stat_snapshots ADD COLUMN source VARCHAR(50) DEFAULT 'sync'"),
                    ("is_verified", "ALTER TABLE student_stat_snapshots ADD COLUMN is_verified BOOLEAN DEFAULT 1"),
                ]
                for scname, scsql in snap_migrations:
                    if scname not in snap_cols:
                        try:
                            cursor.execute(scsql)
                            conn.commit()
                            print(f"[DB Migration] Added column {scname} to student_stat_snapshots in SQLite.")
                        except Exception as e:
                            pass
        except Exception as _snap_err:
            pass

        columns_to_add = [
            ("recent_contest_name",  "VARCHAR(150)"),
            ("recent_contest_score", "VARCHAR(20)"),
            ("last_successful_sync", "DATETIME"),
            ("fetch_duration",       "FLOAT"),
            ("sync_status",          "VARCHAR(20) DEFAULT 'not_started'"),
            ("source",               "VARCHAR(100)"),
            ("last_verified_at",     "DATETIME"),
            ("error_message",        "TEXT"),
            ("public_profile_ranking", "INTEGER"),
            ("validation_status",    "VARCHAR(50)"),
            ("error_code",           "VARCHAR(50)"),
            ("last_attempt_at",      "DATETIME"),
            ("retry_count",          "INTEGER DEFAULT 0"),
            ("active_days",          "INTEGER"),
            ("max_streak",           "INTEGER"),
            ("recent_accepted",      "INTEGER"),
            ("source_total_solved",  "INTEGER"),
            ("derived_total_solved", "INTEGER"),
            ("contest_sync_status",  "VARCHAR(50)"),
            ("contest_last_verified_at", "DATETIME"),
        ]
        for col_name, col_type in columns_to_add:
            try:
                cursor.execute(f"ALTER TABLE leetcode_profile_stats ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to leetcode_profile_stats.")
            except Exception:
                pass  # Column already exists — safe to ignore

        snapshot_cols_to_add = [
            ("contest_global_ranking", "INTEGER"),
        ]
        for col_name, col_type in snapshot_cols_to_add:
            try:
                cursor.execute(f"ALTER TABLE student_stat_snapshots ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to student_stat_snapshots.")
            except Exception:
                pass
            try:
                cursor.execute(f"ALTER TABLE leetcode_profile_stats ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to leetcode_profile_stats.")
            except Exception:
                pass  # Column already exists — safe to ignore

        session_cols = [
            ("academic_year",        "VARCHAR(20) DEFAULT '2026-27'"),
            ("week_number",          "INTEGER"),
            ("session_code",         "VARCHAR(50)"),
            ("session_date",         "VARCHAR(20)"),
            ("contest_id",           "VARCHAR(100)"),
            ("contest_name",         "VARCHAR(200)"),
            ("start_time",           "VARCHAR(20) DEFAULT '08:00'"),
            ("end_time",             "VARCHAR(20) DEFAULT '09:30'"),
            ("status",               "VARCHAR(30) DEFAULT 'SCHEDULED'"),
            ("baseline_snapshot_id",  "VARCHAR(100)"),
            ("final_snapshot_id",     "VARCHAR(100)"),
            ("total_students",        "INTEGER DEFAULT 273"),
            ("official_participants", "INTEGER DEFAULT 0"),
            ("virtual_participants",  "INTEGER DEFAULT 0"),
            ("not_participated",      "INTEGER DEFAULT 0"),
            ("failed_verification",   "INTEGER DEFAULT 0"),
            ("dataset_hash",          "VARCHAR(64)"),
            ("created_at",            "DATETIME"),
            ("completed_at",          "DATETIME"),
            ("finalized_at",          "DATETIME"),
        ]
        for col_name, col_type in session_cols:
            try:
                cursor.execute(f"ALTER TABLE weekly_sessions ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to weekly_sessions.")
            except Exception:
                pass

        hod_cols = [
            ("academic_year", "VARCHAR(20) DEFAULT '2026-27'"),
            ("status",        "VARCHAR(30) DEFAULT 'READY'"),
            ("created_by",    "VARCHAR(100) DEFAULT 'HOD / System'"),
            ("verified_at",   "DATETIME"),
        ]
        for col_name, col_type in hod_cols:
            try:
                cursor.execute(f"ALTER TABLE hod_snapshots ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to hod_snapshots.")
            except Exception:
                pass

        messages_cols2 = [
            ("client_message_id", "VARCHAR(100)"),
            ("t0_client_send", "BIGINT"),
            ("t1_server_receive", "BIGINT"),
            ("t2_auth_persist", "BIGINT"),
            ("t3_fanout", "BIGINT")
        ]
        for col_name, col_type in messages_cols2:
            try:
                cursor.execute(f"ALTER TABLE messages ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to messages.")
            except Exception:
                pass

        conv_cols = [
            ("pinned_by_users", "TEXT DEFAULT '[]'"),
            ("archived_by_users", "TEXT DEFAULT '[]'"),
            ("unread_count_1", "INTEGER DEFAULT 0"),
            ("unread_count_2", "INTEGER DEFAULT 0"),
            ("last_message_preview", "VARCHAR(255)"),
            ("last_message_at", "DATETIME"),
        ]
        for col_name, col_type in conv_cols:
            try:
                cursor.execute(f"ALTER TABLE conversations ADD COLUMN {col_name} {col_type};")
            except Exception:
                pass

        # Auto-create email tables if missing
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS report_email_recipients (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name VARCHAR(150) NOT NULL,
                email VARCHAR(150) UNIQUE NOT NULL,
                role VARCHAR(50) DEFAULT 'HOD',
                department VARCHAR(50),
                is_active BOOLEAN DEFAULT 1,
                receive_weekly_reports BOOLEAN DEFAULT 1,
                receive_hod_reports BOOLEAN DEFAULT 1,
                receive_error_reports BOOLEAN DEFAULT 1,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
        """)

        cert_cols = [
            ("document_type", "VARCHAR(64) DEFAULT 'CERTIFICATE_OF_EXCELLENCE'"),
            ("contest_id",    "VARCHAR(64)"),
            ("sha_hash",      "VARCHAR(128)"),
        ]
        for col_name, col_type in cert_cols:
            try:
                cursor.execute(f"ALTER TABLE certificate_records ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to certificate_records.")
            except Exception:
                pass

        public_res_cols = [
            ("state", "VARCHAR(30) DEFAULT 'PENDING'"),
            ("previous_state", "VARCHAR(30)"),
            ("state_changed_at", "DATETIME"),
            ("last_error_code", "VARCHAR(50)"),
            ("evidence_json", "TEXT"),
            ("record_hash", "VARCHAR(128)"),
        ]
        for col_name, col_type in public_res_cols:
            try:
                cursor.execute(f"ALTER TABLE weekly_public_results ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to weekly_public_results.")
            except Exception:
                pass

        virtual_res_cols = [
            ("state", "VARCHAR(30) DEFAULT 'VALIDATED'"),
            ("evidence_json", "TEXT"),
            ("record_hash", "VARCHAR(128)"),
        ]
        for col_name, col_type in virtual_res_cols:
            try:
                cursor.execute(f"ALTER TABLE weekly_virtual_results ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to weekly_virtual_results.")
            except Exception:
                pass

        snapshot_cols = [
            ("session_data_hash", "VARCHAR(128)"),
            ("reconciliation_summary", "TEXT"),
            ("snapshot_version", "INTEGER DEFAULT 1"),
        ]
        for col_name, col_type in snapshot_cols:
            try:
                cursor.execute(f"ALTER TABLE official_weekly_snapshots ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to official_weekly_snapshots.")
            except Exception:
                pass

        session_cols = [
            ("session_data_hash", "VARCHAR(128)"),
            ("reconciliation_summary", "TEXT"),
        ]
        for col_name, col_type in session_cols:
            try:
                cursor.execute(f"ALTER TABLE weekly_sessions ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to weekly_sessions.")
            except Exception:
                pass

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS student_contest_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                student_id INTEGER NOT NULL,
                contest_name VARCHAR(100),
                contest_number INTEGER,
                contest_date VARCHAR(30),
                questions_solved INTEGER DEFAULT 0,
                questions_total INTEGER DEFAULT 4,
                contest_rank INTEGER,
                contest_rating REAL,
                top_percentage REAL,
                attended BOOLEAN DEFAULT 1,
                status VARCHAR(30) DEFAULT 'VERIFIED',
                error_message TEXT,
                captured_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (student_id) REFERENCES students (id)
            );
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS email_dispatch_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email_id VARCHAR(100) UNIQUE NOT NULL,
                report_id VARCHAR(100),
                session_id INTEGER,
                idempotency_key VARCHAR(255) NOT NULL,
                recipient VARCHAR(150) NOT NULL,
                role VARCHAR(50) DEFAULT 'HOD',
                subject VARCHAR(255) NOT NULL,
                status VARCHAR(30) DEFAULT 'QUEUED',
                attachment_count INTEGER DEFAULT 0,
                total_attachment_bytes INTEGER DEFAULT 0,
                error_message TEXT,
                retry_count INTEGER DEFAULT 0,
                sent_at DATETIME,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
        """)

        # report_cache columns
        report_cache_cols = [
            ("filter_hash", "VARCHAR(64)"),
            ("report_type", "VARCHAR(100)"),
            ("format", "VARCHAR(20)"),
            ("filters_json", "TEXT"),
            ("user_scope", "VARCHAR(100)"),
            ("filename", "VARCHAR(255)"),
            ("mime_type", "VARCHAR(100)"),
            ("storage_path", "VARCHAR(500)"),
            ("download_url", "VARCHAR(500)"),
            ("data_version", "VARCHAR(100)"),
            ("status", "VARCHAR(30)"),
            ("generated_at", "DATETIME"),
            ("expires_at", "DATETIME"),
            ("generation_time_ms", "FLOAT"),
            ("file_size_bytes", "INTEGER"),
            ("error_message", "TEXT"),
        ]
        for col_name, col_type in report_cache_cols:
            try:
                cursor.execute(f"ALTER TABLE report_cache ADD COLUMN {col_name} {col_type};")
                print(f"Added column '{col_name}' to report_cache.")
            except Exception:
                pass

        # contest_participations: source_username audit trail column
        try:
            cursor.execute("ALTER TABLE contest_participations ADD COLUMN source_username VARCHAR(100);")
            print("Added column 'source_username' to contest_participations.")
        except Exception:
            pass  # Column already exists — safe to ignore

        conn.commit()
        conn.close()
        print("Database migration complete.")

    else:
        print("Using SQLite (or non-Postgres DB). Applying SQLite-compatible migrations...")
        try:
            conn = sqlite3.connect("./data/leetcode_tracker.db")
            cursor = conn.cursor()
            
            # Users table new columns
            user_cols = [
                ("institutional_id", "VARCHAR(50)"),
                ("designation", "VARCHAR(100)"),
                ("full_name", "VARCHAR(150)"),
                ("profile_photo", "TEXT"),
                ("require_password_change", "BOOLEAN DEFAULT 0"),
                ("last_login", "DATETIME"),
                ("last_login_ip", "VARCHAR(50)"),
                ("last_login_device", "VARCHAR(255)"),
                ("last_activity", "DATETIME"),
                ("totp_secret", "VARCHAR(100)"),
                ("is_2fa_enabled", "BOOLEAN DEFAULT 0"),
                ("webauthn_challenge", "VARCHAR(255)")
            ]
            
            for col_name, col_type in user_cols:
                try:
                    cursor.execute(f"ALTER TABLE users ADD COLUMN {col_name} {col_type};")
                    print(f"Added '{col_name}' to users in SQLite.")
                except Exception:
                    pass
            
            conn.commit()
            conn.close()
            print("SQLite migrations complete.")
        except Exception as e:
            print(f"SQLite migration failed: {e}")

    # Universal Roman Numeral Academic Year Normalization (PostgreSQL & SQLite)
    try:
        from backend.config.report_config import coerce_year_roman
        from backend.database import SessionLocal
        from sqlalchemy import text as sa_text
        session = SessionLocal()
        try:
            updated_students = 0
            for st_id, yr_val, reg_val in session.execute(sa_text("SELECT id, year_level, reg_no FROM students")).fetchall():
                roman = coerce_year_roman(yr_val, reg_val, default=None)
                if roman and roman != (str(yr_val).strip() if yr_val is not None else ""):
                    session.execute(
                        sa_text("UPDATE students SET year_level = :roman WHERE id = :id"),
                        {"roman": roman, "id": st_id},
                    )
                    updated_students += 1

            updated_sections = 0
            for sec_id, yr_val in session.execute(sa_text("SELECT id, year_level FROM sections")).fetchall():
                roman = coerce_year_roman(yr_val, default=None)
                if roman and roman != (str(yr_val).strip() if yr_val is not None else ""):
                    session.execute(
                        sa_text("UPDATE sections SET year_level = :roman WHERE id = :id"),
                        {"roman": roman, "id": sec_id},
                    )
                    updated_sections += 1

            if updated_students or updated_sections:
                session.commit()
                print(
                    f"[DB Migration] Normalized year_level to Roman numerals: "
                    f"{updated_students} students, {updated_sections} sections updated."
                )

            # One-time cleanup of legacy seeded placeholder sections ('A' / 'NEC')
            # so students show Section ONLY when explicitly imported via Excel or assigned.
            from backend.models import AdminSettingsModel
            cleared_placeholders = session.execute(
                sa_text(
                    "UPDATE students SET section_id = NULL "
                    "WHERE section_id IN (SELECT id FROM sections WHERE UPPER(TRIM(name)) IN ('NEC','NCT','N/A','NA','NONE','NULL','-','—'))"
                )
            ).rowcount or 0

            mig_flag = session.query(AdminSettingsModel).filter(
                AdminSettingsModel.key == "MIGRATION_CLEAR_LEGACY_SEEDED_SECTIONS_V1"
            ).first()
            cleared_legacy = 0
            if not mig_flag or str(mig_flag.value or "").lower() != "done":
                cleared_legacy = session.execute(
                    sa_text(
                        "UPDATE students SET section_id = NULL "
                        "WHERE section_id IN (SELECT id FROM sections WHERE UPPER(TRIM(name)) IN ('A','NEC','NCT'))"
                    )
                ).rowcount or 0
                if not mig_flag:
                    session.add(AdminSettingsModel(key="MIGRATION_CLEAR_LEGACY_SEEDED_SECTIONS_V1", value="done"))
                else:
                    mig_flag.value = "done"

            if cleared_placeholders or cleared_legacy or not mig_flag:
                session.commit()
                print(
                    f"[DB Migration] Cleared legacy/placeholder student sections: "
                    f"{cleared_placeholders} placeholder, {cleared_legacy} legacy-seeded."
                )
        finally:
            session.close()
    except Exception as norm_err:
        print(f"Year-level Roman normalization migration skipped/warning: {norm_err}")


if __name__ == "__main__":
    run_db_migrations()

