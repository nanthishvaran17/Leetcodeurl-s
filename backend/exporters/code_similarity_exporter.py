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
- Wrapped verbatim source code block inside each cluster box showing total matched students
"""

from __future__ import annotations

from collections import defaultdict
import hashlib
import io
import os
import re
from typing import Any, Dict, List, Tuple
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


def _wrap_code_for_pdf(code: str, max_cols: int = 104, max_lines: int = 34) -> str:
    if not code:
        return ""
    wrapped: List[str] = []
    prev_blank = False
    for raw_line in str(code).replace("\r\n", "\n").replace("\r", "\n").replace("\t", "    ").split("\n"):
        if not raw_line.strip():
            # Collapse blank lines inside code so vertical PDF space stays compact for staff scanning
            if prev_blank or not wrapped:
                continue
            prev_blank = True
            continue
        prev_blank = False
        if len(raw_line) <= max_cols:
            wrapped.append(raw_line)
        else:
            indent_len = len(raw_line) - len(raw_line.lstrip(" "))
            cont_indent = " " * min(indent_len + 4, 14)
            pos = 0
            first = True
            while pos < len(raw_line):
                width = max_cols if first else max(32, max_cols - len(cont_indent))
                chunk = raw_line[pos : pos + width]
                wrapped.append(chunk if first else f"{cont_indent}{chunk}")
                pos += width
                first = False
    if len(wrapped) > max_lines:
        return "\n".join(wrapped[:max_lines]) + f"\n... [+{len(wrapped) - max_lines} more lines — open Portal/Excel for full code]"
    return "\n".join(wrapped)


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


def _year_sort_rank(raw_year: Any) -> int:
    clean = _format_year_compact(raw_year).upper()
    return {"I": 1, "II": 2, "III": 3, "IV": 4}.get(clean, 99)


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
            margin = 14
            # Clean outer border
            self.setStrokeColor(colors.HexColor("#1E293B"))
            self.setLineWidth(0.9)
            self.rect(margin, margin, page_w - 2 * margin, page_h - 2 * margin, stroke=1, fill=0)

            self.setStrokeColor(colors.HexColor("#CBD5E1"))
            self.setLineWidth(0.45)
            self.line(margin + 8, margin + 16, page_w - margin - 8, margin + 16)

            self.setFont("Times-Roman", 7.6)
            self.setFillColor(colors.HexColor("#334155"))
            self.drawString(margin + 10, margin + 5.5, f"Nandha Engineering College (Autonomous)  •  {footer_meta}  •  {trace_id}")

            self.setFont("Times-Bold", 8.2)
            self.setFillColor(colors.HexColor("#0F172A"))
            self.drawRightString(page_w - margin - 10, margin + 5.5, f"Page {page_num} of {total_pages}")
            self.restoreState()

    return _SimilarityPdfCanvas


def export_code_similarity_pdf(analysis: Dict[str, Any], generated_by: str = "Faculty / Admin") -> bytes:
    """Builds the official compact NEC Code Similarity Evidence PDF report using Times New Roman."""
    session = analysis.get("session") or {}
    filters = analysis.get("filters_applied") or {}
    stats = analysis.get("stats") or {}
    clusters_raw = analysis.get("clusters") or []
    # Order clusters strictly Q1 -> Q2 -> Q3 -> Q4 and sequential cluster ID order
    clusters = sorted(
        clusters_raw,
        key=lambda c: (
            int(c.get("q_idx") or 99),
            -int(c.get("total_matching_students") or 0),
            -int(c.get("scoped_student_count") or len(c.get("students") or [])),
            -float(c.get("similarity_pct") or 0.0),
            str(c.get("cluster_id") or ""),
        ),
    )

    contest_name = str(session.get("contest_name") or "Weekly Contest")
    session_date = str(session.get("session_date") or "—")
    dept_filter = str(filters.get("dept") or "ALL")
    year_filter = str(filters.get("year") or "ALL")
    q_filter = filters.get("q_idx")
    lang_filter = str(filters.get("lang") or "ALL").strip()
    dept_display = _resolve_dept_display(dept_filter, clusters)
    year_display = "All Years" if year_filter in ("ALL", "", "NONE") else f"{year_filter} Year"
    q_base = f"Q{q_filter}" if q_filter else "All Questions (Q1–Q4)"
    q_display = q_base if lang_filter.upper() in ("ALL", "", "NONE") else f"{q_base} • {lang_filter}"
    generated_at_str = now_ist().strftime("%d-%b-%Y %I:%M %p IST")

    trace_seed = f"{session.get('id')}|{dept_filter}|{year_filter}|{len(clusters)}|{generated_at_str}"
    trace_id = f"SIM-{hashlib.sha256(trace_seed.encode('utf-8')).hexdigest()[:10].upper()}"
    doc_title = f"{contest_name} - Code Similarity Evidence Report"

    # Wider usable width (555pt) & tighter vertical margins reduce page count dramatically while preserving clarity
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=20,
        rightMargin=20,
        topMargin=20,
        bottomMargin=34,
        title=doc_title,
        author="Nandha Engineering College (Autonomous)",
    )

    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("NecTitle", parent=styles["Normal"], fontName="Times-Bold", fontSize=14, leading=16.5, alignment=1, textColor=colors.HexColor("#0F172A"))
    sub_st = ParagraphStyle("NecSub", parent=styles["Normal"], fontName="Times-Roman", fontSize=8.0, leading=10.0, alignment=1, textColor=colors.HexColor("#334155"))
    rep_st = ParagraphStyle("NecRep", parent=styles["Normal"], fontName="Times-Bold", fontSize=10.4, leading=12.8, alignment=1, textColor=colors.HexColor("#1E3A8A"))
    lbl_st = ParagraphStyle("Lbl", parent=styles["Normal"], fontName="Times-Bold", fontSize=8.0, leading=10.0, textColor=colors.HexColor("#0F172A"))
    val_st = ParagraphStyle("Val", parent=styles["Normal"], fontName="Times-Roman", fontSize=8.0, leading=10.0, textColor=colors.HexColor("#0F172A"))
    tbl_hdr_st = ParagraphStyle("TblHdr", parent=styles["Normal"], fontName="Times-Bold", fontSize=7.6, leading=9.2, textColor=colors.white)
    tbl_cell_st = ParagraphStyle("TblCell", parent=styles["Normal"], fontName="Times-Roman", fontSize=7.5, leading=9.0, textColor=colors.HexColor("#0F172A"))
    tbl_center_st = ParagraphStyle("TblCenter", parent=tbl_cell_st, alignment=1)
    tbl_bold_st = ParagraphStyle("TblBold", parent=styles["Normal"], fontName="Times-Bold", fontSize=7.5, leading=9.0, textColor=colors.HexColor("#0F172A"))
    cohort_hdr_st = ParagraphStyle("CohortHdr", parent=styles["Normal"], fontName="Times-Bold", fontSize=7.5, leading=9.2, textColor=colors.HexColor("#1E3A8A"))
    cohort_strip_st = ParagraphStyle("CohortStrip", parent=styles["Normal"], fontName="Times-Italic", fontSize=7.3, leading=9.0, textColor=colors.HexColor("#1E293B"))
    sec_hdr_st = ParagraphStyle("SecHdr", parent=styles["Normal"], fontName="Times-Bold", fontSize=10.0, leading=12.5, textColor=colors.HexColor("#1B365D"))
    code_st = ParagraphStyle("CodePre", parent=styles["Normal"], fontName="Courier-Bold", fontSize=6.9, leading=8.3, textColor=colors.black)

    story: List[Any] = []

    # 1. College Emblem + 25 Years Jubilee Header
    logo_img = RLImage(COLLEGE_LOGO_PATH, width=52, height=35, mask="auto") if os.path.exists(COLLEGE_LOGO_PATH) else ""
    jubilee_img = RLImage(JUBILEE_LOGO_PATH, width=44, height=44, mask="auto") if os.path.exists(JUBILEE_LOGO_PATH) else ""
    header_center = [
        Paragraph("NANDHA ENGINEERING COLLEGE (AUTONOMOUS)", title_st),
        Spacer(1, 1.5),
        Paragraph("Approved by AICTE, New Delhi • Affiliated to Anna University, Chennai • Accredited by NAAC with 'A+' Grade", sub_st),
        Paragraph("Erode - 638 052, Tamil Nadu, India • Code Similarity & Academic Integrity Directorate", sub_st),
        Spacer(1, 3),
        Paragraph("WEEKLY CONTEST CODE SIMILARITY & REPEATED SUBMISSION AUDIT REPORT", rep_st),
    ]
    if logo_img or jubilee_img:
        hdr_tbl = Table([[logo_img or "", header_center, jubilee_img or ""]], colWidths=[58, 439, 58])
        hdr_tbl.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("ALIGN", (0, 0), (0, 0), "CENTER"),
            ("ALIGN", (2, 0), (2, 0), "CENTER"),
        ]))
        story.append(hdr_tbl)
    else:
        story.extend(header_center)

    story.append(Spacer(1, 4))
    story.append(HRFlowable(width="100%", thickness=1.2, color=colors.HexColor("#1B365D"), spaceAfter=5))

    # 2. Report Metadata Box (Department, Year, Contest, Question, Logged-in Generator)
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
    meta_tbl = Table(meta_rows, colWidths=[78, 254, 76, 147])
    meta_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
        ("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#1B365D")),
        ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.append(meta_tbl)
    story.append(Spacer(1, 5))

    # 3. KPI Summary Box
    kpi_rows = [
        [
            Paragraph("<b>Submissions Scanned</b>", ParagraphStyle("K1", parent=lbl_st, alignment=1)),
            Paragraph("<b>Repeated Code Clusters</b>", ParagraphStyle("K2", parent=lbl_st, alignment=1)),
            Paragraph("<b>Matched Students</b>", ParagraphStyle("K3", parent=lbl_st, alignment=1)),
            Paragraph("<b>Questions Raised</b>", ParagraphStyle("K4", parent=lbl_st, alignment=1)),
        ],
        [
            Paragraph(f"<b>{stats.get('scoped_submissions', 0)}</b>", ParagraphStyle("KV1", parent=title_st, fontSize=11.5)),
            Paragraph(f"<b>{stats.get('repeated_clusters', 0)}</b>", ParagraphStyle("KV2", parent=title_st, fontSize=11.5, textColor=colors.HexColor("#B91C1C"))),
            Paragraph(f"<b>{stats.get('matched_students_count', 0)}</b>", ParagraphStyle("KV3", parent=title_st, fontSize=11.5, textColor=colors.HexColor("#1E3A8A"))),
            Paragraph(f"<b>{stats.get('questions_raised_count', 0)}</b>", ParagraphStyle("KV4", parent=title_st, fontSize=11.5, textColor=colors.HexColor("#92400E"))),
        ],
    ]
    kpi_tbl = Table(kpi_rows, colWidths=[138.75, 138.75, 138.75, 138.75])
    kpi_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#EFF6FF")),
        ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#94A3B8")),
        ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
        ("TOPPADDING", (0, 0), (-1, -1), 3.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
    ]))
    story.append(kpi_tbl)
    story.append(Spacer(1, 7))

    # Helper to build the Question-Wise Summary Table (placed upfront for instant staff clarity!)
    def _build_q_summary_section() -> List[Any]:
        by_q: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
        for cl in clusters:
            by_q[int(cl.get("q_idx") or 1)].append(cl)

        q_title_lookup = {int(q.get("q_idx") or 0): q.get("problem_title") for q in (analysis.get("questions") or []) if q.get("q_idx")}
        sum_rows: List[List[Any]] = [[
            Paragraph("Cluster ID", tbl_hdr_st),
            Paragraph("Language & Match", ParagraphStyle("SumLH", parent=tbl_hdr_st, alignment=1)),
            Paragraph("Students (1 Code)", ParagraphStyle("SumCH", parent=tbl_hdr_st, alignment=1)),
            Paragraph("Dept & Year Cohort Breakdown", tbl_hdr_st),
            Paragraph("Matched Student Register Numbers", tbl_hdr_st),
        ]]
        sum_styles: List[Tuple[Any, ...]] = [
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1B365D")),
            ("BOX", (0, 0), (-1, -1), 0.85, colors.HexColor("#0F172A")),
            ("INNERGRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#CBD5E1")),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 2.5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ]

        grand_clusters = 0
        grand_unique_students: set = set()

        for q_num in sorted(set(list(by_q.keys()) + list(q_title_lookup.keys()))):
            if q_num <= 0:
                continue
            q_cls = by_q.get(q_num, [])
            q_title = q_title_lookup.get(q_num) or (q_cls[0].get("problem_title") if q_cls else f"Question {q_num}")
            q_unique_sids = {
                st.get("student_id")
                for cl in q_cls
                for st in (cl.get("students") or [])
                if st.get("student_id") is not None
            }
            grand_unique_students.update(q_unique_sids)
            grand_clusters += len(q_cls)

            q_hdr_row = len(sum_rows)
            sum_rows.append([
                Paragraph(
                    f"<b>Q{q_num}: {xml_escape(str(q_title))}</b>  —  {len(q_cls)} Repeated Code Group{'s' if len(q_cls) != 1 else ''}  |  {len(q_unique_sids)} Unique Student{'s' if len(q_unique_sids) != 1 else ''}",
                    cohort_hdr_st,
                ),
                "", "", "", "",
            ])
            sum_styles.append(("SPAN", (0, q_hdr_row), (-1, q_hdr_row)))
            sum_styles.append(("BACKGROUND", (0, q_hdr_row), (-1, q_hdr_row), colors.HexColor("#EFF6FF")))

            if not q_cls:
                empty_q_row = len(sum_rows)
                sum_rows.append([
                    Paragraph(f"No repeated code clusters recorded for Q{q_num} under current filters.", tbl_cell_st),
                    "", "", "", "",
                ])
                sum_styles.append(("SPAN", (0, empty_q_row), (-1, empty_q_row)))
                sum_styles.append(("BACKGROUND", (0, empty_q_row), (-1, empty_q_row), colors.white))
                continue

            sum_styles.append(("NOSPLIT", (0, q_hdr_row), (-1, q_hdr_row + 1)))

            for z_idx, cl in enumerate(q_cls):
                sts = sorted(
                    list(cl.get("students") or []),
                    key=lambda s: (str(s.get("dept") or ""), _year_sort_rank(s.get("year")), str(s.get("reg_no") or "")),
                )
                scoped_n = len(sts)
                total_n = int(cl.get("total_matching_students") or scoped_n)
                is_unique_cluster = str(cl.get("match_type") or "").upper() == "UNIQUE"
                if is_unique_cluster:
                    cnt_str = "1 Student"
                else:
                    cnt_str = f"{scoped_n} Student{'s' if scoped_n != 1 else ''}" if scoped_n == total_n else f"{scoped_n} / {total_n}"

                dept_yr_tally: Dict[Tuple[str, str], int] = defaultdict(int)
                for st in sts:
                    dept_yr_tally[(str(st.get("dept") or "—"), _format_year_compact(st.get("year")))] += 1
                tally_txt = ", ".join(f"{dc} {yr}: {cnt}" for (dc, yr), cnt in dept_yr_tally.items()) or "—"

                reg_list = [str(st.get("reg_no") or st.get("name") or "") for st in sts if (st.get("reg_no") or st.get("name"))]
                regs_txt = (", ".join(reg_list[:8]) + f" (+{len(reg_list) - 8})") if len(reg_list) > 8 else (", ".join(reg_list) or "—")

                match_summary_lbl = "Original" if is_unique_cluster else f"{float(cl.get('similarity_pct', 100.0)):.1f}%"
                r_i = len(sum_rows)
                sum_rows.append([
                    Paragraph(f"<b>{xml_escape(str(cl.get('cluster_id') or 'CL'))}</b>", tbl_bold_st),
                    Paragraph(xml_escape(f"{cl.get('lang', 'Code')} • {match_summary_lbl}"), tbl_center_st),
                    Paragraph(f"<b>{xml_escape(cnt_str)}</b>", ParagraphStyle("SumCC", parent=tbl_bold_st, alignment=1, textColor=colors.HexColor("#1E3A8A"))),
                    Paragraph(xml_escape(tally_txt), tbl_cell_st),
                    Paragraph(xml_escape(regs_txt), tbl_cell_st),
                ])
                if z_idx % 2 == 1:
                    sum_styles.append(("BACKGROUND", (0, r_i), (-1, r_i), colors.HexColor("#F8FAFC")))

        tot_i = len(sum_rows)
        sum_rows.append([
            Paragraph("<b>OVERALL TOTAL</b>", tbl_bold_st),
            Paragraph("—", tbl_center_st),
            Paragraph(f"<b>{grand_clusters} Groups / {stats.get('matched_students_count', len(grand_unique_students))} Students</b>", ParagraphStyle("TotCnt", parent=tbl_bold_st, alignment=1, textColor=colors.HexColor("#B91C1C"))),
            Paragraph(xml_escape(f"Scanned: {stats.get('scoped_submissions', 0)}"), tbl_bold_st),
            Paragraph(xml_escape(f"Questions Raised: {stats.get('questions_raised_count', 0)}"), tbl_bold_st),
        ])
        sum_styles.append(("BACKGROUND", (0, tot_i), (-1, tot_i), colors.HexColor("#E2E8F0")))

        sum_tbl = Table(sum_rows, colWidths=[68, 86, 86, 150, 165], repeatRows=1)
        sum_tbl.setStyle(TableStyle(sum_styles))
        return [
            Paragraph("OVERALL QUESTION-WISE REPEATED CODE SUMMARY (Q1 – Q4)", sec_hdr_st),
            Spacer(1, 3),
            sum_tbl,
            Spacer(1, 8),
        ]

    # 4. Executive Question-Wise Overview First + Detailed Student/Code Evidence Clusters Next
    if not clusters:
        empty_box = Table(
            [[Paragraph("No repeated or matching code clusters detected for the selected Contest / Department / Year filters.", val_st)]],
            colWidths=[555],
        )
        empty_box.setStyle(TableStyle([
            ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#CBD5E1")),
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
            ("TOPPADDING", (0, 0), (-1, -1), 12),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 12),
            ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ]))
        story.append(empty_box)
    else:
        story.extend(_build_q_summary_section())
        story.append(HRFlowable(width="100%", thickness=1.0, color=colors.HexColor("#CBD5E1"), spaceAfter=5))
        story.append(Paragraph("DETAILED CLUSTER EVIDENCE & MATCHED CODE SNAPSHOTS (Q1 – Q4)", sec_hdr_st))
        story.append(Spacer(1, 4))

        for cl in clusters:
            c_id = cl.get("cluster_id", "CL")
            q_lbl = cl.get("question_label", f"Q{cl.get('q_idx', 1)}")
            p_title = cl.get("problem_title", "Contest Problem")
            lang = cl.get("lang", "Code")
            match_lbl = _format_match_label(cl.get("match_type", ""), float(cl.get("similarity_pct", 100.0)))
            raw_students = list(cl.get("students") or [])

            # Group & sort students by (Department, Academic Year, Student Name, Reg No)
            students_sorted = sorted(
                raw_students,
                key=lambda s: (
                    str(s.get("dept") or ""),
                    _year_sort_rank(s.get("year")),
                    str(s.get("name") or "").upper(),
                    str(s.get("reg_no") or ""),
                ),
            )
            scoped_cnt = len(students_sorted)
            total_same = int(cl.get("total_matching_students") or scoped_cnt)
            if str(cl.get("match_type") or "").upper() == "UNIQUE":
                count_badge_txt = "Original Submission (1 Student)"
            else:
                count_badge_txt = f"Matched: {total_same} Students" if scoped_cnt == total_same else f"{scoped_cnt} Shown ({total_same} Total Same Code)"

            cohort_keys = [
                (str(s.get("dept") or "—"), _format_year_compact(s.get("year")))
                for s in students_sorted
            ]
            cohort_counts: Dict[Tuple[str, str], int] = defaultdict(int)
            for ck in cohort_keys:
                cohort_counts[ck] += 1
            unique_cohorts = list(cohort_counts.keys())

            banner_para = Paragraph(
                f"<b>{xml_escape(c_id)}</b>  |  <b>{xml_escape(q_lbl)}: {xml_escape(p_title)}</b>  |  {xml_escape(lang)}  |  {xml_escape(match_lbl)}",
                ParagraphStyle("ClBanner", parent=tbl_hdr_st, fontSize=8.1, leading=10),
            )
            count_para = Paragraph(
                f"<b>{xml_escape(count_badge_txt)}</b>",
                ParagraphStyle("ClCount", parent=tbl_hdr_st, fontSize=8.0, alignment=2),
            )

            # Row 0 = Cluster Banner, Row 1 = Column Headers (repeatRows=2 -> zero orphaned banners)
            st_rows: List[List[Any]] = [
                [banner_para, "", "", "", "", count_para, ""],
                [
                    Paragraph("S.No", ParagraphStyle("SNoH", parent=tbl_hdr_st, alignment=1)),
                    Paragraph("Register No", ParagraphStyle("RegH", parent=tbl_hdr_st, alignment=1)),
                    Paragraph("Student Name", tbl_hdr_st),
                    Paragraph("Dept / Year", ParagraphStyle("DeptH", parent=tbl_hdr_st, alignment=1)),
                    Paragraph("Q.No", ParagraphStyle("QH", parent=tbl_hdr_st, alignment=1)),
                    Paragraph("Match %", ParagraphStyle("MatchH", parent=tbl_hdr_st, alignment=1)),
                    Paragraph("Submission ID & Review Note", ParagraphStyle("SubH", parent=tbl_hdr_st, alignment=1)),
                ],
            ]

            extra_styles: List[Tuple[Any, ...]] = [
                ("SPAN", (0, 0), (4, 0)),
                ("SPAN", (5, 0), (6, 0)),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1B365D")),
                ("VALIGN", (0, 0), (-1, 0), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, 0), 3.5),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 3.5),
                ("LEFTPADDING", (0, 0), (-1, 0), 6),
                ("RIGHTPADDING", (0, 0), (-1, 0), 6),
                ("BACKGROUND", (0, 1), (-1, 1), colors.HexColor("#334155")),
                ("NOSPLIT", (0, 0), (-1, 2)),
            ]

            # Compact cohort overview line for multi-cohort clusters (avoids bloating smaller clusters with extra divider rows)
            if len(unique_cohorts) > 1 and scoped_cnt < 10:
                cohort_summary = ", ".join(f"{dc} ({yr}): {cnt}" for (dc, yr), cnt in cohort_counts.items())
                strip_i = len(st_rows)
                st_rows.append([
                    Paragraph(f"Cohort Groups: {xml_escape(cohort_summary)}", cohort_strip_st),
                    "", "", "", "", "", "",
                ])
                extra_styles.append(("SPAN", (0, strip_i), (-1, strip_i)))
                extra_styles.append(("BACKGROUND", (0, strip_i), (-1, strip_i), colors.HexColor("#EDF2F7")))
                extra_styles.append(("TOPPADDING", (0, strip_i), (-1, strip_i), 2))
                extra_styles.append(("BOTTOMPADDING", (0, strip_i), (-1, strip_i), 2))
                extra_styles.append(("NOSPLIT", (0, 0), (-1, strip_i + 1)))

            show_cohort_dividers = len(unique_cohorts) > 1 and scoped_cnt >= 10
            last_cohort: Tuple[str, str] | None = None
            data_row_indices: List[int] = []

            for idx, st in enumerate(students_sorted, 1):
                c_key = (str(st.get("dept") or "—"), _format_year_compact(st.get("year")))
                if show_cohort_dividers and c_key != last_cohort:
                    last_cohort = c_key
                    grp_row_idx = len(st_rows)
                    grp_cnt = cohort_counts[c_key]
                    grp_yr_lbl = f"{c_key[1]} Year" if c_key[1] not in ("—", "") else "Year —"
                    st_rows.append([
                        Paragraph(
                            f"{xml_escape(c_key[0])} — {xml_escape(grp_yr_lbl)}  ({grp_cnt} Student{'s' if grp_cnt != 1 else ''})",
                            cohort_hdr_st,
                        ),
                        "", "", "", "", "", "",
                    ])
                    extra_styles.append(("SPAN", (0, grp_row_idx), (-1, grp_row_idx)))
                    extra_styles.append(("BACKGROUND", (0, grp_row_idx), (-1, grp_row_idx), colors.HexColor("#E2E8F0")))
                    extra_styles.append(("TOPPADDING", (0, grp_row_idx), (-1, grp_row_idx), 2))
                    extra_styles.append(("BOTTOMPADDING", (0, grp_row_idx), (-1, grp_row_idx), 2))
                    extra_styles.append(("NOSPLIT", (0, grp_row_idx), (-1, grp_row_idx + 1)))
                    if grp_row_idx == 2:
                        extra_styles.append(("NOSPLIT", (0, 0), (-1, 3)))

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

                dept_year_txt = f"{c_key[0]} / {c_key[1]}"
                row_i = len(st_rows)
                data_row_indices.append(row_i)
                st_rows.append([
                    Paragraph(str(idx), tbl_center_st),
                    Paragraph(xml_escape(str(st.get("reg_no") or "—")), ParagraphStyle("RegC", parent=tbl_bold_st, alignment=1)),
                    Paragraph(xml_escape(str(st.get("name") or "—")), tbl_cell_st),
                    Paragraph(xml_escape(dept_year_txt), tbl_center_st),
                    Paragraph(xml_escape(q_lbl), ParagraphStyle("QCell", parent=tbl_bold_st, alignment=1)),
                    Paragraph(f"{float(st.get('similarity_pct', 100.0)):.1f}%", ParagraphStyle("MatchCell", parent=tbl_bold_st, alignment=1)),
                    Paragraph(xml_escape(sub_txt).replace("\n", "<br/>"), tbl_center_st),
                ])

            for zebra_i, r_idx in enumerate(data_row_indices):
                bg_c = colors.HexColor("#F8FAFC") if zebra_i % 2 == 1 else colors.white
                extra_styles.append(("BACKGROUND", (0, r_idx), (-1, r_idx), bg_c))

            ext_count = int(cl.get("external_peer_count") or 0)
            if ext_count > 0:
                ext_depts = ", ".join(f"{k}: {v}" for k, v in (cl.get("external_peer_depts") or {}).items())
                ext_i = len(st_rows)
                st_rows.append([
                    Paragraph("+", ParagraphStyle("PlusC", parent=tbl_bold_st, alignment=1)),
                    Paragraph("OTHER", ParagraphStyle("ExtReg", parent=tbl_bold_st, alignment=1)),
                    Paragraph(f"{ext_count} additional student(s) outside current role scope ({xml_escape(ext_depts)})", tbl_cell_st),
                    Paragraph("—", tbl_center_st),
                    Paragraph(xml_escape(q_lbl), ParagraphStyle("QCellExt", parent=tbl_bold_st, alignment=1)),
                    Paragraph("—", tbl_center_st),
                    Paragraph("Scope-protected", tbl_center_st),
                ])
                extra_styles.append(("BACKGROUND", (0, ext_i), (-1, ext_i), colors.HexColor("#F8FAFC")))

            st_tbl = Table(st_rows, colWidths=[28, 74, 152, 64, 32, 46, 159], repeatRows=2)
            base_tbl_style = [
                ("BOX", (0, 0), (-1, -1), 0.85, colors.HexColor("#0F172A")),
                ("INNERGRID", (0, 1), (-1, -1), 0.35, colors.HexColor("#CBD5E1")),
                ("LINEBELOW", (0, 0), (-1, 0), 0.7, colors.HexColor("#0F172A")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 1), (-1, -1), 1.8),
                ("BOTTOMPADDING", (0, 1), (-1, -1), 1.8),
                ("LEFTPADDING", (0, 1), (-1, -1), 4),
                ("RIGHTPADDING", (0, 1), (-1, -1), 4),
            ]
            st_tbl.setStyle(TableStyle(base_tbl_style + extra_styles))
            story.append(st_tbl)

            # High-contrast dark code block directly after matching students
            wrapped_code = _wrap_code_for_pdf(cl.get("canonical_code", ""))
            code_line_count = wrapped_code.count("\n") + 1
            if str(cl.get("match_type") or "").upper() == "UNIQUE":
                code_hdr_lbl = f"Submitted Code ({c_id} • {q_lbl} • {lang}) — Original Submission (1 Student)"
            else:
                code_hdr_lbl = f"Submitted Code ({c_id} • {q_lbl} • {lang}) — Shared by {total_same} Student{'s' if total_same != 1 else ''}"
            code_box = Table(
                [
                    [Paragraph(f"<b>{xml_escape(code_hdr_lbl)}</b>", ParagraphStyle("CodeHdr", parent=lbl_st, fontSize=7.5, textColor=colors.HexColor("#0F172A")))],
                    [Preformatted(wrapped_code, code_st)],
                ],
                colWidths=[555],
                repeatRows=1,
            )
            code_box_style = [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#E2E8F0")),
                ("BACKGROUND", (0, 1), (-1, 1), colors.white),
                ("BOX", (0, 0), (-1, -1), 0.85, colors.HexColor("#0F172A")),
                ("LINEBELOW", (0, 0), (-1, 0), 0.5, colors.HexColor("#64748B")),
                ("TOPPADDING", (0, 0), (-1, -1), 2.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ]
            if code_line_count <= 36:
                code_box_style.append(("NOSPLIT", (0, 0), (-1, -1)))
                code_box.setStyle(TableStyle(code_box_style))
                story.append(KeepTogether([code_box]))
            else:
                code_box.setStyle(TableStyle(code_box_style))
                story.append(code_box)
            story.append(Spacer(1, 6))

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
def _classify_similarity_band(sim_pct: float, match_type: str = "") -> str:
    if str(match_type or "").upper() == "UNIQUE":
        return "Original / Unique Solution"
    if sim_pct >= 90.0:
        return "90% - 100% (Critical Copy)"
    if sim_pct >= 80.0:
        return "80% - 90% (High Copy)"
    return "Below 80% (Moderate)"


def _band_sort_order(sim_pct: float, match_type: str = "") -> int:
    if str(match_type or "").upper() == "UNIQUE":
        return 3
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
    uniq_fill = PatternFill("solid", fgColor="DCFCE7")

    hdr_font = Font(name="Times New Roman", size=11, bold=True, color="FFFFFF")
    reg_font = Font(name="Times New Roman", size=11, bold=False, color="000000")
    bold_font = Font(name="Times New Roman", size=11, bold=True, color="000000")
    crit_font = Font(name="Times New Roman", size=11, bold=True, color="991B1B")
    high_font = Font(name="Times New Roman", size=11, bold=True, color="92400E")
    mod_font = Font(name="Times New Roman", size=11, bold=True, color="1E40AF")
    uniq_font = Font(name="Times New Roman", size=11, bold=True, color="166534")
    code_font = Font(name="Times New Roman", size=10, bold=False, color="000000")

    black_thin = Side(border_style="thin", color="000000")
    all_borders = Border(left=black_thin, right=black_thin, top=black_thin, bottom=black_thin)

    align_center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    align_left_mid = Alignment(horizontal="left", vertical="center", wrap_text=True)

    def _band_style(band_label: str):
        if band_label.startswith("Original"):
            return uniq_fill, uniq_font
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
            _band_sort_order(float(c.get("similarity_pct", 100.0)), str(c.get("match_type") or "")),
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
            mt_raw = str(cl.get("match_type") or "")
            band_lbl = _classify_similarity_band(sim_val, mt_raw)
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
        mt_raw = str(cl.get("match_type") or "").upper()
        for st in cl.get("students") or []:
            sim_val = round(float(st.get("similarity_pct", cl.get("similarity_pct", 100.0))), 1)
            evidence_rows.append({
                "match_type": mt_raw,
                "band": _classify_similarity_band(sim_val, mt_raw),
                "band_order": _band_sort_order(sim_val, mt_raw),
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

    crit_rows = [r for r in evidence_rows if r["match_type"] != "UNIQUE" and r["similarity_pct"] >= 90.0]
    high_rows = [r for r in evidence_rows if r["match_type"] != "UNIQUE" and 80.0 <= r["similarity_pct"] < 90.0]
    mod_rows = [r for r in evidence_rows if r["match_type"] != "UNIQUE" and r["similarity_pct"] < 80.0]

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
