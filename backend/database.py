import os
import sqlalchemy
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base
from backend.config import settings

# Ensure data directory exists
is_vercel = os.environ.get("VERCEL") == "1" or os.environ.get("VERCEL_ENV")
if is_vercel:
    DATA_DIR = "/tmp/data"
else:
    DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data")

try:
    os.makedirs(DATA_DIR, exist_ok=True)
except Exception:
    DATA_DIR = "/tmp"

# Replace relative path if sqlite or handle Render postgres:// connection strings
raw_db_url = os.environ.get("DATABASE_URL")
db_url = raw_db_url.strip() if raw_db_url and raw_db_url.strip() else (settings.DATABASE_URL or "sqlite:///./data/leetcode_tracker.db")

env_is_prod = (getattr(settings, "ENVIRONMENT", "") or os.environ.get("ENVIRONMENT", "")).strip().lower() == "production"
allow_sqlite_prod = os.environ.get("ALLOW_SQLITE_PROD", "false").lower() in ("true", "1")

def validate_database_target(database_url: str, is_production: bool, allow_sqlite: bool) -> None:
    is_postgres = database_url.startswith(("postgresql://", "postgres://", "postgresql+"))
    if is_production and not allow_sqlite and not is_postgres:
        raise RuntimeError("Production requires PostgreSQL; SQLite fallback is disabled.")


validate_database_target(db_url, env_is_prod, allow_sqlite_prod)

if db_url.startswith("postgres://"):
    db_url = db_url.replace("postgres://", "postgresql+psycopg2://", 1)
elif db_url.startswith("postgresql://") and not db_url.startswith("postgresql+"):
    db_url = db_url.replace("postgresql://", "postgresql+psycopg2://", 1)
elif is_vercel:
    db_url = "sqlite:////tmp/leetcode_tracker.db"
elif db_url.startswith("sqlite:///./"):
    db_path = os.path.join(os.path.dirname(os.path.dirname(__file__)), db_url.replace("sqlite:///./", ""))
    try:
        os.makedirs(os.path.dirname(db_path), exist_ok=True)
    except Exception:
        pass
    db_url = f"sqlite:///{db_path}"

from sqlalchemy.pool import NullPool, QueuePool

engine_kwargs = {}
if "postgresql" in db_url or "postgres" in db_url:
    pg_connect_args = {
        "connect_timeout": int(os.environ.get("DB_CONNECT_TIMEOUT", 15)),   # 15s connect timeout for cloud environments
        "keepalives": 1,
        "keepalives_idle": int(os.environ.get("DB_KEEPALIVES_IDLE", 30)),   # Probe after 30s idle to keep cloud proxies active
        "keepalives_interval": int(os.environ.get("DB_KEEPALIVES_INTERVAL", 10)), # Send probes every 10 seconds
        "keepalives_count": int(os.environ.get("DB_KEEPALIVES_COUNT", 5)),
        "sslmode": os.environ.get(
            "DB_SSLMODE",
            "prefer" if any(h in db_url for h in ("@postgres:", "@localhost", "@127.0.0.1")) else "require",
        ),
    }

    use_nullpool = (
        os.environ.get("USE_NULLPOOL", "").lower() in ("true", "1", "yes")
        or ":6543" in db_url  # Standard PgBouncer transaction pooling port
    )

    if use_nullpool:
        engine_kwargs.update({
            "poolclass": NullPool,
            "connect_args": pg_connect_args,
        })
    else:
        worker_setting = os.environ.get("WEB_CONCURRENCY")
        worker_count = int(worker_setting) if worker_setting else max(1, (os.cpu_count() or 1) * 2)
        pool_budget = int(os.environ.get("DB_POOL_BUDGET", "400"))
        raw_pool_size = int(os.environ.get("DB_POOL_SIZE", "25"))
        raw_max_overflow = int(os.environ.get("DB_MAX_OVERFLOW", "20"))
        if worker_count < 1 or pool_budget < worker_count or raw_pool_size < 1 or raw_max_overflow < 0:
            raise ValueError("WEB_CONCURRENCY, DB_POOL_BUDGET, DB_POOL_SIZE, and DB_MAX_OVERFLOW must define a valid connection budget.")
        per_worker_budget = max(1, pool_budget // worker_count)
        pool_size = min(raw_pool_size, per_worker_budget)
        max_overflow = min(raw_max_overflow, per_worker_budget - pool_size)

        engine_kwargs.update({
            "poolclass": QueuePool,
            "pool_size": pool_size,
            "max_overflow": max_overflow,
            "pool_timeout": int(os.environ.get("DB_POOL_TIMEOUT", 30)),
            "pool_pre_ping": True,
            "pool_use_lifo": True,
            "pool_recycle": int(os.environ.get("DB_POOL_RECYCLE", 60)), # Aggressive recycle to avoid idle drops
            "connect_args": pg_connect_args
        })
else:
    engine_kwargs.update({
        "poolclass": QueuePool,
        "pool_size": 60,
        "max_overflow": 140,
        "pool_timeout": 30,
        "pool_pre_ping": True,
        "pool_use_lifo": True,
        "pool_recycle": 300,
        "connect_args": {"check_same_thread": False, "timeout": 15}
    })

engine = create_engine(
    db_url,
    echo=False,
    **engine_kwargs
)

import time as _time_mod
import threading as _threading_mod
_POOL_RECOVERY_LOCK = _threading_mod.Lock()
_LAST_POOL_DISPOSE_AT = 0.0

def _maybe_recover_exhausted_pool(exc: Exception) -> None:
    """Safely disposes saturated QueuePool on TimeoutError with a 10s cooldown so requests heal without cascading hangs."""
    global _LAST_POOL_DISPOSE_AT
    exc_name = type(exc).__name__.lower()
    exc_str = str(exc).lower()
    if "queuepool" not in exc_str and "timeouterror" not in exc_name:
        return
    now_ts = _time_mod.monotonic()
    with _POOL_RECOVERY_LOCK:
        if now_ts - _LAST_POOL_DISPOSE_AT < 10.0:
            return
        _LAST_POOL_DISPOSE_AT = now_ts
    try:
        engine.dispose()
    except Exception:
        pass

from sqlalchemy import event

@event.listens_for(engine, "connect")
def set_sqlite_pragma(dbapi_connection, connection_record):
    if "sqlite" in db_url:
        try:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA busy_timeout=15000")  # Keep below pool_timeout (30s) to prevent QueuePool pileups
            try:
                cursor.execute("PRAGMA journal_mode=WAL")
            except Exception:
                cursor.execute("PRAGMA journal_mode=DELETE")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute("PRAGMA cache_size=-128000")  # 128MB RAM page cache for ultra fast reads
            cursor.execute("PRAGMA mmap_size=536870912") # 512MB Memory-mapped I/O for instant queries
            cursor.execute("PRAGMA temp_store=MEMORY")
            cursor.execute("PRAGMA threads=4")           # Multi-threaded query execution
            cursor.execute("PRAGMA wal_autocheckpoint=1000")
            cursor.execute("PRAGMA optimize")           # Optimize SQLite statistics and query plans
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()
        except Exception as _prag_err:
            try:
                from backend.logger import logger as _log
                _log.warning(f"[DB_PRAGMA] SQLite pragma warning: {_prag_err}")
            except Exception:
                pass


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


if "postgresql" in db_url or "postgres" in db_url:
    from sqlalchemy import event as _pg_event
    from sqlalchemy.exc import OperationalError as _SAOperationalError, DBAPIError as _SADBAPIError

    @_pg_event.listens_for(engine, "handle_error")
    def _invalidate_broken_pg_connection(exception_context):
        """
        Automatically invalidates and discards any PostgreSQL connection that
        raises OperationalError, timeout, or server closed connection.
        This ensures the pool never returns a stale/broken connection on retry.
        """
        orig = getattr(exception_context, 'original_exception', None)
        sa_exc = getattr(exception_context, 'sqlalchemy_exception', None)
        
        err_msg = ""
        if orig:
            err_msg += str(orig).lower()
        if sa_exc:
            err_msg += str(sa_exc).lower()
            
        is_conn_error = any(kw in err_msg for kw in (
            "closed the connection",
            "timeout expired",
            "connection failed",
            "connection reset",
            "ssl syscall",
            "could not connect",
            "operationalerror",
            "interfaceerror"
        ))

        if is_conn_error or isinstance(sa_exc, _SAOperationalError) or getattr(exception_context, 'is_disconnect', False):
            from backend.logger import logger as _logger
            conn = exception_context.connection
            exception_context.is_disconnect = True
            if conn is not None:
                try:
                    # Log at INFO level if caught via pool pre_ping or disconnect handling to avoid warning spam
                    is_pre_ping = getattr(exception_context, 'is_pre_ping', False)
                    log_fn = _logger.info if is_pre_ping else _logger.warning
                    log_fn(
                        "[DB_POOL] Invalidating broken PostgreSQL connection: "
                        f"{str(orig or sa_exc)[:140]}"
                    )
                    conn.invalidate()
                except Exception:
                    pass


def get_db():
    """FastAPI dependency that provides a database session with disconnect and pool-saturation resilience."""
    db = SessionLocal()
    try:
        yield db
    except Exception as exc:
        try:
            db.rollback()
        except Exception:
            pass
        exc_str = str(exc).lower()
        exc_name = type(exc).__name__.lower()
        if "queuepool" in exc_str or ("timeouterror" in exc_name and "pool" in exc_str):
            _maybe_recover_exhausted_pool(exc)
        elif "operationalerror" in exc_name or any(k in exc_str for k in ("connection", "closed")):
            try:
                bind = db.get_bind()
                raw_conn = getattr(bind, "raw_connection", None)
                if callable(raw_conn):
                    c = raw_conn()
                    if hasattr(c, "invalidate"):
                        c.invalidate()
            except Exception:
                pass
        raise
    finally:
        try:
            db.close()  # type: ignore
        except Exception:
            pass



from contextlib import contextmanager

@contextmanager
def get_db_session():
    """
    Context manager for use in background tasks (non-FastAPI dependency contexts).
    Automatically commits on normal exit, rolls back on exception, and closes session cleanly.
    Usage: with get_db_session() as db: ...
    """
    db = SessionLocal()
    try:
        yield db
        db.commit()
    except Exception as exc:
        try:
            db.rollback()
        except Exception:
            pass
        _maybe_recover_exhausted_pool(exc)
        raise
    finally:
        try:
            db.close()
        except Exception:
            pass


def commit_with_retry(db, max_retries: int = 8, base_delay: float = 0.015) -> None:
    """Commits a SQLAlchemy session with short jittered backoff on transient SQLite lock/PG errors."""
    import time
    import random
    for attempt in range(max_retries):
        try:
            db.commit()
            return
        except Exception as exc:
            msg = str(exc).lower()
            is_transient = any(k in msg for k in ("locked", "busy", "deadlock", "timeout", "connection"))
            if is_transient and attempt < max_retries - 1:
                time.sleep(min(0.25, base_delay * (1.6 ** attempt)) + random.uniform(0.003, 0.015))
                continue
            raise


def execute_with_db_retry(func, max_retries=3, retry_delay=0.3):
    """
    Executes func(db) passing a DB session from get_db_session().
    Retries up to max_retries with a fresh DB session if a transient database connection,
    OperationalError, or SQLite write lock contention ('database is locked') occurs.
    """
    last_exc = None
    for attempt in range(max_retries):
        try:
            with get_db_session() as db:
                return func(db)
        except Exception as exc:
            last_exc = exc
            exc_str = str(exc).lower()
            is_transient = any(kw in exc_str for kw in (
                "ssl connection", "connection reset", "broken pipe",
                "could not connect", "connection refused", "operationalerror",
                "server closed the connection", "database is locked", "sqlite3.operationalerror",
                "lock timeout", "busy"
            ))
            try:
                import psycopg2  # type: ignore
                if isinstance(exc, (psycopg2.OperationalError, psycopg2.InterfaceError)):
                    is_transient = True
            except ImportError:
                pass
            if is_transient and attempt < max_retries - 1:
                import logging
                import time
                backoff = retry_delay * (2 ** attempt)
                logging.warning(
                    f"[DB_RETRY] Transient DB error/lock on attempt {attempt + 1}/{max_retries}, retrying in {backoff:.2f}s with fresh session: "
                    f"{type(exc).__name__}: {str(exc)[:120]}"
                )
                time.sleep(backoff)
            else:
                raise
    if last_exc:
        raise last_exc



def _run_sqlite_specific_migrations(conn):
    """Run SQLite-only PRAGMA table_info and schema migrations. Must not run on PostgreSQL."""

    # Check student_stat_snapshots columns
    try:
        result_stat_snap = conn.execute(
            sqlalchemy.text("PRAGMA table_info(student_stat_snapshots)")
        )
        stat_snap_cols = {row[1] for row in result_stat_snap}
        if stat_snap_cols:
            stat_snap_migrations = [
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
            for col_name, sql in stat_snap_migrations:
                if col_name not in stat_snap_cols:
                    conn.execute(sqlalchemy.text(sql))
                    conn.commit()
                    print(f"[DB Migration] Added student_stat_snapshots column: {col_name}")
    except Exception as _e_stat_snap:
        pass

    # Check leetcode_profile_stats columns
    result = conn.execute(
        sqlalchemy.text("PRAGMA table_info(leetcode_profile_stats)")
    )
    existing_cols = {row[1] for row in result}

    migrations = [
        ("sync_status",     "ALTER TABLE leetcode_profile_stats ADD COLUMN sync_status VARCHAR DEFAULT 'success'"),
        ("source",          "ALTER TABLE leetcode_profile_stats ADD COLUMN source VARCHAR DEFAULT 'leetcode_public_profile'"),
        ("last_verified_at","ALTER TABLE leetcode_profile_stats ADD COLUMN last_verified_at DATETIME"),
    ]
    for col_name, sql in migrations:
        if col_name not in existing_cols:
            conn.execute(sqlalchemy.text(sql))
            conn.commit()
            print(f"[DB Migration] Added column: {col_name}")

    # Check departments columns
    result_dept = conn.execute(
        sqlalchemy.text("PRAGMA table_info(departments)")
    )
    dept_cols = {row[1] for row in result_dept}
    if dept_cols and "is_active" not in dept_cols:
        conn.execute(sqlalchemy.text("ALTER TABLE departments ADD COLUMN is_active BOOLEAN DEFAULT 1"))
        conn.commit()
        print("[DB Migration] Added departments column: is_active")

    # Check hod_snapshots columns
    result_hod = conn.execute(
        sqlalchemy.text("PRAGMA table_info(hod_snapshots)")
    )
    hod_cols = {row[1] for row in result_hod}
    if hod_cols:
        hod_migrations = [
            ("academic_year", "ALTER TABLE hod_snapshots ADD COLUMN academic_year VARCHAR DEFAULT '2026-27'"),
            ("status",        "ALTER TABLE hod_snapshots ADD COLUMN status VARCHAR DEFAULT 'READY'"),
            ("created_by",    "ALTER TABLE hod_snapshots ADD COLUMN created_by VARCHAR DEFAULT 'HOD / System'"),
            ("verified_at",   "ALTER TABLE hod_snapshots ADD COLUMN verified_at DATETIME"),
        ]
        for col_name, sql in hod_migrations:
            if col_name not in hod_cols:
                conn.execute(sqlalchemy.text(sql))
                conn.commit()
                print(f"[DB Migration] Added hod_snapshots column: {col_name}")

    # Check weekly_sessions columns
    result_sess = conn.execute(
        sqlalchemy.text("PRAGMA table_info(weekly_sessions)")
    )
    sess_cols = {row[1] for row in result_sess}
    if sess_cols:
        sess_migrations = [
            ("academic_year",        "ALTER TABLE weekly_sessions ADD COLUMN academic_year VARCHAR DEFAULT '2026-27'"),
            ("week_number",          "ALTER TABLE weekly_sessions ADD COLUMN week_number INTEGER"),
            ("session_code",         "ALTER TABLE weekly_sessions ADD COLUMN session_code VARCHAR"),
            ("session_date",         "ALTER TABLE weekly_sessions ADD COLUMN session_date VARCHAR"),
            ("contest_id",           "ALTER TABLE weekly_sessions ADD COLUMN contest_id VARCHAR"),
            ("contest_name",         "ALTER TABLE weekly_sessions ADD COLUMN contest_name VARCHAR"),
            ("start_time",           "ALTER TABLE weekly_sessions ADD COLUMN start_time VARCHAR DEFAULT '08:00'"),
            ("end_time",             "ALTER TABLE weekly_sessions ADD COLUMN end_time VARCHAR DEFAULT '09:30'"),
            ("status",               "ALTER TABLE weekly_sessions ADD COLUMN status VARCHAR DEFAULT 'SCHEDULED'"),
            ("baseline_snapshot_id",  "ALTER TABLE weekly_sessions ADD COLUMN baseline_snapshot_id VARCHAR"),
            ("final_snapshot_id",     "ALTER TABLE weekly_sessions ADD COLUMN final_snapshot_id VARCHAR"),
            ("total_students",        "ALTER TABLE weekly_sessions ADD COLUMN total_students INTEGER DEFAULT 273"),
            ("official_participants", "ALTER TABLE weekly_sessions ADD COLUMN official_participants INTEGER DEFAULT 0"),
            ("virtual_participants",  "ALTER TABLE weekly_sessions ADD COLUMN virtual_participants INTEGER DEFAULT 0"),
            ("not_participated",      "ALTER TABLE weekly_sessions ADD COLUMN not_participated INTEGER DEFAULT 0"),
            ("failed_verification",   "ALTER TABLE weekly_sessions ADD COLUMN failed_verification INTEGER DEFAULT 0"),
            ("dataset_hash",          "ALTER TABLE weekly_sessions ADD COLUMN dataset_hash VARCHAR"),
            ("created_at",            "ALTER TABLE weekly_sessions ADD COLUMN created_at DATETIME"),
            ("completed_at",          "ALTER TABLE weekly_sessions ADD COLUMN completed_at DATETIME"),
            ("finalized_at",          "ALTER TABLE weekly_sessions ADD COLUMN finalized_at DATETIME"),
            ("manual_review_required_at", "ALTER TABLE weekly_sessions ADD COLUMN manual_review_required_at DATETIME"),
            ("manual_review_reason",  "ALTER TABLE weekly_sessions ADD COLUMN manual_review_reason TEXT"),
            ("last_successful_source_fetch", "ALTER TABLE weekly_sessions ADD COLUMN last_successful_source_fetch DATETIME"),
            ("last_reconciliation_attempt",  "ALTER TABLE weekly_sessions ADD COLUMN last_reconciliation_attempt DATETIME"),
            ("reconciliation_failure_count", "ALTER TABLE weekly_sessions ADD COLUMN reconciliation_failure_count INTEGER DEFAULT 0"),
            ("last_error_code",       "ALTER TABLE weekly_sessions ADD COLUMN last_error_code VARCHAR(100)"),
            ("last_error_message_safe", "ALTER TABLE weekly_sessions ADD COLUMN last_error_message_safe TEXT"),
            ("finalization_method",   "ALTER TABLE weekly_sessions ADD COLUMN finalization_method VARCHAR(50)"),
            ("finalized_by",          "ALTER TABLE weekly_sessions ADD COLUMN finalized_by VARCHAR(150)"),
        ]
        for col_name, sql in sess_migrations:
            if col_name not in sess_cols:
                conn.execute(sqlalchemy.text(sql))
                conn.commit()
                print(f"[DB Migration] Added weekly_sessions column: {col_name}")

    # Check weekly_public_results columns
    result_pub = conn.execute(
        sqlalchemy.text("PRAGMA table_info(weekly_public_results)")
    )
    pub_cols = {row[1] for row in result_pub}
    if pub_cols:
        pub_migrations = [
            ("data_fetch_status", "ALTER TABLE weekly_public_results ADD COLUMN data_fetch_status VARCHAR DEFAULT 'DATA_UNAVAILABLE'"),
            ("confidence",        "ALTER TABLE weekly_public_results ADD COLUMN confidence VARCHAR DEFAULT 'UNVERIFIED'"),
        ]
        for col_name, sql in pub_migrations:
            if col_name not in pub_cols:
                conn.execute(sqlalchemy.text(sql))
                conn.commit()
                print(f"[DB Migration] Added weekly_public_results column: {col_name}")

    # Check student_contest_participations columns
    result_part = conn.execute(
        sqlalchemy.text("PRAGMA table_info(student_contest_participations)")
    )
    part_cols = {row[1] for row in result_part}
    if part_cols:
        part_migrations = [
            ("is_public_attended", "ALTER TABLE student_contest_participations ADD COLUMN is_public_attended BOOLEAN DEFAULT 0"),
            ("is_virtual_attended", "ALTER TABLE student_contest_participations ADD COLUMN is_virtual_attended BOOLEAN DEFAULT 0"),
            ("solved_problems", "ALTER TABLE student_contest_participations ADD COLUMN solved_problems TEXT"),
            ("confidence", "ALTER TABLE student_contest_participations ADD COLUMN confidence VARCHAR DEFAULT 'HIGH'"),
            ("verification_level", "ALTER TABLE student_contest_participations ADD COLUMN verification_level VARCHAR"),
            ("verification_evidence", "ALTER TABLE student_contest_participations ADD COLUMN verification_evidence TEXT"),
        ]
        for col_name, sql in part_migrations:
            if col_name not in part_cols:
                conn.execute(sqlalchemy.text(sql))
                conn.commit()

    # Check admin_audit_logs columns
    result_audit = conn.execute(
        sqlalchemy.text("PRAGMA table_info(admin_audit_logs)")
    )
    audit_cols = {row[1] for row in result_audit}
    if audit_cols:
        audit_migrations = [
            ("event_timestamp", "ALTER TABLE admin_audit_logs ADD COLUMN event_timestamp DATETIME"),
            ("access_level", "ALTER TABLE admin_audit_logs ADD COLUMN access_level VARCHAR(50) DEFAULT 'LEVEL_1'"),
            ("action_classification", "ALTER TABLE admin_audit_logs ADD COLUMN action_classification VARCHAR(50) DEFAULT 'SECURITY_ACCESS'"),
            ("severity", "ALTER TABLE admin_audit_logs ADD COLUMN severity VARCHAR(30) DEFAULT 'INFO'"),
            ("resource_name", "ALTER TABLE admin_audit_logs ADD COLUMN resource_name VARCHAR(150)"),
            ("route", "ALTER TABLE admin_audit_logs ADD COLUMN route VARCHAR(255)"),
            ("http_method", "ALTER TABLE admin_audit_logs ADD COLUMN http_method VARCHAR(10)"),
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
            ("authentication_status", "ALTER TABLE admin_audit_logs ADD COLUMN authentication_status VARCHAR(50) DEFAULT 'AUTHENTICATED'"),
            ("authorization_result", "ALTER TABLE admin_audit_logs ADD COLUMN authorization_result VARCHAR(50) DEFAULT 'ALLOWED'"),
            ("permission_checked", "ALTER TABLE admin_audit_logs ADD COLUMN permission_checked VARCHAR(100)"),
            ("risk_level", "ALTER TABLE admin_audit_logs ADD COLUMN risk_level VARCHAR(30) DEFAULT 'LOW'"),
            ("denial_reason", "ALTER TABLE admin_audit_logs ADD COLUMN denial_reason VARCHAR(255)"),
            ("request_timestamp", "ALTER TABLE admin_audit_logs ADD COLUMN request_timestamp DATETIME"),
            ("response_timestamp", "ALTER TABLE admin_audit_logs ADD COLUMN response_timestamp DATETIME"),
            ("response_status", "ALTER TABLE admin_audit_logs ADD COLUMN response_status INTEGER DEFAULT 200"),
            ("response_time_ms", "ALTER TABLE admin_audit_logs ADD COLUMN response_time_ms FLOAT DEFAULT 15.0"),
            ("trace_id", "ALTER TABLE admin_audit_logs ADD COLUMN trace_id VARCHAR(100)"),
            ("event_hash", "ALTER TABLE admin_audit_logs ADD COLUMN event_hash VARCHAR(64)"),
            ("previous_event_hash", "ALTER TABLE admin_audit_logs ADD COLUMN previous_event_hash VARCHAR(64)"),
            ("integrity_status", "ALTER TABLE admin_audit_logs ADD COLUMN integrity_status VARCHAR(30) DEFAULT 'VERIFIED'"),
            ("institution_id", "ALTER TABLE admin_audit_logs ADD COLUMN institution_id VARCHAR(100) DEFAULT 'NEC_AUTONOMOUS_001'"),
            ("institution_branding_version", "ALTER TABLE admin_audit_logs ADD COLUMN institution_branding_version VARCHAR(50) DEFAULT 'v2026.1'"),
            ("institution_logo_reference", "ALTER TABLE admin_audit_logs ADD COLUMN institution_logo_reference VARCHAR(255) DEFAULT 'assets/nec_logo.png'"),
            ("description", "ALTER TABLE admin_audit_logs ADD COLUMN description TEXT"),
            ("metadata_json", "ALTER TABLE admin_audit_logs ADD COLUMN metadata_json TEXT"),
            ("created_at", "ALTER TABLE admin_audit_logs ADD COLUMN created_at DATETIME"),
            ("updated_at", "ALTER TABLE admin_audit_logs ADD COLUMN updated_at DATETIME")
        ]
        for col_name, sql in audit_migrations:
            if col_name not in audit_cols:
                try:
                    conn.execute(sqlalchemy.text(sql))
                    conn.commit()
                    print(f"[DB Migration] Added admin_audit_logs column: {col_name}")
                except Exception:
                    pass
    result_scp = conn.execute(
        sqlalchemy.text("PRAGMA table_info(student_contest_participations)")
    )
    scp_cols = {row[1] for row in result_scp}
    if scp_cols:
        scp_migrations = [
            ("solved_problems", "ALTER TABLE student_contest_participations ADD COLUMN solved_problems TEXT"),
            ("confidence",      "ALTER TABLE student_contest_participations ADD COLUMN confidence VARCHAR DEFAULT 'HIGH'"),
            ("official_attendance_state", "ALTER TABLE student_contest_participations ADD COLUMN official_attendance_state VARCHAR(30)"),
            ("is_frozen",       "ALTER TABLE student_contest_participations ADD COLUMN is_frozen BOOLEAN DEFAULT 0"),
            ("frozen_at",       "ALTER TABLE student_contest_participations ADD COLUMN frozen_at DATETIME"),
            ("post_contest_solves_count", "ALTER TABLE student_contest_participations ADD COLUMN post_contest_solves_count INTEGER DEFAULT 0"),
        ]
        for col_name, sql in scp_migrations:
            if col_name not in scp_cols:
                conn.execute(sqlalchemy.text(sql))
                conn.commit()
                print(f"[DB Migration] Added student_contest_participations column: {col_name}")

    # Check certificate_records columns
    result_cert = conn.execute(
        sqlalchemy.text("PRAGMA table_info(certificate_records)")
    )
    cert_cols = {row[1] for row in result_cert}
    if cert_cols:
        cert_migrations = [
            ("contest_name", "ALTER TABLE certificate_records ADD COLUMN contest_name VARCHAR(128)"),
            ("leetcode_username", "ALTER TABLE certificate_records ADD COLUMN leetcode_username VARCHAR(128)"),
            ("participation_status", "ALTER TABLE certificate_records ADD COLUMN participation_status VARCHAR(64)"),
            ("problems_solved", "ALTER TABLE certificate_records ADD COLUMN problems_solved VARCHAR(64)"),
            ("contest_score", "ALTER TABLE certificate_records ADD COLUMN contest_score VARCHAR(32)"),
            ("contest_rank", "ALTER TABLE certificate_records ADD COLUMN contest_rank VARCHAR(32)"),
            ("contest_rating", "ALTER TABLE certificate_records ADD COLUMN contest_rating VARCHAR(32)"),
            ("q1_score", "ALTER TABLE certificate_records ADD COLUMN q1_score INTEGER DEFAULT 0"),
            ("q2_score", "ALTER TABLE certificate_records ADD COLUMN q2_score INTEGER DEFAULT 0"),
            ("q3_score", "ALTER TABLE certificate_records ADD COLUMN q3_score INTEGER DEFAULT 0"),
            ("q4_score", "ALTER TABLE certificate_records ADD COLUMN q4_score INTEGER DEFAULT 0"),
            ("retrieved_timestamp", "ALTER TABLE certificate_records ADD COLUMN retrieved_timestamp VARCHAR(64)")
        ]
        for col_name, sql in cert_migrations:
            if col_name not in cert_cols:
                try:
                    conn.execute(sqlalchemy.text(sql))
                    conn.commit()
                    print(f"[DB Migration] Added certificate_records column: {col_name}")
                except Exception:
                    pass

    # Check sync_jobs columns
    result_jobs = conn.execute(
        sqlalchemy.text("PRAGMA table_info(sync_jobs)")
    )
    job_cols = {row[1] for row in result_jobs}
    if job_cols:
        job_migrations = [
            ("progress",        "ALTER TABLE sync_jobs ADD COLUMN progress FLOAT DEFAULT 0.0"),
            ("processed_count", "ALTER TABLE sync_jobs ADD COLUMN processed_count INTEGER DEFAULT 0"),
            ("last_synced_at",  "ALTER TABLE sync_jobs ADD COLUMN last_synced_at DATETIME"),
            ("error_message",   "ALTER TABLE sync_jobs ADD COLUMN error_message TEXT"),
        ]
        for col_name, sql in job_migrations:
            if col_name not in job_cols:
                conn.execute(sqlalchemy.text(sql))
                conn.commit()
                print(f"[DB Migration] Added sync_jobs column: {col_name}")

        # Clean up any stale zombie RUNNING jobs on startup
        conn.execute(
            sqlalchemy.text("UPDATE sync_jobs SET status = 'INTERRUPTED', completed_at = started_at WHERE status = 'RUNNING'")
        )
        conn.commit()

    # Check users table columns for all User model fields
    result_users = conn.execute(
        sqlalchemy.text("PRAGMA table_info(users)")
    )
    users_cols = {row[1] for row in result_users}
    if users_cols:
        user_migrations = [
            ("phone_number", "ALTER TABLE users ADD COLUMN phone_number VARCHAR(30)"),
            ("whatsapp_verified", "ALTER TABLE users ADD COLUMN whatsapp_verified BOOLEAN DEFAULT 0"),
            ("date_of_birth", "ALTER TABLE users ADD COLUMN date_of_birth DATE"),
            ("profile_photo", "ALTER TABLE users ADD COLUMN profile_photo TEXT"),
            ("designation", "ALTER TABLE users ADD COLUMN designation VARCHAR(100)"),
            ("institutional_id", "ALTER TABLE users ADD COLUMN institutional_id VARCHAR(50)"),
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
            ("reporting_manager_id", "ALTER TABLE users ADD COLUMN reporting_manager_id INTEGER"),
            ("webauthn_challenge", "ALTER TABLE users ADD COLUMN webauthn_challenge VARCHAR(255)"),
            ("face_id_enabled", "ALTER TABLE users ADD COLUMN face_id_enabled BOOLEAN DEFAULT 0"),
            ("face_descriptor", "ALTER TABLE users ADD COLUMN face_descriptor TEXT"),
            ("face_enrolled_at", "ALTER TABLE users ADD COLUMN face_enrolled_at DATETIME"),
        ]
        for col_name, sql in user_migrations:
            if col_name not in users_cols:
                try:
                    conn.execute(sqlalchemy.text(sql))
                    conn.commit()
                    print(f"[DB Migration] Added users column: {col_name}")
                except Exception as col_err:
                    print(f"[DB Migration Warning] Could not add column {col_name} to users: {col_err}")

    # Ensure user_passkeys table exists in SQLite
    try:
        conn.execute(sqlalchemy.text("""
            CREATE TABLE IF NOT EXISTS user_passkeys (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                credential_id VARCHAR(255) NOT NULL UNIQUE,
                public_key TEXT NOT NULL,
                sign_count INTEGER DEFAULT 0,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        """))
        conn.execute(sqlalchemy.text("CREATE INDEX IF NOT EXISTS ix_user_passkeys_user_id ON user_passkeys(user_id);"))
        conn.execute(sqlalchemy.text("CREATE UNIQUE INDEX IF NOT EXISTS ix_user_passkeys_credential_id ON user_passkeys(credential_id);"))
        conn.commit()
    except Exception as _pk_err:
        pass

    # Check scheduled_job_executions table columns
    result_job_exec = conn.execute(
        sqlalchemy.text("PRAGMA table_info(scheduled_job_executions)")
    )
    job_exec_cols = {row[1] for row in result_job_exec}
    if job_exec_cols:
        job_exec_migrations = [
            ("error_message", "ALTER TABLE scheduled_job_executions ADD COLUMN error_message TEXT"),
            ("last_error", "ALTER TABLE scheduled_job_executions ADD COLUMN last_error TEXT"),
            ("next_run", "ALTER TABLE scheduled_job_executions ADD COLUMN next_run DATETIME"),
        ]
        for col_name, sql in job_exec_migrations:
            if col_name not in job_exec_cols:
                try:
                    conn.execute(sqlalchemy.text(sql))
                    conn.commit()
                    print(f"[DB Migration] Added scheduled_job_executions column: {col_name}")
                except Exception as col_err:
                    print(f"[DB Migration Warning] Could not add column {col_name} to scheduled_job_executions: {col_err}")

    # Check students table columns for WhatsApp integration
    result_students = conn.execute(
        sqlalchemy.text("PRAGMA table_info(students)")
    )
    st_cols = {row[1] for row in result_students}
    if st_cols:
        if "phone_number" not in st_cols:
            conn.execute(sqlalchemy.text("ALTER TABLE students ADD COLUMN phone_number VARCHAR(30)"))
            conn.commit()
            print("[DB Migration] Added students column: phone_number")
        if "whatsapp_verified" not in st_cols:
            conn.execute(sqlalchemy.text("ALTER TABLE students ADD COLUMN whatsapp_verified BOOLEAN DEFAULT 0"))
            conn.commit()
            print("[DB Migration] Added students column: whatsapp_verified")
        if "allocation" not in st_cols:
            conn.execute(sqlalchemy.text("ALTER TABLE students ADD COLUMN allocation VARCHAR(50)"))
            conn.commit()
            print("[DB Migration] Added students column: allocation")
        if "batch" not in st_cols:
            conn.execute(sqlalchemy.text("ALTER TABLE students ADD COLUMN batch VARCHAR(50)"))
            conn.commit()
            print("[DB Migration] Added students column: batch")
        if "institutional_email" not in st_cols:
            conn.execute(sqlalchemy.text("ALTER TABLE students ADD COLUMN institutional_email VARCHAR(150)"))
            conn.commit()
            print("[DB Migration] Added students column: institutional_email")
        if "email_status" not in st_cols:
            conn.execute(sqlalchemy.text("ALTER TABLE students ADD COLUMN email_status VARCHAR(50) DEFAULT 'pending'"))
            conn.commit()
            print("[DB Migration] Added students column: email_status")
        if "accommodation" not in st_cols:
            conn.execute(sqlalchemy.text("ALTER TABLE students ADD COLUMN accommodation VARCHAR(50)"))
            conn.commit()
            print("[DB Migration] Added students column: accommodation")
        if "gender" not in st_cols:
            conn.execute(sqlalchemy.text("ALTER TABLE students ADD COLUMN gender VARCHAR(20)"))
            conn.commit()
            print("[DB Migration] Added students column: gender")
        if "twelfth_cutoff" not in st_cols:
            conn.execute(sqlalchemy.text("ALTER TABLE students ADD COLUMN twelfth_cutoff FLOAT"))
            conn.commit()
            print("[DB Migration] Added students column: twelfth_cutoff")

    # Check messages table columns for WhatsApp-style messaging
    try:
        from sqlalchemy import inspect as _inspect
        inspector = _inspect(conn)
        if "messages" in inspector.get_table_names():
            msg_cols = {c["name"] for c in inspector.get_columns("messages")}
            if msg_cols:
                is_pg = "postgresql" in db_url or "postgres" in db_url
                dt_type = "TIMESTAMP" if is_pg else "DATETIME"
                bool_def = "FALSE" if is_pg else "0"

                msg_migrations = [
                    ("delivered_at", f"ALTER TABLE messages ADD COLUMN delivered_at {dt_type}"),
                    ("read_at", f"ALTER TABLE messages ADD COLUMN read_at {dt_type}"),
                    ("edited_at", f"ALTER TABLE messages ADD COLUMN edited_at {dt_type}"),
                    ("is_edited", f"ALTER TABLE messages ADD COLUMN is_edited BOOLEAN DEFAULT {bool_def}"),
                    ("is_deleted_everyone", f"ALTER TABLE messages ADD COLUMN is_deleted_everyone BOOLEAN DEFAULT {bool_def}"),
                    ("deleted_by_users", "ALTER TABLE messages ADD COLUMN deleted_by_users TEXT DEFAULT '[]'"),
                    ("reply_to_message_id", "ALTER TABLE messages ADD COLUMN reply_to_message_id VARCHAR(100)"),
                    ("reactions", "ALTER TABLE messages ADD COLUMN reactions TEXT DEFAULT '{}'"),
                    ("attachment_file_id", "ALTER TABLE messages ADD COLUMN attachment_file_id VARCHAR(100)")
                ]
                for col_name, sql in msg_migrations:
                    if col_name not in msg_cols:
                        conn.execute(sqlalchemy.text(sql))
                        conn.commit()
                        print(f"[DB Migration] Added messages column: {col_name}")
    except Exception as _e_msg:
        print(f"[DB Migration] messages table migration note: {_e_msg}")

    # Ensure system default Admin account exists
    admin_check = conn.execute(
        sqlalchemy.text("SELECT id, role FROM users WHERE email = 'admin@college.edu' OR role = 'Admin'")
    ).fetchone()
    if not admin_check:
        conn.execute(
            sqlalchemy.text(
                "INSERT INTO users (username, email, hashed_password, role, is_active) "
                "VALUES ('admin', 'admin@college.edu', 'N/A_SYSTEM_ADMIN', 'Admin', 1)"
            )
        )
        conn.commit()
        print("[DB Migration] Ensured default Admin account exists.")

    # Check official_weekly_snapshots columns
    result_snaps = conn.execute(
        sqlalchemy.text("PRAGMA table_info(official_weekly_snapshots)")
    )
    snap_cols = {row[1] for row in result_snaps}
    if snap_cols:
        snap_migrations = [
            ("is_superseded", "ALTER TABLE official_weekly_snapshots ADD COLUMN is_superseded BOOLEAN DEFAULT 0"),
            ("superseded_by_id", "ALTER TABLE official_weekly_snapshots ADD COLUMN superseded_by_id INTEGER"),
        ]
        for col_name, sql in snap_migrations:
            if col_name not in snap_cols:
                conn.execute(sqlalchemy.text(sql))
                conn.commit()
                print(f"[DB Migration] Added official_weekly_snapshots column: {col_name}")

    # Check email_otp_records columns
    try:
        result_otp = conn.execute(
            sqlalchemy.text("PRAGMA table_info(email_otp_records)")
        )
        otp_cols = {row[1] for row in result_otp}
        if otp_cols:
            otp_migrations = [
                ("delivery_status", "ALTER TABLE email_otp_records ADD COLUMN delivery_status VARCHAR(50) DEFAULT 'PENDING'"),
                ("provider_message_id", "ALTER TABLE email_otp_records ADD COLUMN provider_message_id VARCHAR(255)"),
            ]
            for col_name, sql in otp_migrations:
                if col_name not in otp_cols:
                    conn.execute(sqlalchemy.text(sql))
                    conn.commit()
                    print(f"[DB Migration] Added email_otp_records column: {col_name}")
    except Exception as _e_otp:
        pass

    # Check email_dispatch_logs columns
    try:
        result_edl = conn.execute(
            sqlalchemy.text("PRAGMA table_info(email_dispatch_logs)")
        )
        edl_cols = {row[1] for row in result_edl}
        if edl_cols:
            edl_migrations = [
                ("email_id", "ALTER TABLE email_dispatch_logs ADD COLUMN email_id VARCHAR(100)"),
                ("report_id", "ALTER TABLE email_dispatch_logs ADD COLUMN report_id VARCHAR(100)"),
                ("session_id", "ALTER TABLE email_dispatch_logs ADD COLUMN session_id INTEGER"),
                ("idempotency_key", "ALTER TABLE email_dispatch_logs ADD COLUMN idempotency_key VARCHAR(255)"),
                ("recipient", "ALTER TABLE email_dispatch_logs ADD COLUMN recipient VARCHAR(150)"),
                ("role", "ALTER TABLE email_dispatch_logs ADD COLUMN role VARCHAR(50) DEFAULT 'HOD'"),
                ("subject", "ALTER TABLE email_dispatch_logs ADD COLUMN subject VARCHAR(255)"),
                ("dispatch_type", "ALTER TABLE email_dispatch_logs ADD COLUMN dispatch_type VARCHAR(30) DEFAULT 'AUTOMATED'"),
                ("provider", "ALTER TABLE email_dispatch_logs ADD COLUMN provider VARCHAR(50) DEFAULT 'BREVO_API'"),
                ("status", "ALTER TABLE email_dispatch_logs ADD COLUMN status VARCHAR(30) DEFAULT 'QUEUED'"),
                ("attachment_count", "ALTER TABLE email_dispatch_logs ADD COLUMN attachment_count INTEGER DEFAULT 0"),
                ("total_attachment_bytes", "ALTER TABLE email_dispatch_logs ADD COLUMN total_attachment_bytes INTEGER DEFAULT 0"),
                ("error_message", "ALTER TABLE email_dispatch_logs ADD COLUMN error_message TEXT"),
                ("retry_count", "ALTER TABLE email_dispatch_logs ADD COLUMN retry_count INTEGER DEFAULT 0"),
                ("sent_at", "ALTER TABLE email_dispatch_logs ADD COLUMN sent_at DATETIME"),
                ("created_at", "ALTER TABLE email_dispatch_logs ADD COLUMN created_at DATETIME"),
            ]
            for col_name, sql in edl_migrations:
                if col_name not in edl_cols:
                    conn.execute(sqlalchemy.text(sql))
                    conn.commit()
                    print(f"[DB Migration] Added email_dispatch_logs column: {col_name}")
    except Exception as _e_edl:
        pass

    # faculty_action_queue: add new columns if missing 
    try:
        result_faq = conn.execute(
            sqlalchemy.text("PRAGMA table_info(faculty_action_queue)")
        )
        faq_cols = {row[1] for row in result_faq}
        if faq_cols:
            faq_migrations = [
                ("priority_score",        "ALTER TABLE faculty_action_queue ADD COLUMN priority_score INTEGER DEFAULT 20"),
                ("signal_type",           "ALTER TABLE faculty_action_queue ADD COLUMN signal_type VARCHAR(80) DEFAULT 'ROUTINE_MONITORING'"),
                ("contest_id",            "ALTER TABLE faculty_action_queue ADD COLUMN contest_id VARCHAR(60)"),
                ("assigned_faculty_name", "ALTER TABLE faculty_action_queue ADD COLUMN assigned_faculty_name VARCHAR(150)"),
                ("due_date",              "ALTER TABLE faculty_action_queue ADD COLUMN due_date DATETIME"),
                ("follow_up_date",        "ALTER TABLE faculty_action_queue ADD COLUMN follow_up_date DATETIME"),
                ("next_review_date",      "ALTER TABLE faculty_action_queue ADD COLUMN next_review_date DATETIME"),
                ("action_taken",          "ALTER TABLE faculty_action_queue ADD COLUMN action_taken TEXT"),
                ("faculty_notes",         "ALTER TABLE faculty_action_queue ADD COLUMN faculty_notes TEXT"),
                ("evidence_remarks",      "ALTER TABLE faculty_action_queue ADD COLUMN evidence_remarks TEXT"),
                ("is_escalated",          "ALTER TABLE faculty_action_queue ADD COLUMN is_escalated BOOLEAN DEFAULT 0"),
                ("escalated_to",          "ALTER TABLE faculty_action_queue ADD COLUMN escalated_to VARCHAR(150)"),
                ("escalated_at",          "ALTER TABLE faculty_action_queue ADD COLUMN escalated_at DATETIME"),
                ("resolved_at",           "ALTER TABLE faculty_action_queue ADD COLUMN resolved_at DATETIME"),
            ]
            for col_name, sql in faq_migrations:
                if col_name not in faq_cols:
                    conn.execute(sqlalchemy.text(sql))
                    conn.commit()
                    print(f"[DB Migration] Added faculty_action_queue column: {col_name}")
    except Exception as _e_faq:
        print(f"[DB Migration] faculty_action_queue migration note: {_e_faq}")

    # faculty_action_audit_logs: create if missing 
    try:
        conn.execute(sqlalchemy.text("""
            CREATE TABLE IF NOT EXISTS faculty_action_audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                action_id INTEGER NOT NULL REFERENCES faculty_action_queue(id),
                user_id INTEGER REFERENCES users(id),
                user_name VARCHAR(150) DEFAULT 'System',
                event_type VARCHAR(50) NOT NULL,
                previous_value VARCHAR(200),
                new_value VARCHAR(200),
                reason TEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """))
        conn.commit()
        print("[DB Migration] faculty_action_audit_logs table ensured.")
    except Exception as _e_audit:
        pass  # table already exists

    # Database-Level Snapshot Immutability Trigger (Prevents direct in-place mutation of dataset)
    try:
        trigger_sql = """
        CREATE TRIGGER IF NOT EXISTS trg_prevent_snapshot_mutation
        BEFORE UPDATE OF dataset, dataset_hash, student_count, error_count ON official_weekly_snapshots
        FOR EACH ROW
        WHEN OLD.dataset_hash IS NOT NULL AND NEW.is_superseded = OLD.is_superseded AND NEW.superseded_by_id IS OLD.superseded_by_id
        BEGIN
            SELECT RAISE(ABORT, 'SNAPSHOT_IMMUTABLE: Finalized snapshot cannot be modified in-place. Use snapshot_supersedes() instead.');
        END;
        """
        conn.execute(sqlalchemy.text(trigger_sql))
        conn.commit()
        print("[DB Migration] Registered SQLite snapshot immutability trigger.")
    except Exception as _trg_err:
        print(f"[DB Migration] Trigger registration note: {_trg_err}")

    # faculty_student_assignments: create if missing 
    try:
        conn.execute(sqlalchemy.text("""
            CREATE TABLE IF NOT EXISTS faculty_student_assignments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                faculty_id INTEGER NOT NULL REFERENCES users(id),
                student_id INTEGER NOT NULL UNIQUE REFERENCES students(id),
                assigned_by_id INTEGER REFERENCES users(id),
                is_active BOOLEAN DEFAULT 1,
                assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """))
        conn.commit()
        print("[DB Migration] faculty_student_assignments table ensured.")
    except Exception as _e_fsa:
        pass



def run_migrations():
    """Apply any missing column migrations and performance indexes to the existing SQLite database."""
    try:
        from backend.models import Base as ModelsBase
        ModelsBase.metadata.create_all(bind=engine)
    except Exception as _t_err:
        pass

    try:
        # Use AUTOCOMMIT to ensure SET statement_timeout is applied outside a transaction block
        with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            # Create PostgreSQL performance indexes and missing columns if applicable
            if "postgresql" in db_url or "postgres" in db_url:
                try:
                    conn.execute(sqlalchemy.text("SET statement_timeout = 0;"))
                    conn.execute(sqlalchemy.text("SET lock_timeout = '2s';"))
                except Exception:
                    pass

                # Pre-check if primary_leetcode_id column already exists in students table
                has_col = False
                try:
                    res = conn.execute(sqlalchemy.text("""
                        SELECT column_name FROM information_schema.columns 
                        WHERE table_name='students' AND column_name='primary_leetcode_id';
                    """))
                    has_col = res.fetchone() is not None
                except Exception:
                    pass

                migration_statements = [
                    """
                    ALTER TABLE users
                        ADD COLUMN IF NOT EXISTS full_name VARCHAR(150),
                        ADD COLUMN IF NOT EXISTS designation VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS institutional_id VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS phone_number VARCHAR(30),
                        ADD COLUMN IF NOT EXISTS whatsapp_verified BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS date_of_birth DATE,
                        ADD COLUMN IF NOT EXISTS profile_photo TEXT,
                        ADD COLUMN IF NOT EXISTS department_id INTEGER,
                        ADD COLUMN IF NOT EXISTS section_id INTEGER,
                        ADD COLUMN IF NOT EXISTS academic_year VARCHAR(20),
                        ADD COLUMN IF NOT EXISTS mentoring_role VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS require_password_change BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE,
                        ADD COLUMN IF NOT EXISTS last_login TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS last_login_ip VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS last_login_device VARCHAR(255),
                        ADD COLUMN IF NOT EXISTS last_activity TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS totp_secret VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS is_2fa_enabled BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS webauthn_challenge VARCHAR(255),
                        ADD COLUMN IF NOT EXISTS face_id_enabled BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS face_descriptor TEXT,
                        ADD COLUMN IF NOT EXISTS face_enrolled_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                        ADD COLUMN IF NOT EXISTS reporting_manager_id INTEGER;
                    """,
                    """
                    ALTER TABLE departments
                        ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
                    """,
                    """
                    CREATE TABLE IF NOT EXISTS user_passkeys (
                        id SERIAL PRIMARY KEY,
                        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        credential_id VARCHAR(255) NOT NULL UNIQUE,
                        public_key TEXT NOT NULL,
                        sign_count INTEGER DEFAULT 0,
                        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
                    );
                    CREATE INDEX IF NOT EXISTS ix_user_passkeys_user_id ON user_passkeys(user_id);
                    CREATE UNIQUE INDEX IF NOT EXISTS ix_user_passkeys_credential_id ON user_passkeys(credential_id);
                    """,
                    """
                    ALTER TABLE students
                        ADD COLUMN IF NOT EXISTS people_id VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS primary_leetcode_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS secondary_leetcode_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS secondary_status VARCHAR(50) DEFAULT 'none',
                        ADD COLUMN IF NOT EXISTS accommodation VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS twelfth_cutoff DOUBLE PRECISION,
                        ADD COLUMN IF NOT EXISTS phone_number VARCHAR(30),
                        ADD COLUMN IF NOT EXISTS whatsapp_verified BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS date_of_birth DATE,
                        ADD COLUMN IF NOT EXISTS batch VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS institutional_email VARCHAR(150),
                        ADD COLUMN IF NOT EXISTS email_status VARCHAR(50) DEFAULT 'pending',
                        ADD COLUMN IF NOT EXISTS allocation VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS codeforces_username VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS hackerrank_username VARCHAR(100);
                    """,
                    """
                    ALTER TABLE student_contest_participations
                        ADD COLUMN IF NOT EXISTS is_public_attended BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS is_virtual_attended BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS official_attendance_state VARCHAR(30),
                        ADD COLUMN IF NOT EXISTS is_frozen BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS frozen_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS post_contest_solves_count INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS solved_problems TEXT,
                        ADD COLUMN IF NOT EXISTS confidence VARCHAR(50) DEFAULT 'HIGH',
                        ADD COLUMN IF NOT EXISTS verification_level VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS verification_evidence TEXT;
                    """,
                    """
                    ALTER TABLE certificate_records
                        ADD COLUMN IF NOT EXISTS contest_id VARCHAR(64),
                        ADD COLUMN IF NOT EXISTS contest_name VARCHAR(128),
                        ADD COLUMN IF NOT EXISTS sha_hash VARCHAR(128),
                        ADD COLUMN IF NOT EXISTS leetcode_username VARCHAR(128),
                        ADD COLUMN IF NOT EXISTS participation_status VARCHAR(64),
                        ADD COLUMN IF NOT EXISTS problems_solved VARCHAR(64),
                        ADD COLUMN IF NOT EXISTS contest_score VARCHAR(32),
                        ADD COLUMN IF NOT EXISTS contest_rank VARCHAR(32),
                        ADD COLUMN IF NOT EXISTS contest_rating VARCHAR(32),
                        ADD COLUMN IF NOT EXISTS q1_score INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS q2_score INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS q3_score INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS q4_score INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS retrieved_timestamp VARCHAR(64),
                        ADD COLUMN IF NOT EXISTS document_type VARCHAR(64) DEFAULT 'CERTIFICATE_OF_EXCELLENCE',
                        ADD COLUMN IF NOT EXISTS status VARCHAR(32) DEFAULT 'VALID',
                        ADD COLUMN IF NOT EXISTS principal_signature_version VARCHAR(32) DEFAULT 'v1',
                        ADD COLUMN IF NOT EXISTS hod_signature_version VARCHAR(32) DEFAULT 'v1',
                        ADD COLUMN IF NOT EXISTS verification_url VARCHAR(512),
                        ADD COLUMN IF NOT EXISTS pdf_path VARCHAR(512),
                        ADD COLUMN IF NOT EXISTS qr_path VARCHAR(512),
                        ADD COLUMN IF NOT EXISTS qr_code_path VARCHAR(512);
                    """,
                    """
                    ALTER TABLE notification_files
                        ADD COLUMN IF NOT EXISTS file_data TEXT;
                    """,
                    """
                    ALTER TABLE admin_audit_logs
                        ADD COLUMN IF NOT EXISTS audit_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS event_timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                        ADD COLUMN IF NOT EXISTS admin_user_id INTEGER,
                        ADD COLUMN IF NOT EXISTS admin_name VARCHAR(150),
                        ADD COLUMN IF NOT EXISTS admin_email VARCHAR(150),
                        ADD COLUMN IF NOT EXISTS admin_role VARCHAR(50) DEFAULT 'ADMIN',
                        ADD COLUMN IF NOT EXISTS access_level VARCHAR(50) DEFAULT 'LEVEL_1',
                        ADD COLUMN IF NOT EXISTS action VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS action_type VARCHAR(50) DEFAULT 'GENERAL',
                        ADD COLUMN IF NOT EXISTS action_classification VARCHAR(50) DEFAULT 'SECURITY_ACCESS',
                        ADD COLUMN IF NOT EXISTS status VARCHAR(30) DEFAULT 'SUCCESS',
                        ADD COLUMN IF NOT EXISTS severity VARCHAR(30) DEFAULT 'INFO',
                        ADD COLUMN IF NOT EXISTS target_type VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS target_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS resource_name VARCHAR(150),
                        ADD COLUMN IF NOT EXISTS route VARCHAR(255),
                        ADD COLUMN IF NOT EXISTS http_method VARCHAR(10),
                        ADD COLUMN IF NOT EXISTS ip_address VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS client_ip VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS ip_version VARCHAR(10) DEFAULT 'IPv4',
                        ADD COLUMN IF NOT EXISTS session_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS request_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS correlation_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS browser VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS browser_version VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS operating_system VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS device_type VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS user_agent_category VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS user_agent VARCHAR(500),
                        ADD COLUMN IF NOT EXISTS authentication_status VARCHAR(50) DEFAULT 'AUTHENTICATED',
                        ADD COLUMN IF NOT EXISTS authorization_result VARCHAR(50) DEFAULT 'ALLOWED',
                        ADD COLUMN IF NOT EXISTS permission_checked VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS risk_level VARCHAR(30) DEFAULT 'LOW',
                        ADD COLUMN IF NOT EXISTS denial_reason TEXT,
                        ADD COLUMN IF NOT EXISTS request_timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                        ADD COLUMN IF NOT EXISTS response_timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                        ADD COLUMN IF NOT EXISTS response_status INTEGER DEFAULT 200,
                        ADD COLUMN IF NOT EXISTS response_time_ms DOUBLE PRECISION DEFAULT 0.0,
                        ADD COLUMN IF NOT EXISTS trace_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS event_hash VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS previous_event_hash VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS integrity_status VARCHAR(30) DEFAULT 'VERIFIED',
                        ADD COLUMN IF NOT EXISTS institution_id VARCHAR(50) DEFAULT 'NEC',
                        ADD COLUMN IF NOT EXISTS institution_branding_version VARCHAR(50) DEFAULT 'v1.0',
                        ADD COLUMN IF NOT EXISTS institution_logo_reference VARCHAR(100) DEFAULT 'nandha_emblem.png',
                        ADD COLUMN IF NOT EXISTS description TEXT,
                        ADD COLUMN IF NOT EXISTS metadata_json JSONB,
                        ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
                    """,
                    """
                    ALTER TABLE weekly_sessions
                        ADD COLUMN IF NOT EXISTS academic_year VARCHAR(20) DEFAULT '2026-27',
                        ADD COLUMN IF NOT EXISTS week_number INTEGER,
                        ADD COLUMN IF NOT EXISTS session_code VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS session_date VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS contest_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS contest_name VARCHAR(150),
                        ADD COLUMN IF NOT EXISTS start_time VARCHAR(20) DEFAULT '08:00',
                        ADD COLUMN IF NOT EXISTS end_time VARCHAR(20) DEFAULT '09:30',
                        ADD COLUMN IF NOT EXISTS status VARCHAR(50) DEFAULT 'SCHEDULED',
                        ADD COLUMN IF NOT EXISTS baseline_snapshot_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS final_snapshot_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS total_students INTEGER DEFAULT 273,
                        ADD COLUMN IF NOT EXISTS official_participants INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS virtual_participants INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS not_participated INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS failed_verification INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS dataset_hash VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                        ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS finalized_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS manual_review_required_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS manual_review_reason TEXT,
                        ADD COLUMN IF NOT EXISTS last_successful_source_fetch TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS last_reconciliation_attempt TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS reconciliation_failure_count INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS last_error_code VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS last_error_message_safe TEXT,
                        ADD COLUMN IF NOT EXISTS finalization_method VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS finalized_by VARCHAR(150);
                    """,
                    """
                    ALTER TABLE leetcode_profile_stats
                        ADD COLUMN IF NOT EXISTS sync_status VARCHAR(50) DEFAULT 'not_started',
                        ADD COLUMN IF NOT EXISTS source VARCHAR(100) DEFAULT 'leetcode_public_profile',
                        ADD COLUMN IF NOT EXISTS last_verified_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS retry_count INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS fetch_duration DOUBLE PRECISION,
                        ADD COLUMN IF NOT EXISTS validation_status VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS error_code VARCHAR(50),
                        ADD COLUMN IF NOT EXISTS recent_contest_name VARCHAR(150),
                        ADD COLUMN IF NOT EXISTS recent_contest_score VARCHAR(20),
                        ADD COLUMN IF NOT EXISTS source_total_solved INTEGER,
                        ADD COLUMN IF NOT EXISTS derived_total_solved INTEGER;
                    """,
                    """
                    ALTER TABLE hod_snapshots
                        ADD COLUMN IF NOT EXISTS academic_year VARCHAR(20) DEFAULT '2026-27',
                        ADD COLUMN IF NOT EXISTS status VARCHAR(50) DEFAULT 'READY',
                        ADD COLUMN IF NOT EXISTS created_by VARCHAR(150) DEFAULT 'HOD / System',
                        ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP WITH TIME ZONE;
                    """,
                    """
                    ALTER TABLE weekly_public_results
                        ADD COLUMN IF NOT EXISTS data_fetch_status VARCHAR(50) DEFAULT 'DATA_UNAVAILABLE',
                        ADD COLUMN IF NOT EXISTS confidence VARCHAR(50) DEFAULT 'UNVERIFIED';
                    """,
                    """
                    ALTER TABLE sync_jobs
                        ADD COLUMN IF NOT EXISTS progress DOUBLE PRECISION DEFAULT 0.0,
                        ADD COLUMN IF NOT EXISTS processed_count INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS error_message TEXT;
                    """,
                    """
                    ALTER TABLE official_weekly_snapshots
                        ADD COLUMN IF NOT EXISTS is_superseded BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS superseded_by_id INTEGER;
                    """,
                    """
                    ALTER TABLE student_stat_snapshots
                        ADD COLUMN IF NOT EXISTS contest_global_ranking INTEGER,
                        ADD COLUMN IF NOT EXISTS delta_total INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS delta_easy INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS delta_medium INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS delta_hard INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS delta_rating DOUBLE PRECISION DEFAULT 0.0,
                        ADD COLUMN IF NOT EXISTS sync_run_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS source VARCHAR(50) DEFAULT 'sync',
                        ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT TRUE;
                    """,
                    """
                    ALTER TABLE email_otp_records
                        ADD COLUMN IF NOT EXISTS delivery_status VARCHAR(50) DEFAULT 'PENDING',
                        ADD COLUMN IF NOT EXISTS provider_message_id VARCHAR(255);
                    """,
                    """
                    ALTER TABLE email_dispatch_logs
                        ADD COLUMN IF NOT EXISTS email_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS report_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS session_id INTEGER,
                        ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(255),
                        ADD COLUMN IF NOT EXISTS recipient VARCHAR(150),
                        ADD COLUMN IF NOT EXISTS role VARCHAR(50) DEFAULT 'HOD',
                        ADD COLUMN IF NOT EXISTS subject VARCHAR(255),
                        ADD COLUMN IF NOT EXISTS dispatch_type VARCHAR(30) DEFAULT 'AUTOMATED',
                        ADD COLUMN IF NOT EXISTS provider VARCHAR(50) DEFAULT 'BREVO_API',
                        ADD COLUMN IF NOT EXISTS status VARCHAR(30) DEFAULT 'QUEUED',
                        ADD COLUMN IF NOT EXISTS attachment_count INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS total_attachment_bytes INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS error_message TEXT,
                        ADD COLUMN IF NOT EXISTS retry_count INTEGER DEFAULT 0,
                        ADD COLUMN IF NOT EXISTS sent_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE;
                    """,
                    """
                    ALTER TABLE faculty_action_queue
                        ADD COLUMN IF NOT EXISTS priority_score INTEGER DEFAULT 20,
                        ADD COLUMN IF NOT EXISTS signal_type VARCHAR(80) DEFAULT 'ROUTINE_MONITORING',
                        ADD COLUMN IF NOT EXISTS contest_id VARCHAR(60),
                        ADD COLUMN IF NOT EXISTS assigned_faculty_name VARCHAR(150),
                        ADD COLUMN IF NOT EXISTS due_date TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS follow_up_date TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS next_review_date TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS action_taken TEXT,
                        ADD COLUMN IF NOT EXISTS faculty_notes TEXT,
                        ADD COLUMN IF NOT EXISTS evidence_remarks TEXT,
                        ADD COLUMN IF NOT EXISTS is_escalated BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS escalated_to VARCHAR(150),
                        ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMP WITH TIME ZONE;
                    """,
                    """
                    ALTER TABLE messages
                        ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS read_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS edited_at TIMESTAMP WITH TIME ZONE,
                        ADD COLUMN IF NOT EXISTS is_edited BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS is_deleted_everyone BOOLEAN DEFAULT FALSE,
                        ADD COLUMN IF NOT EXISTS deleted_by_users TEXT DEFAULT '[]',
                        ADD COLUMN IF NOT EXISTS reply_to_message_id VARCHAR(100),
                        ADD COLUMN IF NOT EXISTS reactions TEXT DEFAULT '{}',
                        ADD COLUMN IF NOT EXISTS attachment_file_id VARCHAR(100);
                    """
                ]
                for stmt in migration_statements:
                    try:
                        conn.execute(sqlalchemy.text(stmt))
                    except Exception:
                        pass

                try:
                    conn.execute(sqlalchemy.text("""
                        UPDATE students
                        SET primary_leetcode_id = username
                        WHERE primary_leetcode_id IS NULL AND username IS NOT NULL;
                    """))
                except Exception:
                    pass

                idx_statements = [
                    "CREATE INDEX IF NOT EXISTS ix_students_primary_leetcode_id ON students (primary_leetcode_id);",
                    "CREATE INDEX IF NOT EXISTS ix_students_secondary_leetcode_id ON students (secondary_leetcode_id);",
                    "CREATE INDEX IF NOT EXISTS ix_leetcode_profile_stats_total_solved ON leetcode_profile_stats (total_solved);",
                    "CREATE INDEX IF NOT EXISTS ix_leetcode_profile_stats_sync_status ON leetcode_profile_stats (sync_status);",
                    "CREATE INDEX IF NOT EXISTS ix_faculty_student_assignments_faculty_id ON faculty_student_assignments (faculty_id);",
                    "CREATE INDEX IF NOT EXISTS ix_faculty_student_assignments_is_active ON faculty_student_assignments (is_active);",
                    "CREATE INDEX IF NOT EXISTS ix_admin_audit_logs_event_timestamp ON admin_audit_logs (event_timestamp);",
                    "CREATE INDEX IF NOT EXISTS ix_admin_audit_logs_audit_id ON admin_audit_logs (audit_id);",
                    "CREATE INDEX IF NOT EXISTS ix_student_stat_snapshots_student_captured ON student_stat_snapshots (student_id, captured_at);"
                ]
                for idx_stmt in idx_statements:
                    try:
                        conn.execute(sqlalchemy.text(idx_stmt))
                    except Exception:
                        pass
    except Exception as e:
        import logging
        logging.warning(f"PostgreSQL migration check completed: {e}")

    try:
        with engine.connect() as conn:
            # SQLite-only migrations (PRAGMA table_info, triggers, autoincrement)
            if engine.dialect.name == "sqlite":
                _run_sqlite_specific_migrations(conn)

            # weekly_public_results: ensure missing columns exist (PostgreSQL & SQLite safe)
            try:
                from sqlalchemy import inspect, text
                inspector = inspect(conn)
                if inspector.has_table("weekly_public_results"):
                    existing_cols = {c["name"] for c in inspector.get_columns("weekly_public_results")}
                    date_tz_type = "TIMESTAMP WITH TIME ZONE" if "postgresql" in engine.dialect.name.lower() else "DATETIME"
                    wpr_cols = [
                        ("participant_entry_time", date_tz_type),
                        ("participant_entry_time_source", "VARCHAR(50)"),
                        ("participant_entry_time_confidence", "VARCHAR(20)"),
                        ("participant_entry_time_method", "VARCHAR(50)"),
                        ("participant_entry_time_observed_at", date_tz_type),
                        ("q1_observed_seconds", "INTEGER"),
                        ("q2_observed_seconds", "INTEGER"),
                        ("q3_observed_seconds", "INTEGER"),
                        ("q4_observed_seconds", "INTEGER"),
                        ("q1_estimated_seconds", "INTEGER"),
                        ("q2_estimated_seconds", "INTEGER"),
                        ("q3_estimated_seconds", "INTEGER"),
                        ("q4_estimated_seconds", "INTEGER"),
                        ("q1_time_source", "VARCHAR(50)"),
                        ("q2_time_source", "VARCHAR(50)"),
                        ("q3_time_source", "VARCHAR(50)"),
                        ("q4_time_source", "VARCHAR(50)"),
                        ("timing_calculation_version", "VARCHAR(20)"),
                        ("timing_calculated_at", date_tz_type),
                        ("timing_confidence", "VARCHAR(20)")
                    ]
                    for col_name, col_type in wpr_cols:
                        if col_name not in existing_cols:
                            try:
                                conn.execute(text(f"ALTER TABLE weekly_public_results ADD COLUMN {col_name} {col_type}"))
                                conn.commit()
                                print(f"[DB Migration] Added missing column '{col_name}' to weekly_public_results table.")
                            except Exception as _e_wpr_col:
                                conn.rollback()
                                print(f"[DB Migration] Note: Could not add column '{col_name}' to weekly_public_results: {_e_wpr_col}")
            except Exception as _e_wpr:
                print(f"[DB Migration] weekly_public_results column migration note: {_e_wpr}")

            # report_cache: ensure missing columns exist (PostgreSQL & SQLite safe) 
            try:
                from sqlalchemy import inspect, text
                inspector = inspect(conn)
                if inspector.has_table("report_cache"):
                    existing_cols = {c["name"] for c in inspector.get_columns("report_cache")}
                    date_type = "TIMESTAMP" if "postgresql" in engine.dialect.name.lower() else "DATETIME"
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
                        ("generated_at", date_type),
                        ("expires_at", date_type),
                        ("generation_time_ms", "FLOAT"),
                        ("file_size_bytes", "INTEGER"),
                        ("error_message", "TEXT"),
                    ]
                    for col_name, col_type in report_cache_cols:
                        if col_name not in existing_cols:
                            try:
                                conn.execute(text(f"ALTER TABLE report_cache ADD COLUMN {col_name} {col_type}"))
                                conn.commit()
                                print(f"[DB Migration] Added missing column '{col_name}' to report_cache table.")
                            except Exception as _e_rc_col:
                                conn.rollback()
                                print(f"[DB Migration] Note: Could not add column '{col_name}' to report_cache: {_e_rc_col}")
            except Exception as _e_rc:
                print(f"[DB Migration] report_cache column migration note: {_e_rc}")

            # certificate_records: ensure missing columns exist (PostgreSQL & SQLite safe)
            try:
                from sqlalchemy import inspect, text
                inspector = inspect(conn)
                if inspector.has_table("certificate_records"):
                    existing_cols = {c["name"] for c in inspector.get_columns("certificate_records")}
                    cert_cols = [
                        ("contest_id", "VARCHAR(64)"),
                        ("contest_name", "VARCHAR(128)"),
                        ("leetcode_username", "VARCHAR(128)"),
                        ("participation_status", "VARCHAR(64)"),
                        ("problems_solved", "VARCHAR(64)"),
                        ("contest_score", "VARCHAR(32)"),
                        ("contest_rank", "VARCHAR(32)"),
                        ("contest_rating", "VARCHAR(32)"),
                        ("q1_score", "INTEGER DEFAULT 0"),
                        ("q2_score", "INTEGER DEFAULT 0"),
                        ("q3_score", "INTEGER DEFAULT 0"),
                        ("q4_score", "INTEGER DEFAULT 0"),
                        ("retrieved_timestamp", "VARCHAR(64)"),
                        ("sha_hash", "VARCHAR(128)"),
                        ("certificate_code", "VARCHAR(64)"),
                        ("document_type", "VARCHAR(64) DEFAULT 'CERTIFICATE_OF_EXCELLENCE'"),
                        ("status", "VARCHAR(32) DEFAULT 'VALID'"),
                        ("principal_signature_version", "VARCHAR(32) DEFAULT 'v1'"),
                        ("hod_signature_version", "VARCHAR(32) DEFAULT 'v1'"),
                        ("verification_url", "VARCHAR(512)"),
                        ("pdf_path", "VARCHAR(512)"),
                        ("qr_path", "VARCHAR(512)"),
                        ("qr_code_path", "VARCHAR(512)")
                    ]
                    for col_name, col_type in cert_cols:
                        if col_name not in existing_cols:
                            try:
                                conn.execute(text(f"ALTER TABLE certificate_records ADD COLUMN {col_name} {col_type}"))
                                conn.commit()
                                print(f"[DB Migration] Added missing column '{col_name}' to certificate_records table.")
                            except Exception as _e_cert_col:
                                conn.rollback()
                                print(f"[DB Migration] Note: Could not add column '{col_name}' to certificate_records: {_e_cert_col}")
            except Exception as _e_cert:
                print(f"[DB Migration] certificate_records column migration note: {_e_cert}")

            # admin_audit_logs: ensure missing columns exist (PostgreSQL & SQLite safe)
            try:
                from sqlalchemy import inspect, text
                inspector = inspect(conn)
                if inspector.has_table("admin_audit_logs"):
                    existing_cols = {c["name"] for c in inspector.get_columns("admin_audit_logs")}
                    date_tz_type = "TIMESTAMP WITH TIME ZONE" if "postgresql" in engine.dialect.name.lower() else "DATETIME"
                    audit_cols = [
                        ("audit_id", "VARCHAR(100)"),
                        ("event_timestamp", date_tz_type),
                        ("access_level", "VARCHAR(50) DEFAULT 'LEVEL_1'"),
                        ("action_classification", "VARCHAR(50) DEFAULT 'SECURITY_ACCESS'"),
                        ("severity", "VARCHAR(30) DEFAULT 'INFO'"),
                        ("resource_name", "VARCHAR(150)"),
                        ("route", "VARCHAR(255)"),
                        ("http_method", "VARCHAR(10)"),
                        ("client_ip", "VARCHAR(50)"),
                        ("ip_version", "VARCHAR(10) DEFAULT 'IPv4'"),
                        ("session_id", "VARCHAR(100)"),
                        ("request_id", "VARCHAR(100)"),
                        ("correlation_id", "VARCHAR(100)"),
                        ("browser", "VARCHAR(100)"),
                        ("browser_version", "VARCHAR(50)"),
                        ("operating_system", "VARCHAR(100)"),
                        ("device_type", "VARCHAR(50)"),
                        ("user_agent_category", "VARCHAR(100)"),
                        ("authentication_status", "VARCHAR(50) DEFAULT 'AUTHENTICATED'"),
                        ("authorization_result", "VARCHAR(50) DEFAULT 'ALLOWED'"),
                        ("permission_checked", "VARCHAR(100)"),
                        ("risk_level", "VARCHAR(30) DEFAULT 'LOW'"),
                        ("denial_reason", "TEXT"),
                        ("request_timestamp", date_tz_type),
                        ("response_timestamp", date_tz_type),
                        ("response_status", "INTEGER DEFAULT 200"),
                        ("response_time_ms", "FLOAT DEFAULT 15.0"),
                        ("trace_id", "VARCHAR(100)"),
                        ("event_hash", "VARCHAR(64)"),
                        ("previous_event_hash", "VARCHAR(64)"),
                        ("integrity_status", "VARCHAR(30) DEFAULT 'VERIFIED'"),
                        ("institution_id", "VARCHAR(100) DEFAULT 'NEC_AUTONOMOUS_001'"),
                        ("institution_branding_version", "VARCHAR(50) DEFAULT 'v2026.1'"),
                        ("institution_logo_reference", "VARCHAR(255) DEFAULT 'assets/nec_logo.png'"),
                        ("description", "TEXT"),
                        ("metadata_json", "TEXT")
                    ]
                    for col_name, col_type in audit_cols:
                        if col_name not in existing_cols:
                            try:
                                conn.execute(text(f"ALTER TABLE admin_audit_logs ADD COLUMN {col_name} {col_type}"))
                                conn.commit()
                                print(f"[DB Migration] Added missing column '{col_name}' to admin_audit_logs table.")
                            except Exception as _e_audit_col:
                                conn.rollback()
                                print(f"[DB Migration] Note: Could not add column '{col_name}' to admin_audit_logs: {_e_audit_col}")
            except Exception as _e_audit:
                print(f"[DB Migration] admin_audit_logs column migration note: {_e_audit}")


            # Performance Indexes Creation (Universal for both SQLite and PostgreSQL)
            indexes = [
                ("idx_students_dept_year", "CREATE INDEX IF NOT EXISTS idx_students_dept_year ON students(department_id, year_level)"),
                ("idx_students_is_active", "CREATE INDEX IF NOT EXISTS idx_students_is_active ON students(is_active)"),
                ("idx_students_name", "CREATE INDEX IF NOT EXISTS idx_students_name ON students(name)"),
                ("idx_students_reg_no", "CREATE INDEX IF NOT EXISTS idx_students_reg_no ON students(reg_no)"),
                ("idx_students_username", "CREATE INDEX IF NOT EXISTS idx_students_username ON students(username)"),
                ("idx_students_email", "CREATE INDEX IF NOT EXISTS idx_students_email ON students(email)"),
                ("idx_students_department_id", "CREATE INDEX IF NOT EXISTS idx_students_department_id ON students(department_id)"),
                ("idx_students_year_level", "CREATE INDEX IF NOT EXISTS idx_students_year_level ON students(year_level)"),
                ("idx_users_email", "CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)"),
                ("idx_users_role", "CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)"),
                ("idx_users_department_id", "CREATE INDEX IF NOT EXISTS idx_users_department_id ON users(department_id)"),
                ("idx_faculty_assign_fac_stud", "CREATE INDEX IF NOT EXISTS idx_faculty_assign_fac_stud ON faculty_student_assignments(faculty_id, student_id)"),
                ("idx_faculty_assign_stud", "CREATE INDEX IF NOT EXISTS idx_faculty_assign_stud ON faculty_student_assignments(student_id)"),
                ("idx_profile_stats_student_id", "CREATE INDEX IF NOT EXISTS idx_profile_stats_student_id ON leetcode_profile_stats(student_id)"),
                ("idx_profile_stats_total_solved", "CREATE INDEX IF NOT EXISTS idx_profile_stats_total_solved ON leetcode_profile_stats(total_solved)"),
                ("idx_profile_stats_contest_rating", "CREATE INDEX IF NOT EXISTS idx_profile_stats_contest_rating ON leetcode_profile_stats(contest_rating)"),
                ("idx_profile_stats_sync_status", "CREATE INDEX IF NOT EXISTS idx_profile_stats_sync_status ON leetcode_profile_stats(sync_status)"),
                ("idx_profile_stats_sync_solved", "CREATE INDEX IF NOT EXISTS idx_profile_stats_sync_solved ON leetcode_profile_stats(sync_status, total_solved)"),
                ("idx_weekly_public_sess_stud", "CREATE INDEX IF NOT EXISTS idx_weekly_public_sess_stud ON weekly_public_results(session_id, student_id)"),
                ("idx_weekly_public_sess_reg", "CREATE INDEX IF NOT EXISTS idx_weekly_public_sess_reg ON weekly_public_results(session_id, reg_no)"),
                ("idx_weekly_public_sess_status", "CREATE INDEX IF NOT EXISTS idx_weekly_public_sess_status ON weekly_public_results(session_id, participation_status)"),
                ("idx_weekly_public_sess_solved_rank", "CREATE INDEX IF NOT EXISTS idx_weekly_public_sess_solved_rank ON weekly_public_results(session_id, total_contest_solved, contest_rank)"),
                ("idx_weekly_public_sess_questions", "CREATE INDEX IF NOT EXISTS idx_weekly_public_sess_questions ON weekly_public_results(session_id, q1, q2, q3, q4)"),
                ("idx_weekly_public_solved", "CREATE INDEX IF NOT EXISTS idx_weekly_public_solved ON weekly_public_results(total_contest_solved)"),
                ("idx_weekly_virtual_sess_stud", "CREATE INDEX IF NOT EXISTS idx_weekly_virtual_sess_stud ON weekly_virtual_results(session_id, student_id)"),
                ("idx_weekly_prog_stud_id", "CREATE INDEX IF NOT EXISTS idx_weekly_prog_stud_id ON weekly_student_progress(student_id)"),
                ("idx_weekly_prog_college_rank", "CREATE INDEX IF NOT EXISTS idx_weekly_prog_college_rank ON weekly_student_progress(college_rank)"),
                ("idx_weekly_prog_total_solved", "CREATE INDEX IF NOT EXISTS idx_weekly_prog_total_solved ON weekly_student_progress(total_solved)"),
                ("idx_email_otp_email_hash", "CREATE INDEX IF NOT EXISTS idx_email_otp_email_hash ON email_otp_records(email_hash)"),
                ("idx_email_otp_request_id", "CREATE INDEX IF NOT EXISTS idx_email_otp_request_id ON email_otp_records(request_id)"),
                ("idx_email_otp_created_at", "CREATE INDEX IF NOT EXISTS idx_email_otp_created_at ON email_otp_records(created_at)"),
                ("idx_admin_sessions_token_hash", "CREATE INDEX IF NOT EXISTS idx_admin_sessions_token_hash ON admin_sessions(token_hash)"),
                ("idx_admin_sessions_expires_at", "CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at ON admin_sessions(expires_at)"),
                ("idx_audit_user_timestamp", "CREATE INDEX IF NOT EXISTS idx_audit_user_timestamp ON admin_audit_logs(user_id, event_timestamp)"),
                ("idx_audit_admin_user_id", "CREATE INDEX IF NOT EXISTS idx_audit_admin_user_id ON admin_audit_logs(admin_user_id, id)"),
                ("idx_audit_admin_user_ts", "CREATE INDEX IF NOT EXISTS idx_audit_admin_user_ts ON admin_audit_logs(admin_user_id, event_timestamp)"),
                ("idx_audit_event_timestamp", "CREATE INDEX IF NOT EXISTS idx_audit_event_timestamp ON admin_audit_logs(event_timestamp)"),
                ("idx_audit_trace_id", "CREATE INDEX IF NOT EXISTS idx_audit_trace_id ON admin_audit_logs(trace_id)"),
                ("idx_audit_correlation_id", "CREATE INDEX IF NOT EXISTS idx_audit_correlation_id ON admin_audit_logs(correlation_id)"),
                ("idx_cert_verification_code", "CREATE INDEX IF NOT EXISTS idx_cert_verification_code ON certificate_records(verification_code)"),
                ("idx_cert_trace_id", "CREATE INDEX IF NOT EXISTS idx_cert_trace_id ON certificate_records(trace_id)"),
                ("idx_scp_stud_contest", "CREATE INDEX IF NOT EXISTS idx_scp_stud_contest ON student_contest_participations(student_id, contest_id)"),
                ("idx_msg_conv_created", "CREATE INDEX IF NOT EXISTS idx_msg_conv_created ON messages(conversation_id, created_at)"),
                ("idx_msg_conv_status", "CREATE INDEX IF NOT EXISTS idx_msg_conv_status ON messages(conversation_id, status)"),
                ("idx_msg_message_id", "CREATE INDEX IF NOT EXISTS idx_msg_message_id ON messages(message_id)"),
                ("idx_conv_participants", "CREATE INDEX IF NOT EXISTS idx_conv_participants ON conversations(participant_1_id, participant_2_id)"),
                ("idx_notif_recip_read", "CREATE INDEX IF NOT EXISTS idx_notif_recip_read ON notification_records(recipient_user_id, is_read, created_at)"),
                ("idx_notif_event_id", "CREATE INDEX IF NOT EXISTS idx_notif_event_id ON notification_records(event_id)"),
                ("idx_fcm_user_active", "CREATE INDEX IF NOT EXISTS idx_fcm_user_active ON fcm_devices(user_id, is_active)"),
                ("idx_notif_pref_user", "CREATE INDEX IF NOT EXISTS idx_notif_pref_user ON notification_preferences(user_id)")
            ]
            for idx_name, idx_sql in indexes:
                try:
                    conn.execute(sqlalchemy.text(idx_sql))
                except Exception:
                    pass
            conn.commit()
            print("[DB Migration] Performance indexes verified/created successfully.")

            # Dynamic ORM Schema Auto-Sync: Ensure all model table columns exist in DB
            try:
                from backend.models import Base
                from sqlalchemy import inspect, text, String, Text, VARCHAR, Enum, Integer, BigInteger, SmallInteger, Boolean, Float, Numeric, DateTime, Date, Time, JSON

                inspector = inspect(conn)
                is_pg = "postgresql" in engine.dialect.name.lower() or "postgres" in engine.dialect.name.lower()

                def _get_sql_type(col):
                    c_type = type(col.type)
                    if issubclass(c_type, (String, Text, VARCHAR, Enum)):
                        return "VARCHAR(255)" if is_pg else "TEXT"
                    elif issubclass(c_type, (Integer, BigInteger, SmallInteger)):
                        return "INTEGER"
                    elif issubclass(c_type, (Boolean,)):
                        return "BOOLEAN DEFAULT FALSE" if is_pg else "BOOLEAN DEFAULT 0"
                    elif issubclass(c_type, (Float, Numeric)):
                        return "FLOAT"
                    elif issubclass(c_type, (DateTime, Date, Time)):
                        return "TIMESTAMP WITH TIME ZONE" if is_pg else "DATETIME"
                    elif issubclass(c_type, (JSON,)):
                        return "JSONB" if is_pg else "TEXT"
                    return "TEXT"

                for table_name, table in Base.metadata.tables.items():
                    if not inspector.has_table(table_name):
                        continue
                    existing_cols = {c["name"] for c in inspector.get_columns(table_name)}
                    for col in table.columns:
                        if col.name not in existing_cols:
                            sql_type = _get_sql_type(col)
                            if is_pg:
                                sql = f"ALTER TABLE {table_name} ADD COLUMN IF NOT EXISTS {col.name} {sql_type}"
                            else:
                                sql = f"ALTER TABLE {table_name} ADD COLUMN {col.name} {sql_type}"
                            try:
                                conn.execute(text(sql))
                                conn.commit()
                                print(f"[DB Auto-Sync] Added missing column '{col.name}' ({sql_type}) to table '{table_name}'.")
                            except Exception as _sync_err:
                                print(f"[DB Auto-Sync Note] Could not add '{col.name}' to '{table_name}': {_sync_err}")
            except Exception as _e_sync:
                print(f"[DB Auto-Sync Error] {_e_sync}")
    except Exception as e:
        print(f"[DB Migration] Warning: {e}")

    # Ensure PostgreSQL / Supabase also receives all performance indexes
    if "sqlite" not in db_url:
        try:
            with engine.connect() as pg_conn:
                pg_indexes = [
                    "CREATE INDEX IF NOT EXISTS idx_students_dept_year ON students(department_id, year_level)",
                    "CREATE INDEX IF NOT EXISTS idx_students_is_active ON students(is_active)",
                    "CREATE INDEX IF NOT EXISTS idx_students_name ON students(name)",
                    "CREATE INDEX IF NOT EXISTS idx_students_reg_no ON students(reg_no)",
                    "CREATE INDEX IF NOT EXISTS idx_students_username ON students(username)",
                    "CREATE INDEX IF NOT EXISTS idx_students_email ON students(email)",
                    "CREATE INDEX IF NOT EXISTS idx_students_department_id ON students(department_id)",
                    "CREATE INDEX IF NOT EXISTS idx_students_year_level ON students(year_level)",
                    "CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)",
                    "CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)",
                    "CREATE INDEX IF NOT EXISTS idx_users_department_id ON users(department_id)",
                    "CREATE INDEX IF NOT EXISTS idx_profile_stats_student_id ON leetcode_profile_stats(student_id)",
                    "CREATE INDEX IF NOT EXISTS idx_profile_stats_total_solved ON leetcode_profile_stats(total_solved)",
                    "CREATE INDEX IF NOT EXISTS idx_profile_stats_contest_rating ON leetcode_profile_stats(contest_rating)",
                    "CREATE INDEX IF NOT EXISTS idx_profile_stats_sync_status ON leetcode_profile_stats(sync_status)",
                    "CREATE INDEX IF NOT EXISTS idx_weekly_public_sess_stud ON weekly_public_results(session_id, student_id)",
                    "CREATE INDEX IF NOT EXISTS idx_weekly_public_sess_reg ON weekly_public_results(session_id, reg_no)",
                    "CREATE INDEX IF NOT EXISTS idx_weekly_public_sess_status ON weekly_public_results(session_id, participation_status)",
                    "CREATE INDEX IF NOT EXISTS idx_weekly_public_sess_solved_rank ON weekly_public_results(session_id, total_contest_solved, contest_rank)",
                    "CREATE INDEX IF NOT EXISTS idx_weekly_public_sess_questions ON weekly_public_results(session_id, q1, q2, q3, q4)",
                    "CREATE INDEX IF NOT EXISTS idx_weekly_virtual_sess_stud ON weekly_virtual_results(session_id, student_id)",
                    "CREATE INDEX IF NOT EXISTS idx_weekly_prog_stud_id ON weekly_student_progress(student_id)",
                    "CREATE INDEX IF NOT EXISTS idx_email_otp_email_hash ON email_otp_records(email_hash)",
                    "CREATE INDEX IF NOT EXISTS idx_email_otp_request_id ON email_otp_records(request_id)",
                    "CREATE INDEX IF NOT EXISTS idx_email_otp_created_at ON email_otp_records(created_at)",
                    "CREATE INDEX IF NOT EXISTS idx_admin_sessions_token_hash ON admin_sessions(token_hash)",
                    "CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at ON admin_sessions(expires_at)",
                    "CREATE INDEX IF NOT EXISTS idx_audit_admin_user_id ON admin_audit_logs(admin_user_id, id)",
                    "CREATE INDEX IF NOT EXISTS idx_audit_admin_user_ts ON admin_audit_logs(admin_user_id, event_timestamp)",
                    "CREATE INDEX IF NOT EXISTS idx_msg_conv_created ON messages(conversation_id, created_at)",
                    "CREATE INDEX IF NOT EXISTS idx_msg_conv_status ON messages(conversation_id, status)",
                    "CREATE INDEX IF NOT EXISTS idx_msg_message_id ON messages(message_id)",
                    "CREATE INDEX IF NOT EXISTS idx_conv_participants ON conversations(participant_1_id, participant_2_id)",
                    "CREATE INDEX IF NOT EXISTS idx_notif_recip_read ON notification_records(recipient_user_id, is_read, created_at)",
                    "CREATE INDEX IF NOT EXISTS idx_notif_event_id ON notification_records(event_id)",
                    "CREATE INDEX IF NOT EXISTS idx_fcm_user_active ON fcm_devices(user_id, is_active)",
                    "CREATE INDEX IF NOT EXISTS idx_notif_pref_user ON notification_preferences(user_id)"
                ]
                for pgi in pg_indexes:
                    try:
                        pg_conn.execute(sqlalchemy.text(pgi))
                    except Exception:
                        pass
                pg_conn.commit()
                print("[DB Migration] PostgreSQL / Supabase performance indexes ensured.")
        except Exception as _pge:
            print(f"[DB Migration] PostgreSQL index note: {_pge}")

        # Ensure all PostgreSQL auto-increment sequences are aligned with MAX(id)
        if "postgresql" in db_url or "postgres" in db_url:
            try:
                with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as pg_conn:
                    try:
                        pg_conn.execute(sqlalchemy.text("""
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
                    except Exception:
                        pass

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
                            pg_conn.execute(sqlalchemy.text(f"""
                                SELECT setval(
                                    pg_get_serial_sequence('"{seq_t}"', 'id'),
                                    GREATEST(COALESCE((SELECT MAX(id) FROM "{seq_t}"), 1), 1),
                                    COALESCE((SELECT MAX(id) FROM "{seq_t}"), 0) > 0
                                );
                            """))
                        except Exception:
                            pass
                print("[DB Migration] PostgreSQL primary key sequences verified & synchronized.")
            except Exception as _seq_err:
                print(f"[DB Migration] Sequence sync note: {_seq_err}")

    _retire_legacy_face_biometrics()

# Migrations are deferred to FastAPI lifespan in main.py to prevent blocking port binding.
def _retire_legacy_face_biometrics() -> None:
    """
    Security remediation: purge all stored numeric face descriptors, disable
    deprecated Face ID flags, and revoke any active sessions for previously
    enrolled accounts so stale tokens issued via Face ID cannot persist.
    """
    import datetime as _dt
    try:
        from sqlalchemy import or_
        from backend.models import User, AdminSession
        db = SessionLocal()
        try:
            affected = db.query(User.id).filter(
                or_(
                    User.face_id_enabled == True,
                    User.face_descriptor.isnot(None),
                    User.face_enrolled_at.isnot(None),
                )
            ).all()
            affected_ids = [row[0] for row in affected]
            if not affected_ids:
                return
            now = _dt.datetime.now(_dt.timezone.utc)
            revoked = (
                db.query(AdminSession)
                .filter(AdminSession.user_id.in_(affected_ids), AdminSession.revoked_at.is_(None))
                .update({"revoked_at": now}, synchronize_session=False)
            )
            db.query(User).filter(User.id.in_(affected_ids)).update(
                {"face_id_enabled": False, "face_descriptor": None, "face_enrolled_at": None},
                synchronize_session=False,
            )
            db.commit()
            print(f"[DB Security] Purged legacy face descriptors for {len(affected_ids)} user(s) and revoked {revoked} active session(s).")
        except Exception as _face_err:
            db.rollback()
            print(f"[DB Security Note] Legacy face descriptor purge skipped: {_face_err}")
        finally:
            db.close()
    except Exception as _outer_err:
        print(f"[DB Security Note] Could not run legacy face purge: {_outer_err}")


if __name__ == "__main__":
    print("[DB] Running migrations manually...")
    run_migrations()
    print("[DB] Migrations completed successfully.")
