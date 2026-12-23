"""
code_similarity_exporter.py
===========================
Official Institutional PDF & Excel Exporter for Weekly Contest Code Similarity Audits.
Generates bordered A4 PDF reports featuring:
- Nandha Engineering College Emblem & 25-Year Jubilee Logo
- Department Name, Academic Year, Contest Name & Date metadata box
- Page X of Y numbering & forensic trace ID footer
- Boxed repeated code clusters ("Submitted by N students", Question Number & Title, Similarity %)
- Matched Student Evidence table (S.No, Reg No, Student Name, Dept/Year, Q.No, Sub ID, Match %, Review/Question)
- Wrapped verbatim source code block inside each cluster box for oral/viva questioning
"""

from __future__ import annotations

import hashlib
import io
import os
import re
from typing import Any, Dict, List
from xml.sax.saxutils import escape as xml_escape

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.pdfgen import canvas as pdf_canvas
from reportlab.platypus import (
    HRFlowable,
    Image as RLImage,
    KeepTogether,
    Paragraph,
    Preformatted,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from backend.time_utils import now_ist

_BASE_BACKEND = os.path.dirname(os.path.dirname(__file__))
_ROOT_DIR = os.path.dirname(_BASE_BACKEND)

COLLEGE_LOGO_PATH = os.path.join(_BASE_BACKEND, "assets", "nandha_emblem.png")
if not os.path.exists(COLLEGE_LOGO_PATH):
    COLLEGE_LOGO_PATH = os.path.join(_ROOT_DIR, "frontend", "public", "nandha_emblem.png")

JUBILEE_LOGO_PATH = os.path.join(_BASE_BACKEND, "assets", "nec_25_years_logo_transparent.png")
if not os.path.exists(JUBILEE_LOGO_PATH):
    JUBILEE_LOGO_PATH = os.path.join(_BASE_BACKEND, "assets", "nec_25_years_logo.png")
if not os.path.exists(JUBILEE_LOGO_PATH):
    JUBILEE_LOGO_PATH = os.path.join(_ROOT_DIR, "frontend", "public", "nec_25_logo.png")


_DEPT_FULL_NAMES = {
    "CSE(CS)": "Computer Science and Engineering (Cyber Security)",
    "CSE(CY)": "Computer Science and Engineering (Cyber Security)",
    "CSE": "Computer Science and Engineering",
    "AIDS": "Artificial Intelligence and Data Science",
    "AI&DS": "Artificial Intelligence and Data Science",
    "CSE(AI)": "Computer Science and Engineering (AI & ML)",
    "IT": "Information Technology",
    "ECE": "Electronics and Communication Engineering",
    "EEE": "Electrical and Electronics Engineering",
    "MECH": "Mechanical Engineering",
    "CIVIL": "Civil Engineering",
    "ALL": "All Institutional Departments",
}


def _resolve_dept_display(dept_code: str, clusters: List[Dict[str, Any]]) -> str:
    clean = (dept_code or "ALL").strip().upper()
    if clean and clean != "ALL":
        full = _DEPT_FULL_NAMES.get(clean)
        return f"{clean} — {full}" if full else clean
    unique_depts = sorted({st.get("dept", "") for cl in clusters for st in cl.get("students", []) if st.get("dept")})
    if len(unique_depts) == 1:
        dc = unique_depts[0]
        full = _DEPT_FULL_NAMES.get(dc)
        return f"{dc} — {full}" if full else dc
    return "All Authorized Departments"


def _wrap_code_for_pdf(code: str, max_cols: int = 90) -> str:
    if not code:
        return ""
    wrapped: List[str] = []
    for raw_line in str(code).replace("\r\n", "\n").replace("\r", "\n").replace("\t", "    ").split("\n"):
        if len(raw_line) <= max_cols:
            wrapped.append(raw_line)
        else:
            indent_len = len(raw_line) - len(raw_line.lstrip(" "))
            cont_indent = " " * min(indent_len + 4, 14)
            pos = 0
            first = True
            while pos < len(raw_line):
                width = max_cols if first else max(28, max_cols - len(cont_indent))
                chunk = raw_line[pos : pos + width]
                wrapped.append(chunk if first else f"{cont_indent}{chunk}")
                pos += width
                first = False
    return "\n".join(wrapped[:65]) + ("\n... [Code truncated in summary PDF — inspect full code in Excel/Portal]" if len(wrapped) > 65 else "")


def _format_match_label(match_type: str, sim_pct: float) -> str:
    mt = (match_type or "").upper()
    if mt == "EXACT_COPY":
        return f"Exact Copy ({sim_pct:.0f}%)"
    if mt == "RENAMED_CLONE":
        return f"Renamed Clone ({sim_pct:.1f}%)"
    if mt == "HIGH_SIMILARITY":
        return f"High Match ({sim_pct:.1f}%)"
    return f"Unique ({sim_pct:.0f}%)"


def _format_year_compact(raw_year: Any) -> str:
    txt = str(raw_year or "—").strip()
    if not txt or txt == "—":
        return "—"
    cleaned = re.sub(r"\s*year\b", "", txt, flags=re.IGNORECASE).strip()
    return cleaned or txt


def _format_review_label(status: str) -> str:
    s = (status or "FLAGGED").upper()
    if s == "QUESTION_RAISED":
        return "Question Raised"
    if s == "CONFIRMED_COPY":
        return "Confirmed Copy"
    if s == "DISMISSED":
        return "Dismissed"
    return "Flagged"


def _make_numbered_canvas(trace_id: str, footer_meta: str, doc_title: str):
    class _SimilarityPdfCanvas(pdf_canvas.Canvas):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self._saved_page_states = []

        def showPage(self):
            self._saved_page_states.append(dict(self.__dict__))
            self._startPage()

        def save(self):
            total_pages = len(self._saved_page_states)
            for idx, state in enumerate(self._saved_page_states, start=1):
                self.__dict__.update(state)
                self._draw_chrome(idx, total_pages)
                super().showPage()
            try:
                self.setTitle(doc_title)
                self.setAuthor("Nandha Engineering College (Autonomous)")
                self.setSubject("Weekly Contest Code Similarity & Malpractice Evidence Report")
                self.setCreator("Nandha LeetCode Intelligence Platform")
            except Exception:
                pass
            super().save()

        def _draw_chrome(self, page_num: int, total_pages: int):
            self.saveState()
            page_w, page_h = A4
            margin = 18
            # Clean outer border
            self.setStrokeColor(colors.HexColor("#1E293B"))
            self.setLineWidth(1.0)
            self.rect(margin, margin, page_w - 2 * margin, page_h - 2 * margin, stroke=1, fill=0)

            self.setStrokeColor(colors.HexColor("#CBD5E1"))
            self.setLineWidth(0.5)
            self.line(margin + 10, margin + 18, page_w - margin - 10, margin + 18)

            self.setFont("Helvetica", 7.3)
            self.setFillColor(colors.HexColor("#475569"))
            self.drawString(margin + 12, margin + 6.5, f"Nandha Engineering College (Autonomous)  •  {footer_meta}  •  {trace_id}")

            self.setFont("Helvetica-Bold", 8)
            self.setFillColor(colors.HexColor("#0F172A"))
            self.drawRightString(page_w - margin - 12, margin + 6.5, f"Page {page_num} of {total_pages}")
            self.restoreState()

    return _SimilarityPdfCanvas


def export_code_similarity_pdf(analysis: Dict[str, Any], generated_by: str = "Faculty / Admin") -> bytes:
    """Builds the official boxed NEC Code Similarity Evidence PDF report."""
    session = analysis.get("session") or {}
    filters = analysis.get("filters_applied") or {}
    stats = analysis.get("stats") or {}
    clusters = analysis.get("clusters") or []
    scope = analysis.get("scope") or {}

    contest_name = str(session.get("contest_name") or "Weekly Contest")
    session_date = str(session.get("session_date") or "—")
    dept_filter = str(filters.get("dept") or "ALL")
    year_filter = str(filters.get("year") or "ALL")
    q_filter = filters.get("q_idx")
    dept_display = _resolve_dept_display(dept_filter, clusters)
    year_display = "All Years" if year_filter in ("ALL", "", "NONE") else f"{year_filter} Year"
    q_display = f"Q{q_filter}" if q_filter else "All Questions (Q1–Q4)"
    generated_at_str = now_ist().strftime("%d-%b-%Y %I:%M %p IST")

    trace_seed = f"{session.get('id')}|{dept_filter}|{year_filter}|{len(clusters)}|{generated_at_str}"
    trace_id = f"SIM-{hashlib.sha256(trace_seed.encode('utf-8')).hexdigest()[:10].upper()}"
    doc_title = f"{contest_name} - Code Similarity Evidence Report"

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=26,
        rightMargin=26,
        topMargin=26,
        bottomMargin=42,
        title=doc_title,
        author="Nandha Engineering College (Autonomous)",
    )

    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("NecTitle", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=14, leading=17, alignment=1, textColor=colors.HexColor("#0F172A"))
    sub_st = ParagraphStyle("NecSub", parent=styles["Normal"], fontName="Helvetica", fontSize=8, leading=10.5, alignment=1, textColor=colors.HexColor("#475569"))
    rep_st = ParagraphStyle("NecRep", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=10.5, leading=13, alignment=1, textColor=colors.HexColor("#1E3A8A"))
    lbl_st = ParagraphStyle("Lbl", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8, leading=10.5, textColor=colors.HexColor("#1E293B"))
    val_st = ParagraphStyle("Val", parent=styles["Normal"], fontName="Helvetica", fontSize=8, leading=10.5, textColor=colors.HexColor("#0F172A"))
    tbl_hdr_st = ParagraphStyle("TblHdr", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7.8, leading=10, textColor=colors.white)
    tbl_cell_st = ParagraphStyle("TblCell", parent=styles["Normal"], fontName="Helvetica", fontSize=7.6, leading=10, textColor=colors.HexColor("#0F172A"))
    tbl_bold_st = ParagraphStyle("TblBold", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7.6, leading=10, textColor=colors.HexColor("#0F172A"))
    code_st = ParagraphStyle("CodePre", parent=styles["Normal"], fontName="Courier", fontSize=6.8, leading=8.5, textColor=colors.HexColor("#0F172A"))

    story: List[Any] = []

    # 1. College Emblem + 25 Years Jubilee Header
    logo_img = RLImage(COLLEGE_LOGO_PATH, width=56, height=38, mask="auto") if os.path.exists(COLLEGE_LOGO_PATH) else ""
    jubilee_img = RLImage(JUBILEE_LOGO_PATH, width=48, height=48, mask="auto") if os.path.exists(JUBILEE_LOGO_PATH) else ""
    header_center = [
        Paragraph("NANDHA ENGINEERING COLLEGE (AUTONOMOUS)", title_st),
        Spacer(1, 2),
        Paragraph("Approved by AICTE, New Delhi • Affiliated to Anna University, Chennai • Accredited by NAAC with 'A+' Grade", sub_st),
        Paragraph("Erode - 638 052, Tamil Nadu, India • Code Similarity & Academic Integrity Directorate", sub_st),
        Spacer(1, 4),
        Paragraph("WEEKLY CONTEST CODE SIMILARITY & REPEATED SUBMISSION AUDIT REPORT", rep_st),
    ]
    if logo_img or jubilee_img:
        hdr_tbl = Table([[logo_img or "", header_center, jubilee_img or ""]], colWidths=[62, 415, 62])
        hdr_tbl.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("ALIGN", (0, 0), (0, 0), "CENTER"),
            ("ALIGN", (2, 0), (2, 0), "CENTER"),
        ]))
        story.append(hdr_tbl)
    else:
        story.extend(header_center)

    story.append(Spacer(1, 6))
    story.append(HRFlowable(width="100%", thickness=1.4, color=colors.HexColor("#1B365D"), spaceAfter=8))

    # 2. Report Metadata Box (Department, Year, Contest, Question, Scope)
    meta_rows = [
        [
            Paragraph("Department:", lbl_st),
            Paragraph(xml_escape(dept_display), val_st),
            Paragraph("Year / Cohort:", lbl_st),
            Paragraph(xml_escape(year_display), val_st),
        ],
        [
            Paragraph("Contest Session:", lbl_st),
            Paragraph(xml_escape(f"{contest_name} ({session_date})"), val_st),
            Paragraph("Question Scope:", lbl_st),
            Paragraph(xml_escape(q_display), val_st),
        ],
        [
            Paragraph("Generated By:", lbl_st),
            Paragraph(xml_escape(generated_by), tbl_bold_st),
            Paragraph("Generated At:", lbl_st),
            Paragraph(xml_escape(generated_at_str), val_st),
        ],
    ]
    meta_tbl = Table(meta_rows, colWidths=[80, 238, 78, 143])
    meta_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
        ("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#1B365D")),
        ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(meta_tbl)
    story.append(Spacer(1, 8))

    # 3. KPI Summary Box
    kpi_rows = [
        [
            Paragraph("<b>Submissions Scanned</b>", ParagraphStyle("K1", parent=lbl_st, alignment=1)),
            Paragraph("<b>Repeated Code Clusters</b>", ParagraphStyle("K2", parent=lbl_st, alignment=1)),
            Paragraph("<b>Matched Students</b>", ParagraphStyle("K3", parent=lbl_st, alignment=1)),
            Paragraph("<b>Questions Raised</b>", ParagraphStyle("K4", parent=lbl_st, alignment=1)),
        ],
        [
            Paragraph(f"<b>{stats.get('scoped_submissions', 0)}</b>", ParagraphStyle("KV1", parent=title_st, fontSize=12)),
            Paragraph(f"<b>{stats.get('repeated_clusters', 0)}</b>", ParagraphStyle("KV2", parent=title_st, fontSize=12, textColor=colors.HexColor("#B91C1C"))),
            Paragraph(f"<b>{stats.get('matched_students_count', 0)}</b>", ParagraphStyle("KV3", parent=title_st, fontSize=12, textColor=colors.HexColor("#1E3A8A"))),
            Paragraph(f"<b>{stats.get('questions_raised_count', 0)}</b>", ParagraphStyle("KV4", parent=title_st, fontSize=12, textColor=colors.HexColor("#92400E"))),
        ],
    ]
    kpi_tbl = Table(kpi_rows, colWidths=[134.75, 134.75, 134.75, 134.75])
    kpi_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#EFF6FF")),
        ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#94A3B8")),
        ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.append(kpi_tbl)
    story.append(Spacer(1, 10))

    # 4. Boxed Repeated Code Clusters
    if not clusters:
        empty_box = Table(
            [[Paragraph("No repeated or matching code clusters detected for the selected Contest / Department / Year filters.", val_st)]],
            colWidths=[539],
        )
        empty_box.setStyle(TableStyle([
            ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#CBD5E1")),
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
            ("TOPPADDING", (0, 0), (-1, -1), 14),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 14),
            ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ]))
        story.append(empty_box)
    else:
        for cl in clusters:
            c_id = cl.get("cluster_id", "CL")
            q_lbl = cl.get("question_label", f"Q{cl.get('q_idx', 1)}")
            p_title = cl.get("problem_title", "Contest Problem")
            lang = cl.get("lang", "Code")
            match_lbl = _format_match_label(cl.get("match_type", ""), float(cl.get("similarity_pct", 100.0)))
            total_same = cl.get("total_matching_students", len(cl.get("students", [])))
            students_in_cl = cl.get("students", [])

            banner_title = Paragraph(
                f"<b>{xml_escape(c_id)}</b>  |  <b>{xml_escape(q_lbl)}: {xml_escape(p_title)}</b>  |  {xml_escape(lang)}  |  {xml_escape(match_lbl)}",
                ParagraphStyle("ClBanner", parent=tbl_hdr_st, fontSize=8.3, leading=11),
            )
            banner_count = Paragraph(
                f"<b>Submitted by {total_same} Students</b>",
                ParagraphStyle("ClCount", parent=tbl_hdr_st, fontSize=8.3, alignment=2),
            )

            cl_hdr_tbl = Table([[banner_title, banner_count]], colWidths=[404, 135])
            cl_hdr_tbl.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#1B365D")),
                ("BOX", (0, 0), (-1, -1), 0.9, colors.HexColor("#0F172A")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
            ]))
            story.append(cl_hdr_tbl)

            # Student table inside cluster box
            st_rows: List[List[Any]] = [[
                Paragraph("S.No", ParagraphStyle("SNoH", parent=tbl_hdr_st, alignment=1)),
                Paragraph("Register No", tbl_hdr_st),
                Paragraph("Student Name", tbl_hdr_st),
                Paragraph("Dept / Year", ParagraphStyle("DeptH", parent=tbl_hdr_st, alignment=1)),
                Paragraph("Q.No", ParagraphStyle("QH", parent=tbl_hdr_st, alignment=1)),
                Paragraph("Match %", ParagraphStyle("MatchH", parent=tbl_hdr_st, alignment=1)),
                Paragraph("Submission ID & Review Note", tbl_hdr_st),
            ]]

            for idx, st in enumerate(students_in_cl, 1):
                raw_status = str(st.get("review_status") or "FLAGGED").upper()
                note = (st.get("question_note") or "").strip()
                sub_id_str = f"ID: {st.get('submission_id') or '—'}"
                if raw_status != "FLAGGED" or note:
                    rev_lbl = _format_review_label(raw_status)
                    sub_txt = f"{sub_id_str} • {rev_lbl}"
                    if note:
                        sub_txt += f"\nNote: {note}"
                else:
                    sub_txt = sub_id_str

                dept_year_txt = f"{st.get('dept', '—')} / {_format_year_compact(st.get('year'))}"

                st_rows.append([
                    Paragraph(str(idx), ParagraphStyle("SNo", parent=tbl_cell_st, alignment=1)),
                    Paragraph(xml_escape(str(st.get("reg_no") or "—")), tbl_bold_st),
                    Paragraph(xml_escape(str(st.get("name") or "—")), tbl_cell_st),
                    Paragraph(xml_escape(dept_year_txt), ParagraphStyle("DeptCell", parent=tbl_cell_st, alignment=1)),
                    Paragraph(xml_escape(q_lbl), ParagraphStyle("QCell", parent=tbl_bold_st, alignment=1)),
                    Paragraph(f"{float(st.get('similarity_pct', 100.0)):.1f}%", ParagraphStyle("MatchCell", parent=tbl_bold_st, alignment=1)),
                    Paragraph(xml_escape(sub_txt).replace("\n", "<br/>"), tbl_cell_st),
                ])

            ext_count = int(cl.get("external_peer_count") or 0)
            if ext_count > 0:
                ext_depts = ", ".join(f"{k}: {v}" for k, v in (cl.get("external_peer_depts") or {}).items())
                st_rows.append([
                    Paragraph("+", ParagraphStyle("PlusC", parent=tbl_bold_st, alignment=1)),
                    Paragraph("OTHER", tbl_bold_st),
                    Paragraph(f"{ext_count} additional student(s) outside current role scope also submitted this code ({xml_escape(ext_depts)})", tbl_cell_st),
                    Paragraph("—", ParagraphStyle("DeptExt", parent=tbl_cell_st, alignment=1)),
                    Paragraph(xml_escape(q_lbl), ParagraphStyle("QCellExt", parent=tbl_bold_st, alignment=1)),
                    Paragraph("—", ParagraphStyle("MatchExt", parent=tbl_cell_st, alignment=1)),
                    Paragraph("Scope-protected", tbl_cell_st),
                ])

            st_tbl = Table(st_rows, colWidths=[30, 74, 132, 66, 34, 46, 157], repeatRows=1)
            st_tbl.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#334155")),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                ("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#1E293B")),
                ("INNERGRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#CBD5E1")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
            ]))
            story.append(st_tbl)

            # Wrapped code box under cluster (repeatRows=1 keeps snapshot header attached to code across page breaks)
            wrapped_code = _wrap_code_for_pdf(cl.get("canonical_code", ""))
            code_line_count = wrapped_code.count("\n") + 1
            code_box = Table(
                [
                    [Paragraph(f"<b>Submitted Code Snapshot ({xml_escape(q_lbl)} • {xml_escape(lang)}) — Use for Student Viva / Questioning</b>", ParagraphStyle("CodeHdr", parent=lbl_st, fontSize=7.4))],
                    [Preformatted(wrapped_code, code_st)],
                ],
                colWidths=[539],
                repeatRows=1,
            )
            code_box_style = [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#E2E8F0")),
                ("BACKGROUND", (0, 1), (-1, 1), colors.HexColor("#F8FAFC")),
                ("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#1E293B")),
                ("LINEBELOW", (0, 0), (-1, 0), 0.5, colors.HexColor("#94A3B8")),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
            ]
            if code_line_count <= 42:
                code_box_style.append(("NOSPLIT", (0, 0), (-1, -1)))
                code_box.setStyle(TableStyle(code_box_style))
                story.append(KeepTogether([code_box]))
            else:
                code_box.setStyle(TableStyle(code_box_style))
                story.append(code_box)
            story.append(Spacer(1, 10))

    canvas_factory = _make_numbered_canvas(
        trace_id=trace_id,
        footer_meta=f"{contest_name} ({session_date}) • {dept_filter}",
        doc_title=doc_title,
    )
    doc.build(story, canvasmaker=canvas_factory)
    buf.seek(0)
    return buf.read()


def _classify_similarity_band(sim_pct: float) -> str:
    """Categorizes similarity % into clear staff-friendly severity bands."""
    if sim_pct >= 90.0:
        return "90% - 100% (Critical Copy)"
    if sim_pct >= 80.0:
        return "80% - 90% (High Copy)"
    return "Below 80% (Moderate)"


def _band_sort_order(sim_pct: float) -> int:
    if sim_pct >= 90.0:
        return 0
    if sim_pct >= 80.0:
        return 1
    return 2


def _compact_student_list_for_cell(students: List[Dict[str, Any]]) -> str:
    """Formats cluster members into clean wrapped lines capped safely for Excel row height."""
    lines: List[str] = []
    pair_buf: List[str] = []
    for idx, s in enumerate(students, start=1):
        reg = str(s.get("reg_no") or "—").strip()
        name = str(s.get("name") or "—").strip()
        dept = str(s.get("dept") or "—").strip()
        year = str(s.get("year") or "—").strip()
        entry = f"{idx}. {reg} - {name} ({dept} {year})"
        pair_buf.append(entry)
        if len(pair_buf) == 2:
            lines.append("  |  ".join(pair_buf))
            pair_buf = []
    if pair_buf:
        lines.append(pair_buf[0])
    return "\n".join(lines) if lines else "—"


def export_code_similarity_excel(analysis: Dict[str, Any], generated_by: str = "Faculty / Admin") -> bytes:
    """
    Builds a clean, staff-ready Excel workbook without merged top banners:
    - Row 1 is the direct AutoFilter-enabled Table Header on every sheet
    - Crisp black All Borders on every cell
    - Times New Roman font across the entire workbook
    - Consistent center alignment on structured/numeric columns
    - Dedicated categorized sheets: 90% - 100% (Critical Copy) & 80% - 90% (High Copy)
    """
    session = analysis.get("session") or {}
    clusters = analysis.get("clusters") or []

    contest_name = str(session.get("contest_name") or "Weekly Contest")
    session_date = str(session.get("session_date") or "—")

    wb = openpyxl.Workbook()
    ws_summary = wb.active
    ws_summary.title = "Cluster Summary"
    ws_crit = wb.create_sheet("90% - 100% (Critical Copy)")
    ws_high = wb.create_sheet("80% - 90% (High Copy)")

    has_moderate = any(
        float(st.get("similarity_pct", cl.get("similarity_pct", 100.0))) < 80.0
        for cl in clusters
        for st in (cl.get("students") or [])
    )
    ws_mod = wb.create_sheet("Below 80% (Moderate)") if has_moderate else None
    ws_evidence = wb.create_sheet("Matched Student Evidence")

    # Styling palette — Times New Roman + full black All Borders
    navy_fill = PatternFill("solid", fgColor="1B365D")
    zebra_fill = PatternFill("solid", fgColor="F8FAFC")
    white_fill = PatternFill("solid", fgColor="FFFFFF")
    crit_fill = PatternFill("solid", fgColor="FEE2E2")
    high_fill = PatternFill("solid", fgColor="FEF3C7")
    mod_fill = PatternFill("solid", fgColor="E0F2FE")

    hdr_font = Font(name="Times New Roman", size=11, bold=True, color="FFFFFF")
    reg_font = Font(name="Times New Roman", size=11, bold=False, color="000000")
    bold_font = Font(name="Times New Roman", size=11, bold=True, color="000000")
    crit_font = Font(name="Times New Roman", size=11, bold=True, color="991B1B")
    high_font = Font(name="Times New Roman", size=11, bold=True, color="92400E")
    mod_font = Font(name="Times New Roman", size=11, bold=True, color="1E40AF")
    code_font = Font(name="Times New Roman", size=10, bold=False, color="000000")

    black_thin = Side(border_style="thin", color="000000")
    all_borders = Border(left=black_thin, right=black_thin, top=black_thin, bottom=black_thin)

    align_center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    align_left_mid = Alignment(horizontal="left", vertical="center", wrap_text=True)

    def _band_style(band_label: str):
        if band_label.startswith("90%"):
            return crit_fill, crit_font
        if band_label.startswith("80%"):
            return high_fill, high_font
        return mod_fill, mod_font

    def _configure_sheet_chrome(ws, last_col_idx: int, last_row_idx: int, sheet_subtitle: str):
        last_col_letter = openpyxl.utils.get_column_letter(last_col_idx)
        ws.views.sheetView[0].showGridLines = True
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = f"A1:{last_col_letter}{max(1, last_row_idx)}"
        ws.oddHeader.center.text = f"&\"Times New Roman,Bold\"&11 NANDHA ENGINEERING COLLEGE — {contest_name.upper()} ({session_date}) | {sheet_subtitle}"
        ws.oddFooter.right.text = f"&\"Times New Roman\"&9 Page &P of &N | Generated by {generated_by}"

    def _style_header_row(ws, headers: List[str]):
        ws.append(headers)
        for col_i in range(1, len(headers) + 1):
            c = ws.cell(row=1, column=col_i)
            c.fill = navy_fill
            c.font = hdr_font
            c.alignment = align_center
            c.border = all_borders
        ws.row_dimensions[1].height = 28

    # Sort clusters cleanly: 90-100% first, then 80-90%, then highest similarity & largest group
    sorted_clusters = sorted(
        clusters,
        key=lambda c: (
            _band_sort_order(float(c.get("similarity_pct", 100.0))),
            -float(c.get("similarity_pct", 100.0)),
            int(c.get("q_idx", 1)),
            -int(c.get("total_matching_students", len(c.get("students") or []))),
        ),
    )

    # 1. Sheet 1: Cluster Summary (clean Row 1 headers, zero merged top banners)
    sum_headers = [
        "S.No",
        "Similarity Category",
        "Cluster ID",
        "Question No",
        "Problem Title",
        "Language",
        "Match Type",
        "Similarity %",
        "Total Students Copied",
        "Matched Reg Nos & Names",
        "Review Summary",
    ]
    _style_header_row(ws_summary, sum_headers)

    if not sorted_clusters:
        ws_summary.append([1, "—", "—", "—", "No repeated code clusters detected for selected filters", "—", "—", 0.0, 0, "—", "—"])
        for col_i in range(1, len(sum_headers) + 1):
            c = ws_summary.cell(row=2, column=col_i)
            c.font = reg_font
            c.border = all_borders
            c.alignment = align_center
        ws_summary.row_dimensions[2].height = 26
        sum_last_row = 2
    else:
        for idx, cl in enumerate(sorted_clusters, start=1):
            row_num = idx + 1
            sts = cl.get("students") or []
            sim_val = round(float(cl.get("similarity_pct", 100.0)), 1)
            band_lbl = _classify_similarity_band(sim_val)
            names_joined = _compact_student_list_for_cell(sts)
            raised_cnt = sum(1 for s in sts if s.get("review_status") in ("QUESTION_RAISED", "CONFIRMED_COPY"))
            row_vals = [
                idx,
                band_lbl,
                cl.get("cluster_id"),
                cl.get("question_label"),
                cl.get("problem_title"),
                cl.get("lang"),
                _format_match_label(cl.get("match_type", ""), sim_val),
                sim_val,
                cl.get("total_matching_students", len(sts)),
                names_joined,
                f"{raised_cnt}/{len(sts)} Questioned/Confirmed" if raised_cnt else "Pending Review",
            ]
            ws_summary.append(row_vals)
            row_bg = zebra_fill if row_num % 2 == 1 else white_fill
            band_bg, band_fnt = _band_style(band_lbl)
            for col_i in range(1, len(sum_headers) + 1):
                c = ws_summary.cell(row=row_num, column=col_i)
                c.border = all_borders
                if col_i == 2:
                    c.fill = band_bg
                    c.font = band_fnt
                elif col_i in (3, 8, 9):
                    c.fill = row_bg
                    c.font = bold_font
                else:
                    c.fill = row_bg
                    c.font = reg_font
                c.alignment = align_left_mid if col_i == 10 else align_center
                if col_i == 8:
                    c.number_format = "0.0"

            line_cnt = max(2, names_joined.count("\n") + 1)
            ws_summary.row_dimensions[row_num].height = min(400, max(28, line_cnt * 16 + 8))
        sum_last_row = len(sorted_clusters) + 1

    sum_widths = [7, 26, 13, 12, 26, 12, 21, 13, 18, 56, 22]
    for i, w in enumerate(sum_widths, start=1):
        ws_summary.column_dimensions[openpyxl.utils.get_column_letter(i)].width = w
    _configure_sheet_chrome(ws_summary, len(sum_headers), sum_last_row, "Cluster Summary")

    # Build normalized student evidence rows across all clusters
    evidence_rows: List[Dict[str, Any]] = []
    for cl in sorted_clusters:
        for st in cl.get("students") or []:
            sim_val = round(float(st.get("similarity_pct", cl.get("similarity_pct", 100.0))), 1)
            evidence_rows.append({
                "band": _classify_similarity_band(sim_val),
                "band_order": _band_sort_order(sim_val),
                "cluster_id": cl.get("cluster_id"),
                "reg_no": st.get("reg_no") or "—",
                "name": st.get("name") or "—",
                "dept": st.get("dept") or "—",
                "year": st.get("year") or "—",
                "q_idx": int(cl.get("q_idx", 1)),
                "question_label": cl.get("question_label") or f"Q{cl.get('q_idx', 1)}",
                "problem_title": cl.get("problem_title") or "Contest Problem",
                "lang": st.get("lang") or cl.get("lang") or "Code",
                "submission_id": st.get("submission_id") or "—",
                "similarity_pct": sim_val,
                "same_count": cl.get("total_matching_students", 1),
                "review_status": _format_review_label(st.get("review_status", "FLAGGED")),
                "question_note": st.get("question_note") or "",
                "code": st.get("code") or "",
            })

    evidence_rows.sort(
        key=lambda r: (r["band_order"], -r["similarity_pct"], r["q_idx"], -r["same_count"], str(r["reg_no"]))
    )

    def _populate_student_sheet(ws, rows_subset: List[Dict[str, Any]], include_code: bool, empty_msg: str, sheet_lbl: str):
        headers = [
            "S.No",
            "Similarity Category",
            "Cluster ID",
            "Register No",
            "Student Name",
            "Department",
            "Year",
            "Question No",
            "Problem Title",
            "Language",
            "Submission ID",
            "Similarity %",
            "Same Code Count",
            "Review Status",
            "Faculty Question / Remark",
        ]
        if include_code:
            headers.append("Submitted Code")
        _style_header_row(ws, headers)

        if not rows_subset:
            empty_row = [1, empty_msg] + ["—"] * (len(headers) - 2)
            ws.append(empty_row)
            for col_i in range(1, len(headers) + 1):
                c = ws.cell(row=2, column=col_i)
                c.font = reg_font
                c.border = all_borders
                c.alignment = align_center
                c.fill = white_fill
            ws.row_dimensions[2].height = 28
            last_r = 2
        else:
            for s_no, r in enumerate(rows_subset, start=1):
                row_num = s_no + 1
                vals = [
                    s_no,
                    r["band"],
                    r["cluster_id"],
                    r["reg_no"],
                    r["name"],
                    r["dept"],
                    r["year"],
                    r["question_label"],
                    r["problem_title"],
                    r["lang"],
                    r["submission_id"],
                    r["similarity_pct"],
                    r["same_count"],
                    r["review_status"],
                    r["question_note"] or "—",
                ]
                if include_code:
                    vals.append(r["code"])
                ws.append(vals)

                row_bg = zebra_fill if row_num % 2 == 1 else white_fill
                band_bg, band_fnt = _band_style(r["band"])
                for col_i in range(1, len(headers) + 1):
                    c = ws.cell(row=row_num, column=col_i)
                    c.border = all_borders
                    if col_i == 2:
                        c.fill = band_bg
                        c.font = band_fnt
                    elif include_code and col_i == 16:
                        c.fill = row_bg
                        c.font = code_font
                    elif col_i in (4, 12, 13):
                        c.fill = row_bg
                        c.font = bold_font
                    else:
                        c.fill = row_bg
                        c.font = reg_font

                    if (include_code and col_i == 16) or (col_i == 15 and r["question_note"]):
                        c.alignment = align_left_mid
                    else:
                        c.alignment = align_center

                    if col_i == 12:
                        c.number_format = "0.0"

                if include_code and r["code"]:
                    code_lines = max(2, min(18, str(r["code"]).count("\n") + 1))
                    ws.row_dimensions[row_num].height = min(320, max(26, code_lines * 14 + 8))
                else:
                    ws.row_dimensions[row_num].height = 24
            last_r = len(rows_subset) + 1

        widths = [7, 26, 13, 16, 25, 13, 9, 12, 26, 12, 15, 13, 16, 17, 28]
        if include_code:
            widths.append(58)
        for i, w in enumerate(widths, start=1):
            ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = w
        _configure_sheet_chrome(ws, len(headers), last_r, sheet_lbl)

    crit_rows = [r for r in evidence_rows if r["similarity_pct"] >= 90.0]
    high_rows = [r for r in evidence_rows if 80.0 <= r["similarity_pct"] < 90.0]
    mod_rows = [r for r in evidence_rows if r["similarity_pct"] < 80.0]

    _populate_student_sheet(
        ws_crit,
        crit_rows,
        include_code=False,
        empty_msg="No student submissions in 90% - 100% category",
        sheet_lbl="90% - 100% Critical Copy",
    )
    _populate_student_sheet(
        ws_high,
        high_rows,
        include_code=False,
        empty_msg="No student submissions in 80% - 90% category",
        sheet_lbl="80% - 90% High Copy",
    )
    if ws_mod is not None:
        _populate_student_sheet(
            ws_mod,
            mod_rows,
            include_code=False,
            empty_msg="No student submissions below 80%",
            sheet_lbl="Below 80% Moderate Match",
        )
    _populate_student_sheet(
        ws_evidence,
        evidence_rows,
        include_code=True,
        empty_msg="No matched student evidence for selected filters",
        sheet_lbl="Matched Student Evidence",
    )

    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    return out.read()
