from unittest.mock import patch
from fastapi.testclient import TestClient

from backend.database import SessionLocal
from backend.models import User
from backend.routes.auth import get_password_hash
from backend.services.email_service import _is_email_allowed_by_policy
from backend.services.emergency_alert_service import (
    _ACTIVE_FAULTS,
    _LAST_ALERT_SENT_AT,
    broadcast_incident_to_all_people,
    get_recent_incidents,
    report_emergency_fault,
    resolve_emergency_fault,
)


def test_emergency_email_policy_allows_emergency_and_notice_subjects():
    assert _is_email_allowed_by_policy("URGENT: Server / System Emergency Alert (SERVER)") is True
    assert _is_email_allowed_by_policy("Important Service Notice - Nandha LeetCode") is True


def test_fault_only_deduplication_and_header_footer_template():
    _ACTIVE_FAULTS.clear()
    _LAST_ALERT_SENT_AT.clear()
    captured_emails = []

    def fake_send_email(recipient, subject, html_body, attachments=None, text_body=None):
        captured_emails.append({
            "recipient": recipient,
            "subject": subject,
            "html": html_body,
            "text": text_body,
        })
        return True, "MOCK_OK"

    with patch("backend.services.email_service.send_email", side_effect=fake_send_email), \
         patch("backend.services.notification_service.NotificationService.emit_event", return_value={"success": True, "fcm_dispatched": 1}):

        # is_test=True bypasses PYTEST_CURRENT_TEST skip for unit verification while blocking=True runs inline
        first = report_emergency_fault(
            fault_key="unit_test_leetcode_down",
            subsystem="LEETCODE_API",
            summary="LeetCode API outage simulation",
            error_detail="HTTP 503 Service Unavailable",
            endpoint="https://leetcode.com/graphql",
            severity="CRITICAL",
            is_test=False,
            blocking=True,
        )
        # Outside PYTEST_CURRENT_TEST suppression test: explicitly simulate non-test by patching _is_test_environment
        assert first["triggered"] is False  # skipped automatically during pytest unless is_test=True or env patched

    with patch("backend.services.emergency_alert_service._is_test_environment", return_value=False), \
         patch("backend.services.email_service.send_email", side_effect=fake_send_email), \
         patch("backend.services.notification_service.NotificationService.emit_event", return_value={"success": True, "fcm_dispatched": 1}):

        r1 = report_emergency_fault(
            fault_key="unit_test_db_fault",
            subsystem="DATABASE",
            summary="Primary DB connection failure",
            error_detail="FATAL connection limit reached",
            endpoint="SQL Engine",
            severity="CRITICAL",
            blocking=True,
        )
        assert r1["triggered"] is True
        assert len(captured_emails) >= 1
        html = captured_emails[0]["html"]
        # Official Header, Footer & 1-Click Send to All People CTA must be present
        assert 'class="header"' in html
        assert 'class="footer"' in html
        assert "NANDHA ENGINEERING COLLEGE" in html.upper()
        assert "LeetCode Intelligence System" in html
        assert "All rights reserved." in html
        assert "Auto-Fix &amp; Resolve Problem" in html
        assert "Stop / Mute Future Alerts" in html
        assert "Broadcast Notice to Staff" in html
        assert "Header/Footer" not in html
        assert "Send Same Notice to All People" not in html
        assert f"#/system-health?incident_id={r1['incident_id']}" in html

        # Repeating same fault while still down MUST be deduplicated (zero spam)
        count_before = len(captured_emails)
        r2 = report_emergency_fault(
            fault_key="unit_test_db_fault",
            subsystem="DATABASE",
            summary="Primary DB connection failure",
            error_detail="FATAL connection limit reached",
            blocking=True,
        )
        assert r2["triggered"] is False
        assert r2["reason"] == "deduplicated_cooldown_active"
        assert len(captured_emails) == count_before

        # Clearing fault silently marks healthy again without sending email
        resolve_emergency_fault("unit_test_db_fault")
        assert len(captured_emails) == count_before


def test_emergency_alerts_endpoints_and_broadcast_all_rbac(client: TestClient):
    db = SessionLocal()
    try:
        admin = db.query(User).filter(User.role.ilike("admin")).first()
        assert admin is not None
        pw = "EmergencyTest@2026!"
        admin.hashed_password = get_password_hash(pw)
        admin.is_active = True
        db.commit()
        admin_user = admin.username or admin.email
    finally:
        db.close()

    headers = {
        "Origin": "https://nandha-leetcode.duckdns.org",
        "X-Real-IP": "49.205.88.77",
    }
    login_res = client.post("/api/auth/login", json={"username": admin_user, "password": pw}, headers=headers)
    assert login_res.status_code == 200
    tok = login_res.json()["access_token"]
    auth_headers = {**headers, "Authorization": f"Bearer {tok}"}

    with patch("backend.services.email_service.send_email", return_value=(True, "OK")), \
         patch("backend.services.notification_service.NotificationService.emit_event", return_value={"success": True, "fcm_dispatched": 3, "created_count": 5}):

        test_res = client.post(
            "/api/system/emergency-alerts/test",
            json={"subsystem": "SERVER", "summary": "Test crash recovery alert"},
            headers=auth_headers,
        )
        assert test_res.status_code == 200
        inc_id = test_res.json()["incident_id"]
        assert inc_id.startswith("INC-")

        list_res = client.get("/api/system/emergency-alerts", headers=auth_headers)
        assert list_res.status_code == 200
        assert any(i["incident_id"] == inc_id for i in list_res.json()["incidents"])

        bcast_res = client.post(
            "/api/system/emergency-alerts/broadcast-all",
            json={
                "incident_id": inc_id,
                "title": "Temporary Service Notice: Maintenance Update",
                "message": "Portal sync will resume within 5 minutes.",
                "audience": "ALL_PEOPLE",
                "send_email": True,
                "send_push": True,
            },
            headers=auth_headers,
        )
        assert bcast_res.status_code == 200
        bdata = bcast_res.json()
        assert bdata["success"] is True
        assert bdata["header_and_footer_verified"] is True
        assert bdata["email_queued_count"] >= 1
        assert bdata["push_dispatched"] == 3

        incidents = get_recent_incidents(limit=10)
        matched = next(i for i in incidents if i["incident_id"] == inc_id)
        assert matched["broadcast_sent"] is True

        # Auto-heal endpoint resets fault, verifies DB connectivity & marks resolved
        heal_res = client.post(f"/api/system/emergency-alerts/{inc_id}/heal", headers=auth_headers)
        assert heal_res.status_code == 200
        hdata = heal_res.json()
        assert hdata["success"] is True
        assert hdata["post_heal_health"]["db_ok"] is True
        assert hdata["post_heal_health"]["system_normal"] is True

        # Cut-off / Mute rule stops repeated identical fault alerts forever until unmuted
        mute_res = client.post(
            "/api/system/emergency-alerts/mute",
            json={"fault_key": "noisy_test_fault", "forever": True, "reason": "Stop repeat noise"},
            headers=auth_headers,
        )
        assert mute_res.status_code == 200

    with patch("backend.services.emergency_alert_service._is_test_environment", return_value=False):
        suppressed = report_emergency_fault(
            fault_key="noisy_test_fault",
            subsystem="LEETCODE_API",
            summary="Should stay silenced",
            blocking=True,
        )
        assert suppressed["triggered"] is False
        assert suppressed["reason"] == "muted_by_admin_rule"

    # Unmute & HMAC Email Quick Action console test
    unmute_res = client.post(
        "/api/system/emergency-alerts/unmute",
        json={"fault_key": "noisy_test_fault"},
        headers=auth_headers,
    )
    assert unmute_res.status_code == 200 and unmute_res.json()["removed"] is True

    from backend.services.emergency_alert_service import generate_email_action_token
    tok_action = generate_email_action_token(inc_id, "hmac_test_fault")
    # GET is prefetcher-safe (must not mutate or error)
    get_console = client.get(f"/api/system/emergency-alerts/email-action?token={tok_action}&intent=resolve_and_heal")
    assert get_console.status_code == 200
    assert "Auto-Fix &amp; Resolve Problem Now" in get_console.text
    assert "DOMContentLoaded" in get_console.text

    # Tampered token must fail with 400
    bad_post = client.post("/api/system/emergency-alerts/email-action", json={"token": "bad.sig", "action": "mute_forever"})
    assert bad_post.status_code == 400

    # Valid resolve_and_heal via email-action works without Origin/Referer and returns post_heal_health normal check
    heal_post = client.post("/api/system/emergency-alerts/email-action", json={"token": tok_action, "action": "resolve_and_heal"})
    assert heal_post.status_code == 200 and heal_post.json()["post_heal_health"]["db_ok"] is True

    # Valid POST executes permanent cut-off
    good_post = client.post("/api/system/emergency-alerts/email-action", json={"token": tok_action, "action": "mute_forever"})
    assert good_post.status_code == 200 and good_post.json()["success"] is True

    # Clean up unmute
    client.post("/api/system/emergency-alerts/unmute", json={"fault_key": "hmac_test_fault"}, headers=auth_headers)


def test_deterministic_patch_generation_and_atomic_apply_rollback(tmp_path):
    """Verifies traceback extraction -> AST-verified patch generation -> apply + py_compile + rollback."""
    from pathlib import Path
    from backend.services.auto_remediation_engine import REPO_ROOT, analyze_and_prepare_fix, apply_verified_code_patch, rollback_patch_backup

    # Create a temporary test module strictly inside backend/services for end-to-end safety testing, then delete it in finally
    sandbox_mod = REPO_ROOT / "backend" / "services" / "_tmp_patch_verify_sample.py"
    sandbox_mod.write_text("def broken_fn(data: dict):\n    return data['missing_col']\n", encoding="utf-8")
    try:
        fake_tb = (
            'Traceback (most recent call last):\n'
            f'  File "{sandbox_mod}", line 2, in broken_fn\n'
            "    return data['missing_col']\n"
            "KeyError: 'missing_col'\n"
        )
        diag = analyze_and_prepare_fix(
            subsystem="API_SERVER",
            summary="Unhandled KeyError in broken_fn",
            error_detail="KeyError: 'missing_col'",
            traceback_text=fake_tb,
            auto_heal_runtime=False,
        )
        assert diag["error_category"] == "CODE_NULL_OR_KEY_ERROR"
        patch = diag["proposed_patch"]
        assert patch is not None
        assert patch["syntax_verified"] is True
        assert ".get('missing_col')" in patch["replace_block"]

        applied = apply_verified_code_patch(patch, actor="Pytest")
        assert applied["success"] is True
        assert ".get('missing_col')" in sandbox_mod.read_text(encoding="utf-8")

        rolled = rollback_patch_backup(patch["file_rel"], applied["backup_file"])
        assert rolled["success"] is True
        assert "data['missing_col']" in sandbox_mod.read_text(encoding="utf-8")
    finally:
        # Remove temporary sample module and backup files cleanly
        for p in sandbox_mod.parent.glob("_tmp_patch_verify_sample.py*"):
            p.unlink(missing_ok=True)


def test_broadcast_role_dept_year_filtering_and_synthetic_exclusion():
    """Verifies granular PLC/STC/HOD/Faculty/Student filtering, Dept+Year filter, and synthetic exclusion."""
    from backend.models import Department, Student
    from backend.services.emergency_alert_service import _normalize_staff_role_bucket, resolve_broadcast_audience

    assert _normalize_staff_role_bucket("Placement Coordinator") == "PLC"
    assert _normalize_staff_role_bucket("Student Coordinator") == "STC"
    assert _normalize_staff_role_bucket("Department HOD") == "HOD"
    assert _normalize_staff_role_bucket("Faculty Mentor") == "FACULTY"
    assert _normalize_staff_role_bucket("Principal") == "PRINCIPAL"
    assert _normalize_staff_role_bucket("Management") == "MANAGEMENT"
    assert _normalize_staff_role_bucket("Super Admin") == "ADMIN"

    db = SessionLocal()
    created_users = []
    created_depts = []
    try:
        dept = db.query(Department).filter(Department.code == "TSTDEPT").first()
        if not dept:
            dept = Department(name="Test Broadcast Dept", code="TSTDEPT", is_active=True)
            db.add(dept)
            db.flush()
            created_depts.append(dept.id)

        inactive_dept = db.query(Department).filter(Department.code == "INACTDEPT").first()
        if not inactive_dept:
            inactive_dept = Department(name="Inactive Hidden Dept", code="INACTDEPT", is_active=False)
            db.add(inactive_dept)
            db.flush()
            created_depts.append(inactive_dept.id)

        pw_hash = get_password_hash("FilterUnit@2026!")
        u_plc = User(
            username="plc_unit_bcast",
            email="plc_unit_bcast@nandhaengg.org",
            full_name="PLC Unit Lead",
            role="Placement Coordinator",
            hashed_password=pw_hash,
            department_id=dept.id,
            is_active=True,
        )
        u_stc = User(
            username="stc_unit_bcast",
            email="stc_unit_bcast@nandhaengg.org",
            full_name="STC Unit Coord",
            role="Student Coordinator",
            hashed_password=pw_hash,
            department_id=dept.id,
            is_active=True,
        )
        u_synth = User(
            username="test_synth_user_bcast",
            email="test_synth_user_bcast@example.com",
            full_name="Synthetic User",
            role="HOD",
            hashed_password=pw_hash,
            department_id=dept.id,
            is_active=True,
        )
        db.add_all([u_plc, u_stc, u_synth])
        db.flush()
        created_users = [u_plc.id, u_stc.id, u_synth.id]

        s_yr2 = Student(
            reg_no="732224TST002",
            name="Aarav Kumar",
            department_id=dept.id,
            year_level="II",
            email="aarav.tst002@nandhaengg.org",
            is_active=True,
        )
        db.add(s_yr2)
        db.commit()

        # 1) Filter strictly PLC + STC in active TSTDEPT; inactive INACTDEPT must NEVER show
        res_staff = resolve_broadcast_audience(
            audience="SELECTED_ROLES",
            selected_roles=["PLC", "STC"],
            department="TSTDEPT",
        )
        assert "plc_unit_bcast@nandhaengg.org" in res_staff["recipient_emails"]
        assert "stc_unit_bcast@nandhaengg.org" in res_staff["recipient_emails"]
        assert "test_synth_user_bcast@example.com" not in res_staff["recipient_emails"]
        assert "aarav.tst002@nandhaengg.org" not in res_staff["recipient_emails"]
        assert res_staff["student_count"] == 0
        assert res_staff["role_counts"]["PLC"] == 1
        assert res_staff["role_counts"]["STC"] == 1
        dept_codes = [d["code"] for d in res_staff["departments"]]
        assert "TSTDEPT" in dept_codes
        assert "INACTDEPT" not in dept_codes

        # 2) Students MUST NEVER be emailed even if ALL_PEOPLE, STUDENTS_ONLY, or selected_roles=["STUDENT"]
        res_all = resolve_broadcast_audience(audience="ALL_PEOPLE", department="TSTDEPT")
        assert res_all["student_count"] == 0
        assert "aarav.tst002@nandhaengg.org" not in res_all["recipient_emails"]
        assert "plc_unit_bcast@nandhaengg.org" in res_all["recipient_emails"]

        res_stu_only = resolve_broadcast_audience(audience="STUDENTS_ONLY", department="TSTDEPT")
        assert res_stu_only["student_count"] == 0
        assert res_stu_only["staff_count"] == 0
        assert res_stu_only["recipient_emails"] == []
    finally:
        for stu_reg in ("732224TST002",):
            obj = db.query(Student).filter(Student.reg_no == stu_reg).first()
            if obj:
                db.delete(obj)
        for uid in created_users:
            uobj = db.query(User).filter(User.id == uid).first()
            if uobj:
                db.delete(uobj)
        for did in created_depts:
            dobj = db.query(Department).filter(Department.id == did).first()
            if dobj:
                db.delete(dobj)
        db.commit()
        db.close()


def test_broadcast_audience_preview_and_filtered_dispatch_endpoint(client: TestClient):
    """Verifies POST /api/system/emergency-alerts/audience-preview and filtered broadcast-all API."""
    db = SessionLocal()
    try:
        admin = db.query(User).filter(User.role.ilike("admin")).first()
        assert admin is not None
        pw = "EmergencyPreview@2026!"
        admin.hashed_password = get_password_hash(pw)
        admin.is_active = True
        db.commit()
        admin_user = admin.username or admin.email
    finally:
        db.close()

    headers = {
        "Origin": "https://nandha-leetcode.duckdns.org",
        "X-Real-IP": "49.205.88.77",
    }
    login_res = client.post("/api/auth/login", json={"username": admin_user, "password": pw}, headers=headers)
    assert login_res.status_code == 200
    auth_headers = {**headers, "Authorization": f"Bearer {login_res.json()['access_token']}"}

    prev_res = client.post(
        "/api/system/emergency-alerts/audience-preview",
        json={
            "audience": "SELECTED_ROLES",
            "selected_roles": ["PLC", "STC", "HOD", "ADMIN"],
            "department": "ALL",
            "year_level": "ALL",
        },
        headers=auth_headers,
    )
    assert prev_res.status_code == 200
    pdata = prev_res.json()
    assert pdata["selected_roles"] == ["PLC", "STC", "HOD", "ADMIN"]
    assert pdata["student_count"] == 0
    assert pdata["staff_count"] >= 1
    assert isinstance(pdata["departments"], list)
    assert "ADMIN" in pdata["role_counts"]

    with patch("backend.services.email_service.send_email", return_value=(True, "OK")), \
         patch("backend.services.notification_service.NotificationService.emit_event", return_value={"success": True, "fcm_dispatched": 1, "created_count": 1}):
        bcast_res = client.post(
            "/api/system/emergency-alerts/broadcast-all",
            json={
                "title": "HOD & Coordinator Coordination Update",
                "message": "Kindly verify student handle updates ahead of Sunday contest.",
                "audience": "SELECTED_ROLES",
                "selected_roles": ["ADMIN"],
                "department": "ALL",
                "year_level": "ALL",
                "send_email": True,
                "send_push": True,
            },
            headers=auth_headers,
        )
        assert bcast_res.status_code == 200
        bdata = bcast_res.json()
        assert bdata["success"] is True
        assert bdata["selected_roles"] == ["ADMIN"]
        assert bdata["student_count"] == 0
        assert bdata["header_and_footer_verified"] is True


def test_email_fix_link_survives_server_restart_and_resolves_cleanly(client: TestClient):
    """
    Ensures email Auto-Fix links use the DB-persisted HMAC key so they stay 100% valid
    across EC2 server restarts / SECRET_KEY rotations and heal the system normally.
    """
    import urllib.parse
    import backend.services.emergency_alert_service as eas
    from backend.config import settings

    eas._ACTIVE_FAULTS.clear()
    with patch("backend.services.emergency_alert_service._is_test_environment", return_value=False), \
         patch("backend.services.email_service.send_email", return_value=(True, "OK")), \
         patch("backend.services.notification_service.NotificationService.emit_event", return_value={"success": True, "fcm_dispatched": 1}):
        rep = report_emergency_fault(
            fault_key="restart_survival_fault",
            subsystem="LEETCODE_API",
            summary="Simulated upstream timeout before restart",
            error_detail="HTTP 503 transient failure",
            blocking=True,
        )
    inc_id = rep["incident_id"]
    token = eas.generate_email_action_token(inc_id, "restart_survival_fault")

    # Simulate an EC2 server restart / deploy wiping RAM cache & regenerating ephemeral SECRET_KEY
    old_secret = settings.SECRET_KEY
    old_fallback = eas._RUNTIME_FALLBACK_HMAC_SECRET
    try:
        eas._PERSISTENT_HMAC_SECRET_CACHE = None
        settings.SECRET_KEY = "rotated_ephemeral_secret_after_ec2_restart_" + inc_id
        eas._RUNTIME_FALLBACK_HMAC_SECRET = "rotated_runtime_fallback_" + inc_id

        # 1) Token still opens the Quick Action Console cleanly (GET HTTP 200) with confirmation modal & diagnosis breakdown
        encoded_tok = urllib.parse.quote(f" {token} ", safe="")
        get_res = client.get(f"/api/system/emergency-alerts/email-action?token={encoded_tok}&intent=resolve_and_heal")
        assert get_res.status_code == 200
        assert "Auto-Fix &amp; Resolve Problem Now" in get_res.text
        assert "confirmModal" in get_res.text
        assert "1. Error Detected" in get_res.text
        assert "/#/system-health?incident_id=" in get_res.text

        # 2) Clicking Fix executes runtime recovery & verifies system returns NORMAL
        post_res = client.post(
            "/api/system/emergency-alerts/email-action",
            json={"token": token, "action": "resolve_and_heal"},
        )
        assert post_res.status_code == 200
        pdata = post_res.json()
        assert pdata["success"] is True
        assert pdata["post_heal_health"]["db_ok"] is True
        assert pdata["post_heal_health"]["system_normal"] is True

        # 3) Missing token renders friendly branded fallback console instead of JSON 422
        missing_res = client.get("/api/system/emergency-alerts/email-action")
        assert missing_res.status_code == 400
        assert "Open System Health Console" in missing_res.text

        # 4) Comma-separated FRONTEND_ORIGIN and bare EC2 IPv4 resolve cleanly to HTTPS domain
        with patch.dict("os.environ", {"FRONTEND_ORIGIN": "http://localhost:5173, https://nandha-leetcode.duckdns.org/"}, clear=False):
            assert eas._get_base_site_url() == "https://nandha-leetcode.duckdns.org"
        with patch.dict("os.environ", {"BASE_SITE_URL": "http://13.53.231.6"}, clear=False):
            assert eas._get_base_site_url() == "https://nandha-leetcode.duckdns.org"
    finally:
        settings.SECRET_KEY = old_secret
        eas._RUNTIME_FALLBACK_HMAC_SECRET = old_fallback
        eas._ACTIVE_FAULTS.clear()


def test_format_roman_year_label_normalizes_bare_digits():
    from backend.constants import format_roman_year_label

    assert format_roman_year_label("3", "732224CC009") == "III Year"
    assert format_roman_year_label("3", None) == "III Year"
    assert format_roman_year_label("III", "732224CC007") == "III Year"
    assert format_roman_year_label("III Year", "732224CC007") == "III Year"
    assert format_roman_year_label("2", "732225CC001") == "II Year"
    assert format_roman_year_label("4", "732223CC001") == "IV Year"
    assert format_roman_year_label("1", "732226CC001") == "I Year"


def test_random_bugs_admin_email_autofix_and_clean_reexecution(client: TestClient):
    """
    End-to-end verification of:
    Bug detection -> Admin email alert -> clicking resolve_and_heal link ->
    confirmation modal -> AST-verified code patch applied -> module runs cleanly without crashing.
    """
    import glob
    import html as html_lib
    import importlib
    import re
    import traceback
    import urllib.parse
    import uuid
    from pathlib import Path
    import backend.services.emergency_alert_service as eas

    services_dir = Path(__file__).resolve().parent.parent / "backend" / "services"
    uid = uuid.uuid4().hex[:8]
    scenarios = [
        {
            "name": "none_strip_attribute_error",
            "mod_name": f"_tmp_bug_probe_attr_{uid}",
            "code": (
                "def normalize_tag(payload: dict) -> str:\n"
                "    tag = payload.get('tag')\n"
                "    return tag.strip()\n"
            ),
            "fn_name": "normalize_tag",
            "bad_args": ({"tag": None},),
            "expected_exc": AttributeError,
            "expected_return": "",
        },
        {
            "name": "zero_division_error",
            "mod_name": f"_tmp_bug_probe_zdiv_{uid}",
            "code": (
                "def compute_ratio(numerator: int, denominator: int) -> float:\n"
                "    return numerator / denominator\n"
            ),
            "fn_name": "compute_ratio",
            "bad_args": (10, 0),
            "expected_exc": ZeroDivisionError,
            "expected_return": 0,
        },
    ]

    created_paths = []
    try:
        for sc in scenarios:
            eas._ACTIVE_FAULTS.clear()
            eas._LAST_ALERT_SENT_AT.clear()

            mod_file = services_dir / f"{sc['mod_name']}.py"
            created_paths.append(mod_file)
            mod_file.write_text(sc["code"], encoding="utf-8")

            importlib.invalidate_caches()
            mod = importlib.import_module(f"backend.services.{sc['mod_name']}")

            tb_text = ""
            err_detail = ""
            try:
                getattr(mod, sc["fn_name"])(*sc["bad_args"])
                raise AssertionError(f"Expected {sc['expected_exc']} before patch")
            except sc["expected_exc"] as exc:
                err_detail = f"{type(exc).__name__}: {exc}"
                tb_text = traceback.format_exc()

            captured_emails = []

            def fake_send_email(recipient, subject, html_body, attachments=None, text_body=None):
                captured_emails.append({"recipient": recipient, "subject": subject, "html": html_body})
                return True, "MOCK_OK"

            with patch("backend.services.emergency_alert_service._is_test_environment", return_value=False), \
                 patch("backend.services.email_service.send_email", side_effect=fake_send_email), \
                 patch("backend.services.notification_service.NotificationService.emit_event", return_value={"success": True, "fcm_dispatched": 1}):
                rep = report_emergency_fault(
                    fault_key=f"e2e_bug_{sc['name']}_{uid}",
                    subsystem="BACKEND",
                    summary=f"Runtime crash in {sc['fn_name']}",
                    error_detail=err_detail,
                    endpoint="/api/test/probe",
                    severity="CRITICAL",
                    is_test=False,
                    blocking=True,
                    traceback_text=tb_text,
                )

            assert rep["triggered"] is True
            assert len(captured_emails) >= 1
            email_html = captured_emails[0]["html"]

            # Extract the 1-click Auto-Fix & Resolve link directly from the sent email HTML
            match = re.search(r'href="([^"]*?/api/system/emergency-alerts/email-action\?[^"]*?intent=resolve_and_heal[^"]*?)"', email_html)
            assert match is not None, f"Auto-Fix link missing in email HTML for {sc['name']}"
            raw_url = html_lib.unescape(match.group(1))
            parsed = urllib.parse.urlparse(raw_url)
            qs = urllib.parse.parse_qs(parsed.query)
            token = qs["token"][0]
            action_path_and_query = f"{parsed.path}?{parsed.query}"

            # Step 1: Clicking email link opens confirmation UI (GET must NOT mutate code yet)
            get_res = client.get(action_path_and_query)
            assert get_res.status_code == 200
            assert "confirmModal" in get_res.text
            assert mod_file.read_text(encoding="utf-8") == sc["code"]

            # Step 2: Confirming Auto-Fix applies the AST-verified code patch & heals incident
            post_res = client.post(
                "/api/system/emergency-alerts/email-action",
                json={"token": token, "action": "resolve_and_heal"},
            )
            assert post_res.status_code == 200
            pdata = post_res.json()
            assert pdata["success"] is True
            assert pdata["incident"]["status"] == "AUTO-FIXED"
            assert pdata["post_heal_health"]["system_normal"] is True
            assert pdata["post_heal_health"]["active_faults_remaining"] == 0

            # Step 3: Reload patched module and verify previously crashing input now succeeds
            patched_source = mod_file.read_text(encoding="utf-8")
            assert patched_source != sc["code"]
            importlib.invalidate_caches()
            mod = importlib.reload(mod)
            result = getattr(mod, sc["fn_name"])(*sc["bad_args"])
            assert result == sc["expected_return"]
    finally:
        eas._ACTIVE_FAULTS.clear()
        eas._LAST_ALERT_SENT_AT.clear()
        for p in created_paths:
            if p.exists():
                p.unlink()
            for bak in glob.glob(f"{p}.bak.*"):
                Path(bak).unlink(missing_ok=True)


def test_unhandled_500_sends_single_deduplicated_emergency_email():
    """
    Verifies an unhandled endpoint exception triggers global_exception_handler with
    full traceback once and does NOT send a second duplicate http_500 email from middleware.
    """
    from backend.main import app
    import backend.services.emergency_alert_service as eas

    route_path = "/api/_test_random_zero_div_probe"

    @app.get(route_path)
    async def _broken_probe_route():
        return {"value": 100 / 0}

    # Place route before the catch-all StaticFiles("/") mount added at module import
    added_route = app.router.routes.pop()
    app.router.routes.insert(0, added_route)

    recorded_calls = []

    def spy_report(**kwargs):
        recorded_calls.append(kwargs)
        return {"triggered": False, "incident_id": "SPY"}

    eas._ACTIVE_FAULTS.clear()
    eas._LAST_ALERT_SENT_AT.clear()
    try:
        with TestClient(app, raise_server_exceptions=False) as probe_client, \
             patch("backend.services.emergency_alert_service.report_emergency_fault", side_effect=spy_report):
            res = probe_client.get(route_path)
            assert res.status_code == 500
    finally:
        if added_route in app.router.routes:
            app.router.routes.remove(added_route)
        eas._ACTIVE_FAULTS.clear()
        eas._LAST_ALERT_SENT_AT.clear()

    assert len(recorded_calls) == 1, f"Expected 1 fault report, got {len(recorded_calls)}: {[c.get('fault_key') for c in recorded_calls]}"
    assert recorded_calls[0]["fault_key"] in {f"gateway_crash:{route_path}", f"unhandled_exception:{route_path}"}
    assert "ZeroDivisionError" in (recorded_calls[0].get("traceback_text") or "")


def test_stale_fcm_unregistered_error_token_detection():
    from backend.services.notification_service import _is_stale_fcm_exception

    class UnregisteredError(Exception):
        pass

    class QuotaExceededError(Exception):
        pass

    assert _is_stale_fcm_exception(UnregisteredError("Requested entity was not found.")) is True
    assert _is_stale_fcm_exception(QuotaExceededError("Too many requests")) is False




