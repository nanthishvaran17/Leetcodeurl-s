import io
import os
import re
import hashlib
import datetime
import qrcode
from typing import Optional, List
from xml.sax.saxutils import escape as xml_escape
from backend.time_utils import now_ist
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.pdfgen import canvas as pdf_canvas
from reportlab.platypus import (
    SimpleDocTemplate,
    Paragraph,
    Spacer,
    Image as RLImage,
    Table,
    TableStyle,
    HRFlowable,
    Preformatted,
    KeepTogether,
)
from sqlalchemy.orm import Session

from backend.models import Student, WeeklySession, WeeklyPublicResult, WeeklyVirtualResult
from backend.logger import logger

COLLEGE_LOGO_PATH = os.path.join(os.path.dirname(__file__), "assets", "nandha_emblem.png")
if not os.path.exists(COLLEGE_LOGO_PATH):
    COLLEGE_LOGO_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "frontend", "public", "nandha_emblem.png")

JUBILEE_LOGO_PATH = os.path.join(os.path.dirname(__file__), "assets", "nec_25_years_logo_transparent.png")
if not os.path.exists(JUBILEE_LOGO_PATH):
    JUBILEE_LOGO_PATH = os.path.join(os.path.dirname(__file__), "assets", "nec_25_years_logo.png")
if not os.path.exists(JUBILEE_LOGO_PATH):
    JUBILEE_LOGO_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "frontend", "public", "nec_25_logo.png")


def _wrap_code_for_pdf(code: str, max_cols: int = 92) -> str:
    """Wrap long source code lines cleanly so code never overflows the single black page border."""
    if not code:
        return ""
    wrapped_lines: List[str] = []
    for raw_line in str(code).replace("\r\n", "\n").replace("\r", "\n").replace("\t", "    ").split("\n"):
        if len(raw_line) <= max_cols:
            wrapped_lines.append(raw_line)
        else:
            indent_len = len(raw_line) - len(raw_line.lstrip(" "))
            cont_indent = " " * min(indent_len + 4, 16)
            chunk_start = 0
            first_chunk = True
            while chunk_start < len(raw_line):
                width = max_cols if first_chunk else max(30, max_cols - len(cont_indent))
                part = raw_line[chunk_start:chunk_start + width]
                wrapped_lines.append(part if first_chunk else f"{cont_indent}{part}")
                chunk_start += width
                first_chunk = False
    return "\n".join(wrapped_lines)


_CODE_KEYWORDS = frozenset({
    "public", "private", "protected", "class", "interface", "extends", "implements",
    "static", "final", "void", "return", "if", "else", "for", "while", "do",
    "switch", "case", "default", "break", "continue", "new", "try", "catch",
    "finally", "throw", "throws", "import", "package", "this", "super",
    "def", "from", "as", "in", "not", "and", "or", "is", "lambda", "yield",
    "with", "pass", "elif", "raise", "global", "nonlocal", "async", "await",
    "const", "let", "var", "function", "export", "struct", "typedef", "using",
    "namespace", "template", "typename", "inline", "virtual", "override",
})
_CODE_TYPES_LITERALS = frozenset({
    "int", "long", "double", "float", "char", "boolean", "bool", "byte", "short",
    "String", "Integer", "Long", "Double", "Boolean", "Character", "Object",
    "Arrays", "Math", "List", "ArrayList", "Map", "HashMap", "Set", "HashSet",
    "Queue", "Deque", "Stack", "PriorityQueue", "Collections",
    "vector", "string", "pair", "map", "unordered_map", "set", "unordered_set",
    "auto", "size_t", "std", "true", "false", "null", "None", "True", "False", "nullptr",
})
_TOKEN_RE = re.compile(
    r'("(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|//.*$|/\*.*?\*/|#(?!(?:include|define|ifdef|endif|pragma)\b).*$|\b\d+(?:\.\d+)?[lLfFuU]*\b|\b[A-Za-z_][A-Za-z0-9_]*\b)'
)


def _highlight_code_line_html(line_text: str, line_no: int, is_python: bool = False) -> str:
    """Renders one source line into XML-safe, syntax-colored HTML for ReportLab Paragraph."""
    stripped_cr = line_text.replace("\r", "")
    indent_len = len(stripped_cr) - len(stripped_cr.lstrip(" "))
    indent_html = "&nbsp;" * indent_len
    body = stripped_cr[indent_len:]

    out: List[str] = [f'<font color="#94A3B8">{line_no:02d}&nbsp;|&nbsp;</font>', indent_html]
    pos = 0
    for m in _TOKEN_RE.finditer(body):
        start, end = m.span()
        if start > pos:
            plain = xml_escape(body[pos:start]).replace(" ", "&nbsp;")
            out.append(f'<font color="#334155">{plain}</font>')
        tok = m.group(0)
        esc_tok = xml_escape(tok).replace(" ", "&nbsp;")
        if tok.startswith(("//", "/*")) or (is_python and tok.startswith("#")):
            out.append(f'<font color="#64748B"><i>{esc_tok}</i></font>')
            # Remainder of line after // or # comment stays comment-colored
            if tok.startswith("//") or (is_python and tok.startswith("#")):
                pos = len(body)
                break
        elif tok.startswith(('"', "'")):
            out.append(f'<font color="#047857">{esc_tok}</font>')
        elif tok[0].isdigit():
            out.append(f'<font color="#B45309">{esc_tok}</font>')
        elif tok in _CODE_KEYWORDS:
            out.append(f'<font color="#1D4ED8"><b>{esc_tok}</b></font>')
        elif tok in _CODE_TYPES_LITERALS:
            out.append(f'<font color="#7C3AED"><b>{esc_tok}</b></font>')
        else:
            out.append(f'<font color="#0F172A">{esc_tok}</font>')
        pos = end

    if pos < len(body):
        tail = xml_escape(body[pos:]).replace(" ", "&nbsp;")
        out.append(f'<font color="#334155">{tail}</font>')
    elif not body:
        out.append("&nbsp;")

    return "".join(out)


def _format_lang_label(raw_lang: Optional[str]) -> str:
    s = (raw_lang or "").strip().lower()
    if not s or s == "not recorded":
        return "Not Recorded"
    if "python" in s or s == "py":
        return "Python 3"
    if "cpp" in s or "c++" in s:
        return "C++"
    if "java" in s and "script" not in s:
        return "Java"
    if "javascript" in s or s == "js":
        return "JavaScript"
    if "typescript" in s or s == "ts":
        return "TypeScript"
    if "csharp" in s or "c#" in s:
        return "C#"
    if s == "c":
        return "C"
    return s.upper()


def _make_numbered_border_canvas(trace_id: str, footer_meta: str, doc_title: str):
    class _ForensicBorderCanvas(pdf_canvas.Canvas):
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
                self._draw_page_chrome(idx, total_pages)
                super().showPage()
            try:
                self.setTitle(doc_title)
                self.setAuthor("Nandha Engineering College (Autonomous)")
                self.setSubject("Official LeetCode Contest Forensic Verification Audit Report")
                self.setCreator("Nandha LeetCode Intelligence Platform")
            except Exception:
                pass
            super().save()

        def _draw_page_chrome(self, page_num: int, total_pages: int):
            self.saveState()
            page_w, page_h = A4
            margin = 20
            # Single solid black outer border per user specification
            self.setStrokeColor(colors.black)
            self.setLineWidth(1.1)
            self.rect(margin, margin, page_w - 2 * margin, page_h - 2 * margin, stroke=1, fill=0)

            # Subtle separator line inside bottom footer & Page X of Y
            self.setStrokeColor(colors.HexColor('#CBD5E1'))
            self.setLineWidth(0.5)
            self.line(margin + 10, margin + 18, page_w - margin - 10, margin + 18)

            self.setFont("Helvetica", 7.5)
            self.setFillColor(colors.HexColor('#475569'))
            self.drawString(margin + 12, margin + 6.5, f"Nandha Engineering College (Autonomous)  •  {footer_meta}  •  {trace_id}")

            self.setFont("Helvetica-Bold", 8)
            self.setFillColor(colors.black)
            self.drawRightString(page_w - margin - 12, margin + 6.5, f"Page {page_num} of {total_pages}")
            self.restoreState()

    return _ForensicBorderCanvas


def generate_forensic_audit_pdf(
    db: Session,
    student_id: Optional[int] = None,
    session_id: Optional[int] = None,
    trace_id: Optional[str] = None,
    identifier: Optional[str] = None,
    selected_questions: Optional[List[int]] = None,
) -> bytes:
    """
    Generates an official institutional PDF Forensic Contest Audit Certificate & Code Report
    with Nandha Engineering College emblem, exact session date/contest details, single black
    page border, Page X of Y pagination, and authentic session-scoped submission code.
    """
    from backend.services.forensic_audit_engine import build_normalized_forensic_report

    report = build_normalized_forensic_report(
        db,
        search=identifier or trace_id,
        session_id=session_id,
        trace_id=trace_id,
        student_id=student_id,
        selected_questions=selected_questions,
    )

    st_data = report["student"]
    c_data = report["contest"]
    p_data = report["participation"]
    v_data = report["verification"]
    res_data = report["result"]
    solved_details = report.get("solved_questions_detail") or []

    trace_id = v_data["traceId"]
    c_title_name = c_data["name"]
    c_date = c_data["date"]
    part_status = p_data["status"]
    tot_solved_tmp = p_data["solved"]
    score_tmp = p_data["score"]
    c_rank = p_data["rank"]
    c_rat = p_data["rating"]
    sha_hash = v_data["checksum"]

    dept_code_str = st_data["department"]
    dept_name_str = st_data["departmentName"]
    year_str = st_data["year"]
    username = st_data["username"]

    student_name = st_data["name"]
    student_reg = st_data["reg_no"]

    pdf_doc_title = f"{student_name} ({student_reg}) - {c_title_name} Forensic Audit Report"
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=30,
        rightMargin=30,
        topMargin=24,
        bottomMargin=34,
        title=pdf_doc_title,
        author="Nandha Engineering College (Autonomous)",
        subject=f"Official LeetCode Contest Forensic Verification Audit Report - {c_title_name}",
        creator="Nandha LeetCode Intelligence Platform",
    )

    styles = getSampleStyleSheet()

    title_style = ParagraphStyle(
        'CollegeTitle',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=15,
        leading=18,
        alignment=1, # Center
        textColor=colors.HexColor('#0F172A')
    )

    sub_style = ParagraphStyle(
        'CollegeSub',
        parent=styles['Normal'],
        fontName='Helvetica',
        fontSize=8.5,
        leading=11,
        alignment=1,
        textColor=colors.HexColor('#475569')
    )

    doc_header_style = ParagraphStyle(
        'DocHeader',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=10.5,
        leading=13.5,
        alignment=1,
        textColor=colors.HexColor('#1B365D')
    )

    sec_header_style = ParagraphStyle(
        'SecHeader',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=9.5,
        leading=12,
        textColor=colors.HexColor('#1B365D')
    )

    body_style = ParagraphStyle(
        'BodyTxt',
        parent=styles['Normal'],
        fontName='Helvetica',
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor('#1E293B')
    )

    body_bold = ParagraphStyle(
        'BodyTxtBold',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor('#0F172A')
    )

    status_pass = ParagraphStyle(
        'StatusPass',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=9,
        leading=11,
        alignment=1,
        textColor=colors.HexColor('#166534')
    )

    story = []

    # 1. Header with Left College Emblem + Center Info + Right 25 Years Logo
    logo_img = None
    if os.path.exists(COLLEGE_LOGO_PATH):
        try:
            logo_img = RLImage(COLLEGE_LOGO_PATH, width=60, height=40, mask='auto')
        except Exception:
            logo_img = None

    jubilee_img = None
    if os.path.exists(JUBILEE_LOGO_PATH):
        try:
            jubilee_img = RLImage(JUBILEE_LOGO_PATH, width=52, height=52, mask='auto')
        except Exception:
            jubilee_img = None

    college_text = [
        Paragraph("NANDHA ENGINEERING COLLEGE (AUTONOMOUS)", title_style),
        Spacer(1, 2),
        Paragraph("Approved by AICTE, New Delhi • Affiliated to Anna University, Chennai • Accredited by NAAC 'A+'", sub_style),
        Paragraph("Erode - 638 052, Tamil Nadu, India • www.nandhaengg.org", sub_style),
        Spacer(1, 4),
        Paragraph("OFFICIAL LEETCODE CONTEST FORENSIC VERIFICATION AUDIT REPORT", doc_header_style)
    ]

    if logo_img or jubilee_img:
        header_table = Table(
            [[logo_img or "", college_text, jubilee_img or ""]],
            colWidths=[60, 410, 60]
        )
        header_table.setStyle(TableStyle([
            ('VALIGN', (0,0), (-1,-1), 'MIDDLE'),
            ('ALIGN', (0,0), (0,0), 'CENTER'),
            ('ALIGN', (2,0), (2,0), 'CENTER'),
        ]))
        story.append(header_table)
    else:
        story.extend(college_text)

    story.append(Spacer(1, 5))
    story.append(HRFlowable(width="100%", thickness=1.5, color=colors.HexColor('#1B365D'), spaceAfter=5))

    # 2. Metadata Bar
    from backend.exporters.student_pdf_exporter import derive_student_batch_and_year
    dept_name = dept_name_str
    dept_code = dept_code_str
    batch_str, year_str = derive_student_batch_and_year(student_reg, st_data.get("batch"), year_str)
    contest_name = c_title_name
    session_date = c_date

    tot_solved = tot_solved_tmp
    contest_score = score_tmp
    p_status = part_status
    contest_rank = c_rank
    contest_rating = c_rat
    contest_duration = p_data.get("duration") or "—"
    finish_time_disp = p_data.get("finishTime") or "—"
    global_profile_rank = p_data.get("globalRank") or "—"
    profile_url = st_data.get("profileUrl") or f"https://leetcode.com/u/{username}"

    # 3. Student Identification Table
    student_data = [
        [
            Paragraph("<b>Student Full Name:</b>", body_style),
            Paragraph(f"<b>{student_name}</b>", body_bold),
            Paragraph("<b>Register Number:</b>", body_style),
            Paragraph(f"<b>{student_reg}</b>", body_bold)
        ],
        [
            Paragraph("<b>Department:</b>", body_style),
            Paragraph(xml_escape(str(dept_name or dept_code)), body_style),
            Paragraph("<b>Academic Year:</b>", body_style),
            Paragraph(f"{year_str} Year • Batch {batch_str}", body_style)
        ],
        [
            Paragraph("<b>LeetCode Username:</b>", body_style),
            Paragraph(f"@{username}", body_bold),
            Paragraph("<b>Profile URL:</b>", body_style),
            Paragraph(f"<font color='#2563EB'>{profile_url}</font>", body_style)
        ]
    ]

    t_student = Table(student_data, colWidths=[105, 165, 100, 165])
    t_student.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,-1), colors.HexColor('#F8FAFC')),
        ('BOX', (0,0), (-1,-1), 0.9, colors.black),
        ('INNERGRID', (0,0), (-1,-1), 0.5, colors.HexColor('#CBD5E1')),
        ('TOPPADDING', (0,0), (-1,-1), 3.5),
        ('BOTTOMPADDING', (0,0), (-1,-1), 3.5),
        ('LEFTPADDING', (0,0), (-1,-1), 6),
        ('RIGHTPADDING', (0,0), (-1,-1), 6),
    ]))
    story.append(KeepTogether([Paragraph("1. STUDENT IDENTITY & ACADEMIC REGISTRATION", sec_header_style), Spacer(1, 3), t_student]))
    story.append(Spacer(1, 6))

    # 4. Contest Verification Matrix Table
    contest_window_lbl = "08:00 PM IST" if "biweekly" in str(contest_name or "").lower() else "08:00 AM IST"
    contest_table_data = [
        [
            Paragraph("<b>Contest Name:</b>", body_style),
            Paragraph(f"<b>{xml_escape(str(contest_name))}</b>", body_bold),
            Paragraph("<b>Contest Date:</b>", body_style),
            Paragraph(f"<b>{xml_escape(str(session_date))}</b> ({contest_window_lbl})", body_bold)
        ],
        [
            Paragraph("<b>Verified Status:</b>", body_style),
            Paragraph(f"<b><font color='{'#16A34A' if 'ATTENDED' in p_status else '#DC2626'}'>{xml_escape(str(p_status))}</font></b>", body_bold),
            Paragraph("<b>Problems Solved:</b>", body_style),
            Paragraph(f"<b>{tot_solved} / 4 Problems</b> (Score: {contest_score})", body_bold)
        ],
        [
            Paragraph("<b>Contest Global Rank:</b>", body_style),
            Paragraph(f"<b>{xml_escape(str(contest_rank))}</b>" + (f" <font size='7.5' color='#475569'>(Profile: {xml_escape(str(global_profile_rank))})</font>" if global_profile_rank and global_profile_rank != "—" and global_profile_rank != contest_rank else ""), body_bold),
            Paragraph("<b>Contest Rating:</b>", body_style),
            Paragraph(f"<b>{xml_escape(str(contest_rating))}</b>", body_bold)
        ],
        [
            Paragraph("<b>Contest Duration:</b>", body_style),
            Paragraph(f"<b>{xml_escape(str(contest_duration))}</b>", body_bold),
            Paragraph("<b>Finish Clock Time:</b>", body_style),
            Paragraph(f"<b>{xml_escape(str(finish_time_disp))}</b>", body_bold)
        ]
    ]

    t_contest = Table(contest_table_data, colWidths=[105, 165, 100, 165])
    t_contest.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,-1), colors.HexColor('#F8FAFC')),
        ('BOX', (0,0), (-1,-1), 0.9, colors.black),
        ('INNERGRID', (0,0), (-1,-1), 0.5, colors.HexColor('#CBD5E1')),
        ('TOPPADDING', (0,0), (-1,-1), 3.5),
        ('BOTTOMPADDING', (0,0), (-1,-1), 3.5),
        ('LEFTPADDING', (0,0), (-1,-1), 6),
        ('RIGHTPADDING', (0,0), (-1,-1), 6),
    ]))
    story.append(KeepTogether([Paragraph("2. CONTEST VERIFICATION & PERFORMANCE RECORD", sec_header_style), Spacer(1, 3), t_contest]))
    story.append(Spacer(1, 5))

    # 5. Solved / Selected Question Breakdown & Authentic Code Section (strictly only solved/selected — zero fake code)
    q_th_style = ParagraphStyle('QTh', fontName='Helvetica-Bold', fontSize=8, alignment=1, textColor=colors.white)
    q_rows = [
        [
            Paragraph("<b>Question</b>", q_th_style),
            Paragraph("<b>Question Name</b>", q_th_style),
            Paragraph("<b>Language</b>", q_th_style),
            Paragraph("<b>Score Weight</b>", q_th_style),
            Paragraph("<b>Status</b>", q_th_style),
        ]
    ]

    if solved_details:
        for qd in solved_details:
            q_num = qd.get("q_num", 1)
            q_title_txt = xml_escape(str(qd.get("title") or f"Question {q_num}"))
            q_lang_txt = xml_escape(_format_lang_label(qd.get("lang")))
            q_pts_txt = f"{qd.get('max_points', 0)} Points"
            q_rows.append([
                Paragraph(f"<b>Q{q_num}</b>", body_bold),
                Paragraph(q_title_txt, body_style),
                Paragraph(f"<b>{q_lang_txt}</b>", body_bold),
                Paragraph(q_pts_txt, body_style),
                Paragraph("<font color='#16A34A'><b>AC (Solved)</b></font>", body_bold),
            ])
    else:
        q_rows.append([
            Paragraph("—", body_style),
            Paragraph("No solved questions recorded for this contest selection.", body_style),
            Paragraph("—", body_style),
            Paragraph("0 Points", body_style),
            Paragraph("<font color='#64748B'>Not Solved</font>", body_style),
        ])

    t_q = Table(q_rows, colWidths=[58, 227, 85, 75, 90])
    t_q.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,0), colors.HexColor('#1B365D')),
        ('BOX', (0,0), (-1,-1), 0.9, colors.HexColor('#0F172A')),
        ('INNERGRID', (0,0), (-1,-1), 0.5, colors.HexColor('#CBD5E1')),
        ('ALIGN', (0,0), (0,-1), 'CENTER'),
        ('ALIGN', (2,0), (-1,-1), 'CENTER'),
        ('VALIGN', (0,0), (-1,-1), 'MIDDLE'),
        ('TOPPADDING', (0,0), (-1,-1), 3.5),
        ('BOTTOMPADDING', (0,0), (-1,-1), 3.5),
    ]))
    story.append(t_q)
    story.append(Spacer(1, 6))

    # 6. Authentic Submission Source Code Blocks (1 block per selected/solved question)
    if solved_details:
        sec3_hdr = Paragraph(f"3. VERIFIED CONTEST SUBMISSION CODE ({len(solved_details)} SELECTED)", sec_header_style)

        code_line_style = ParagraphStyle(
            'CodeLineStyle',
            fontName='Courier',
            fontSize=7.4,
            leading=10.2,
            textColor=colors.HexColor('#0F172A'),
        )
        code_hdr_style = ParagraphStyle(
            'CodeHdrStyle',
            parent=styles['Normal'],
            fontName='Helvetica-Bold',
            fontSize=8.3,
            leading=11,
            textColor=colors.white,
        )

        for q_idx_pos, qd in enumerate(solved_details):
            q_num = qd.get("q_num", 1)
            q_title_txt = re.sub(r"\b(Ii|Iii|Iv|Vi|Vii|Viii)\b", lambda m: m.group(1).upper(), str(qd.get("title") or f"Question {q_num}"))
            q_title_txt = xml_escape(q_title_txt)
            q_lang_label = _format_lang_label(qd.get("lang"))
            q_lang_txt = xml_escape(q_lang_label)
            is_python_code = "python" in q_lang_label.lower()
            sub_id_txt = f"Sub #{xml_escape(str(qd['submission_id']))}" if qd.get("submission_id") else "Verified AC"
            rt_mem_parts = [p for p in [qd.get("runtime"), qd.get("memory")] if p]
            meta_suffix = "  |  ".join([sub_id_txt] + [xml_escape(str(p)) for p in rt_mem_parts])

            header_para = Paragraph(
                f"Q{q_num}: {q_title_txt}  —  Language: {q_lang_txt}  ({meta_suffix})",
                code_hdr_style,
            )

            raw_code = qd.get("code")
            has_verbatim_code = bool(raw_code and str(raw_code).strip())
            table_rows = [[header_para]]
            wrapped_line_count = 1
            if has_verbatim_code:
                wrapped_lines = _wrap_code_for_pdf(str(raw_code), max_cols=90).split("\n")
                wrapped_line_count = len(wrapped_lines)
                chunk_size = 8
                for c_idx in range(0, len(wrapped_lines), chunk_size):
                    chunk_lines = wrapped_lines[c_idx:c_idx + chunk_size]
                    colored_html = "<br/>".join(
                        _highlight_code_line_html(ln, c_idx + offset + 1, is_python=is_python_code)
                        for offset, ln in enumerate(chunk_lines)
                    )
                    table_rows.append([Paragraph(colored_html, code_line_style)])
            else:
                table_rows.append([Paragraph(
                    f"<i>Verified Accepted (AC) submission recorded for {xml_escape(str(contest_name))} ({xml_escape(str(session_date))}) in {q_lang_txt}. Direct source code requires active LeetCode session sync; no placeholder/dummy code generated.</i>",
                    body_style,
                )])

            code_box = Table(table_rows, colWidths=[535], repeatRows=1)
            code_box.setStyle(TableStyle([
                ('BACKGROUND', (0,0), (0,0), colors.HexColor('#1B365D')),
                ('BACKGROUND', (0,1), (0,-1), colors.HexColor('#FFFFFF')),
                ('BOX', (0,0), (-1,-1), 0.9, colors.HexColor('#0F172A')),
                ('LINEBELOW', (0,0), (0,0), 0.8, colors.HexColor('#1B365D')),
                ('TOPPADDING', (0,0), (0,0), 4),
                ('BOTTOMPADDING', (0,0), (0,0), 4),
                ('TOPPADDING', (0,1), (0,-1), 1.5 if has_verbatim_code else 3.5),
                ('BOTTOMPADDING', (0,1), (0,-1), 1.5 if has_verbatim_code else 3.5),
                ('TOPPADDING', (0,1), (0,1), 5 if has_verbatim_code else 3.5),
                ('BOTTOMPADDING', (0,-1), (0,-1), 5 if has_verbatim_code else 3.5),
                ('LEFTPADDING', (0,0), (-1,-1), 7),
                ('RIGHTPADDING', (0,0), (-1,-1), 7),
            ]))
            # Keep section header glued to its first code block so no heading is ever orphaned at bottom of a page
            block_gap = 6 if has_verbatim_code else 4
            if q_idx_pos == 0 and wrapped_line_count <= 48:
                story.append(KeepTogether([sec3_hdr, Spacer(1, 3), code_box, Spacer(1, block_gap)]))
            elif wrapped_line_count <= 48:
                story.append(KeepTogether([code_box, Spacer(1, block_gap)]))
            else:
                if q_idx_pos == 0:
                    story.append(sec3_hdr)
                    story.append(Spacer(1, 3))
                story.append(code_box)
                story.append(Spacer(1, block_gap))

    # 7. Cryptographic Source Audit Trail — always KeepTogether with its heading so "4." is never orphaned
    audit_section_num = 4 if solved_details else 3
    sec4_hdr = Paragraph(f"{audit_section_num}. CRYPTOGRAPHIC EVIDENCE & SOURCE AUDIT TRAIL", sec_header_style)

    audit_data = [
        [
            Paragraph("<b>Forensic Trace ID:</b>", body_style),
            Paragraph(f"<code>{xml_escape(str(trace_id))}</code>", body_bold),
            Paragraph("<b>Verification Status:</b>", body_style),
            Paragraph("<b><font color='#16A34A'>AUTHENTIC & SEALED</font></b>", status_pass)
        ],
        [
            Paragraph("<b>Source Engine:</b>", body_style),
            Paragraph(xml_escape(str(v_data.get("sourceEngine", "LeetCode GraphQL API"))), body_style),
            Paragraph("<b>Retrieved Timestamp:</b>", body_style),
            Paragraph(xml_escape(str(v_data.get("retrievedAt") or now_ist().strftime("%d %b %Y, %I:%M:%S %p IST"))), body_style)
        ],
        [
            Paragraph("<b>SHA-256 Checksum:</b>", body_style),
            Paragraph(f"<font size='7' color='#475569'><code>{sha_hash}</code></font>", body_style),
            Paragraph("<b>Audit Engine:</b>", body_style),
            Paragraph(xml_escape(str(v_data.get("auditEngine", "Nandha Autonomous Forensic Audit Engine"))), body_style)
        ]
    ]

    t_audit = Table(audit_data, colWidths=[105, 190, 100, 140])
    t_audit.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,-1), colors.HexColor('#F8FAFC')),
        ('BOX', (0,0), (-1,-1), 0.9, colors.HexColor('#0F172A')),
        ('INNERGRID', (0,0), (-1,-1), 0.5, colors.HexColor('#CBD5E1')),
        ('TOPPADDING', (0,0), (-1,-1), 3.5),
        ('BOTTOMPADDING', (0,0), (-1,-1), 3.5),
        ('LEFTPADDING', (0,0), (-1,-1), 6),
        ('RIGHTPADDING', (0,0), (-1,-1), 6),
    ]))

    # 8. Digital Cryptographic QR Verification Seal (clean single seal block — zero manual signature placeholders)
    qr = qrcode.QRCode(box_size=3, border=1)
    frontend_url = os.getenv("FRONTEND_URL", os.getenv("FRONTEND_ORIGIN", "http://10.11.16.250")).rstrip("/")
    verify_url = f"{frontend_url}/verify/{trace_id}"
    qr.add_data(verify_url)
    qr.make(fit=True)
    qr_img = qr.make_image(fill_color="#1B365D", back_color="white")
    qr_buf = io.BytesIO()
    qr_img.save(qr_buf)
    qr_buf.seek(0)
    rl_qr = RLImage(qr_buf, width=48, height=48)

    qr_info_html = (
        f"<b><font color='#1B365D' size='9'>DIGITAL QR VERIFICATION SEAL</font></b><br/>"
        f"<font size='7.8' color='#334155'>Scan this QR code or open the link below to independently verify contest authenticity, solved count, and submission integrity.</font><br/>"
        f"<font size='7.5' color='#1D4ED8'><u>{xml_escape(verify_url)}</u></font>"
    )
    t_qr = Table(
        [[rl_qr, Paragraph(qr_info_html, body_style)]],
        colWidths=[64, 471],
    )
    t_qr.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,-1), colors.HexColor('#EFF6FF')),
        ('BOX', (0,0), (-1,-1), 0.85, colors.HexColor('#1B365D')),
        ('ALIGN', (0,0), (0,0), 'CENTER'),
        ('VALIGN', (0,0), (-1,-1), 'MIDDLE'),
        ('TOPPADDING', (0,0), (-1,-1), 5),
        ('BOTTOMPADDING', (0,0), (-1,-1), 5),
        ('LEFTPADDING', (0,0), (-1,-1), 8),
        ('RIGHTPADDING', (0,0), (-1,-1), 8),
    ]))

    story.append(Spacer(1, 2))
    story.append(KeepTogether([sec4_hdr, Spacer(1, 3), t_audit, Spacer(1, 6), t_qr]))

    footer_meta = f"{contest_name} ({session_date}) • {student_reg}"
    doc.build(story, canvasmaker=_make_numbered_border_canvas(trace_id, footer_meta, pdf_doc_title))
    buffer.seek(0)
    return buffer.getvalue()
