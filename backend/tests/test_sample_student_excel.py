import io
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from backend.main import app

client = TestClient(app)


def test_sample_student_excel_formatting_and_numeric_mobile():
    resp = client.get("/api/students/sample-excel")
    assert resp.status_code == 200

    wb = load_workbook(io.BytesIO(resp.content))
    ws = wb["Students"]

    headers = [ws.cell(row=1, column=i).value for i in range(1, 13)]
    assert headers == [
        "REG NO", "NAME", "COLLEGE", "DEPT", "YEAR", "BATCH",
        "ACCOMMODATION", "12TH CUT-OFF", "EMAIL", "MOBILE NUMBER",
        "PRIMARY LEETCODE LINK", "SECONDARY LEETCODE LINK",
    ]

    # AutoFilter spans all 12 columns
    assert ws.auto_filter.ref == "A1:L7"

    # Frozen top header anchors selection to A2 so Excel never renders Row 1 twice
    assert ws.freeze_panes == "A2"
    assert ws.views.sheetView[0].selection[0].activeCell == "A2"
    assert ws.views.sheetView[0].selection[0].sqref == "A2"

    # Every header and data cell has all four thin borders
    for r in range(1, 8):
        for c in range(1, 13):
            b = ws.cell(row=r, column=c).border
            assert b.left.style == "thin"
            assert b.right.style == "thin"
            assert b.top.style == "thin"
            assert b.bottom.style == "thin"

    # Mobile number stored as int with format "0" (no green "Number Stored as Text" triangle)
    for r in range(2, 8):
        mob_cell = ws.cell(row=r, column=10)
        assert isinstance(mob_cell.value, int)
        assert mob_cell.number_format == "0"
        assert mob_cell.alignment.horizontal == "center"

        # LeetCode links left-aligned, earlier columns center-aligned
        assert ws.cell(row=r, column=11).alignment.horizontal == "left"
        assert ws.cell(row=r, column=12).alignment.horizontal == "left"
        assert ws.cell(row=r, column=2).alignment.horizontal == "center"
        assert ws.cell(row=r, column=8).alignment.horizontal == "center"
        assert ws.cell(row=r, column=9).alignment.horizontal == "center"

    # Headers have enough padding for AutoFilter dropdown arrow
    assert ws.column_dimensions["G"].width >= 20  # ACCOMMODATION
    assert ws.column_dimensions["H"].width >= 18  # 12TH CUT-OFF
    assert ws.column_dimensions["J"].width >= 20  # MOBILE NUMBER


def test_sample_student_excel_roundtrip_smart_import():
    from backend.services.excel_import_service import analyze_excel_import

    resp = client.get("/api/students/sample-excel")
    assert resp.status_code == 200

    analysis = analyze_excel_import(resp.content)
    assert analysis["success"] is True
    assert analysis["summary"]["total_rows"] == 6
    assert analysis["summary"]["error_count"] == 0
    assert analysis["detected_mapping"].get("MOBILE NUMBER") == "phone_number"
    assert analysis["detected_mapping"].get("PRIMARY LEETCODE LINK") == "leetcode_url"
    assert analysis["detected_mapping"].get("SECONDARY LEETCODE LINK") == "sec_leetcode_url"
    assert analysis["preview_data"]["create"][0]["phone_number"] == "+919876543210"
