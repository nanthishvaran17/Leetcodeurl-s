"""
test_universal_weekly_contest_autopilot.py
===========================================
Hermetic automated unit suite validating the autonomous weekly contest lifecycle
on an isolated in-memory database without side-effecting live data.
"""

import os
import tempfile
import shutil
import unittest
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base
from backend.models import Department, Student, WeeklySession, WeeklyPublicResult
import backend.services.sunday_autopilot as sa_mod
from backend.services.sunday_autopilot import weekly_contest_autopilot


class TestUniversalWeeklyContestAutopilot(unittest.TestCase):

    def setUp(self):
        self.engine = create_engine(
            "sqlite:///:memory:",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=self.engine)
        self.Session = sessionmaker(bind=self.engine)
        self.db = self.Session()
        self.tmp_dir = tempfile.mkdtemp(prefix="autopilot_reports_")

        dept = Department(code="CSE(CS)", name="Computer Science & Engineering (Cyber Security)")
        self.db.add(dept)
        self.db.commit()

        s1 = Student(reg_no="732224CS101", name="Alpha Coder", department_id=dept.id, year_level="III", username="alpha_lc", is_active=True)
        s2 = Student(reg_no="732224CS102", name="Beta Coder", department_id=dept.id, year_level="III", username="beta_lc", is_active=True)
        self.db.add_all([s1, s2])
        self.db.commit()

        self.sess = WeeklySession(
            id=21,
            academic_year="2026-27",
            week_number=47,
            session_code="WC_529_TEST",
            session_date="22.11.2026",
            contest_id="weekly-contest-529",
            contest_name="Weekly Contest 529",
            start_time="08:00",
            end_time="09:30",
            status="LIVE",
            pipeline_state="LIVE",
            total_students=2,
            official_participants=1,
            not_participated=1,
        )
        self.db.add(self.sess)
        self.db.commit()

        wpr = WeeklyPublicResult(
            session_id=21,
            student_id=s1.id,
            reg_no=s1.reg_no,
            name=s1.name,
            dept="CSE(CS)",
            year="III",
            participation_status="PUBLIC",
            total_contest_solved=2,
            contest_score=7,
            contest_rank=1200,
        )
        self.db.add(wpr)
        self.db.commit()

        self._patches = [
            patch.object(sa_mod, "REPORTS_DIR", self.tmp_dir),
            patch(
                "backend.services.sunday_autopilot.discover_contest_metadata",
                return_value={
                    "contest_num": 534,
                    "contest_id": "weekly-contest-534",
                    "contest_name": "Weekly Contest 534",
                    "session_code": "WC_534_DISCOVERED",
                    "session_date": "27.12.2026",
                    "status": "OK",
                },
            ),
            patch("backend.services.notification_service.NotificationService.emit_event", return_value=None),
            patch("backend.services.automatic_notification_engine.AutomaticNotificationEngine.emit_rbac_contest_live_update", return_value=None),
            patch("backend.services.automatic_notification_engine.AutomaticNotificationEngine.emit_contest_finalized_sync_broadcast", return_value=None),
            patch("backend.services.automatic_notification_engine.AutomaticNotificationEngine.emit_sunday_contest_role_summaries", return_value=None),
        ]
        for p in self._patches:
            p.start()

    def tearDown(self):
        for p in reversed(self._patches):
            p.stop()
        self.db.close()
        self.engine.dispose()
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_01_discovery_and_preparation(self):
        """Phase 1: Automatic discovery and dynamic roster verification"""
        res = weekly_contest_autopilot.phase_1_discovery_and_preparation(self.db)
        self.assertTrue(res["success"])
        self.assertEqual(res["total_roster"], 2)
        self.assertIn("Contest", res["contest_name"])

    def test_02_status_overview_and_countdown(self):
        """Autopilot status endpoint: live telemetry and dynamic countdown"""
        status = weekly_contest_autopilot.get_status_overview(self.db)
        self.assertTrue(status["is_enabled"])
        self.assertIn("next_contest", status)
        self.assertIn("countdown_formatted", status["next_contest"])
        self.assertIn("health_status", status)
        self.assertEqual(status["health_status"], " HEALTHY")

    def test_03_start_live_monitoring(self):
        """Phase 2: Start live monitoring mode"""
        res = weekly_contest_autopilot.phase_2_start_live_monitoring(21, self.db)
        self.assertTrue(res["success"])
        self.assertEqual(res["status"], "LIVE")

    def test_04_live_monitoring_cycle(self):
        """Phase 3: Rate-limit aware solve monitoring cycle"""
        with patch(
            "backend.services.contest_reconciliation_service.UniversalContestReconciliationEngine.reconcile_contest",
            return_value={"success": True, "live_attended": 1, "data_errors": 0, "total_roster": 2},
        ):
            res = weekly_contest_autopilot.phase_3_live_monitoring_cycle(21, self.db)
        self.assertTrue(res["success"])
        self.assertGreaterEqual(res["live_attended"], 1)

    def test_05_finalization_and_reconciliation(self):
        """Phase 4: Finalize contest and run dynamic roster reconciliation"""
        with (
            patch.object(weekly_contest_autopilot, "evaluate_final_lock_readiness_gate", return_value={"allow_lock": True}),
            patch("backend.services.official_contest_ranking_service.OfficialContestRankingService.scan_and_sync_contest_sync", return_value=None),
            patch("backend.services.auto_code_sync_service.sync_contest_submission_codes_for_session", return_value=None),
            patch(
                "backend.services.contest_reconciliation_service.UniversalContestReconciliationEngine.reconcile_contest",
                return_value={"success": True, "live_attended": 1, "virtual_attended": 0, "not_attended": 1, "total_roster": 2, "reconciliation_passed": True},
            ),
        ):
            res = weekly_contest_autopilot.phase_4_finalization_and_reconciliation(21, self.db)
        self.assertTrue(res["success"])
        self.assertEqual(res["status"], "FINALIZED")
        self.assertTrue(res["audit"]["reconciliation_passed"])
        self.assertEqual(res["audit"]["total_roster"], 2)

    def test_06_multi_format_report_generation(self):
        """Phase 5: Generate Excel, PDF, Word, and ZIP package in isolated temp directory"""
        with (
            patch("backend.services.sunday_autopilot.build_canonical_contest_dataset", return_value={"contest_name": "Weekly Contest 529", "rows": []}),
            patch("backend.services.sunday_autopilot.export_excel_from_dataset", return_value=b"PK_EXCEL"),
            patch("backend.services.sunday_autopilot.export_pdf_from_dataset", return_value=b"%PDF-1.4"),
            patch("backend.services.sunday_autopilot.export_word_from_dataset", return_value=b"PK_WORD"),
        ):
            res = weekly_contest_autopilot.phase_5_report_generation(21, self.db)
        self.assertTrue(res["success"])
        self.assertTrue(os.path.exists(res["excel_path"]))
        self.assertTrue(os.path.exists(res["pdf_path"]))
        self.assertTrue(os.path.exists(res["word_path"]))
        self.assertTrue(os.path.exists(res["zip_path"]))

    def test_07_virtual_recheck(self):
        """Phase 7: Virtual recheck idempotency"""
        with patch(
            "backend.services.contest_reconciliation_service.UniversalContestReconciliationEngine.reconcile_contest",
            return_value={"success": True, "verified_virtual": 0, "virtual_attended": 0},
        ):
            res = weekly_contest_autopilot.phase_7_virtual_recheck(21, self.db)
        self.assertTrue(res["success"])
        self.assertEqual(res["virtual_attended"], 0)

    def test_08_prepare_next_contest(self):
        """Phase 8: Continuous loop — automatically schedules next weekly contest"""
        res = weekly_contest_autopilot.phase_8_prepare_next_contest(self.db)
        self.assertTrue(res["success"])
        self.assertIn("Contest", res["contest_name"])


if __name__ == "__main__":
    unittest.main()
