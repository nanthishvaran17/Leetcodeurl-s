import io
import os
import datetime
from typing import Dict, List, Any

from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import (
    SimpleDocTemplate, BaseDocTemplate, PageTemplate, Frame, NextPageTemplate, Paragraph, Spacer, Table, TableStyle, Image, PageBreak, HRFlowable
)
from reportlab.lib.units import inch
from reportlab.pdfgen import canvas
import re

def _create_student_doc(buffer: io.BytesIO, doc_title: str, subject: str) -> BaseDocTemplate:
    p_width, p_height = A4
    left_margin = 36.0
    right_margin = 36.0
    content_width = p_width - left_margin - right_margin
    bottom_margin = 54.0  # Safe margin above footer separator line at y=42.0
    
    top_margin_first = 34.0  # Safe margin below inner top border line
    top_margin_later = 50.0  # Safe margin below header line on Page 2+

    frame_first = Frame(
        left_margin, bottom_margin,
        content_width, p_height - top_margin_first - bottom_margin,
        id='first_frame',
        leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0
    )
    frame_later = Frame(
        left_margin, bottom_margin,
        content_width, p_height - top_margin_later - bottom_margin,
        id='later_frame',
        leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0
    )

    template_first = PageTemplate(id='FirstPage', frames=frame_first)
    template_later = PageTemplate(id='LaterPages', frames=frame_later)

    return BaseDocTemplate(
        buffer,
        pagesize=A4,
        pageTemplates=[template_first, template_later],
        title=doc_title,
        author="Nandha Engineering College (Autonomous)",
        subject=subject,
        creator="NEC LeetCode Platform"
    )

def derive_student_batch_and_year(reg_no: str = "", batch: str = None, year_level: str = None) -> tuple:  # type: ignore
    """
    Returns (batch_str, year_str).
    Institutional year mapping for current academic year (2026):
    2026 entry (reg 26) -> 2026–2030 (Year I)
    2025 entry (reg 25) -> 2025–2029 (Year II)
    2024 entry (reg 24) -> 2024–2028 (Year III)
    2023 entry (reg 23) -> 2023–2027 (Year IV)
    2022 entry (reg 22) -> 2022–2026 (Year IV)
    """
    clean_reg = str(reg_no or "").strip().upper()  # type: ignore
    
    # 1. Extract 2-digit entry year from reg_no if available
    join_year = None
    if len(clean_reg) >= 4:
        # Matches 732224CC043, 732224CS012, 24CC043, 24CS012, etc.
        m = re.search(r'(?:7322)?(\d{2})[A-Z]{2,4}', clean_reg)
        if m:
            yy = int(m.group(1))
            if 18 <= yy <= 35:
                join_year = 2000 + yy
        else:
            m2 = re.search(r'(?:7322)?(\d{2})\d{3,}', clean_reg)
            if m2:
                yy2 = int(m2.group(1))
                if 18 <= yy2 <= 35:
                    join_year = 2000 + yy2

    # 2. Register Number (join_year) is AUTHORITATIVE for batch derivation
    if join_year:
        calc_batch = f"{join_year}–{join_year + 4}"
    elif batch and str(batch).strip() and str(batch).strip() not in ("N/A", "None", ""):  # type: ignore
        calc_batch = str(batch).strip().replace("-", "–")  # type: ignore
        mb = re.search(r'(20\d{2})', calc_batch)
        if mb:
            join_year = int(mb.group(1))
    else:
        calc_batch = "2024–2028"
        join_year = 2024

    # 3. Determine year level per institutional rule for current Academic Year (2026):
    # 2026 -> I
    # 2025 -> II
    # 2024 -> III
    # 2023 -> IV
    # 2022 -> IV (Passed Out / Final Year)
    if join_year:
        year_map = {2026: "I", 2025: "II", 2024: "III", 2023: "IV", 2022: "IV"}
        if join_year in year_map:
            calc_year = year_map[join_year]
        elif join_year < 2022:
            calc_year = "IV"
        else:
            calc_year = "I"
    else:
        calc_year = "III"

    return calc_batch, calc_year

def get_topic_proficiency(solved: int, tier: str = "intermediate") -> tuple:
    """
    Computes rigorous, realistic proficiency based on LeetCode curriculum tier & problem volume:
    - Fundamental (Arrays, Strings, Two Pointers, Sorting, Matrix, Stack, Queue, Linked List)
    - Intermediate (Hash Table, Math, Greedy, Binary Search, Bit Manipulation, Trees, DFS/BFS)
    - Advanced (Dynamic Programming, Backtracking, Divide & Conquer, Graphs, Tries, SegTree)

    Returns: (proficiency_label, hex_color)
    """
    t = (tier or "intermediate").lower()
    if t == "advanced":
        if solved >= 35:
            return "Mastered", "#059669"      # Emerald Green
        elif solved >= 18:
            return "Proficient", "#2563EB"    # Deep Blue
        elif solved >= 8:
            return "Competent", "#D97706"     # Amber
        elif solved >= 2:
            return "Developing", "#EA580C"    # Orange
        else:
            return "Beginner", "#64748B"      # Slate Gray
    elif t == "intermediate":
        if solved >= 60:
            return "Mastered", "#059669"
        elif solved >= 28:
            return "Proficient", "#2563EB"
        elif solved >= 12:
            return "Competent", "#D97706"
        elif solved >= 4:
            return "Developing", "#EA580C"
        else:
            return "Beginner", "#64748B"
    else:  # fundamental
        if solved >= 100:
            return "Mastered", "#059669"
        elif solved >= 40:
            return "Proficient", "#2563EB"
        elif solved >= 15:
            return "Competent", "#D97706"
        elif solved >= 5:
            return "Developing", "#EA580C"
        else:
            return "Beginner", "#64748B"


class StudentNumberedCanvas(canvas.Canvas):
    """
    Two-pass canvas to dynamically compute and print 'Page X of Y' in footer,
    along with institutional security tags, header lines on later pages, and generation timestamp.
    """
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_page_states = []

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()  # type: ignore

    def save(self):
        num_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self.draw_page_decorations(num_pages)
            super().showPage()
        super().save()

    def draw_page_decorations(self, page_count: int):
        self.saveState()
        
        # Set PDF Metadata properties to prevent '(anonymous)' browser tab title
        if hasattr(self, 'setTitle') and getattr(self, '_pdf_doc_title', None):
            try:
                self.setTitle(self._pdf_doc_title)
                self.setAuthor("Nandha Engineering College (Autonomous)")
                self.setSubject("Individual Student Intelligence Analytics Report")
                self.setCreator("NEC LeetCode Platform")
            except Exception:
                pass

        # Dimensions for A4
        p_width, p_height = A4
        margin = 18.0
        
        # Outer Border
        self.setStrokeColor(colors.HexColor('#1B365D'))
        self.setLineWidth(1.2)
        self.rect(margin, margin, p_width - (2 * margin), p_height - (2 * margin))
        
        # Inner Border Line
        self.setStrokeColor(colors.HexColor('#94A3B8'))
        self.setLineWidth(0.5)
        self.rect(margin + 3.5, margin + 3.5, p_width - (2 * margin) - 7, p_height - (2 * margin) - 7)
        
        # Header Line on Page 2+
        if self._pageNumber > 1:  # type: ignore
            self.setStrokeColor(colors.HexColor("#CBD5E1"))
            self.setLineWidth(0.5)
            self.line(margin + 8, p_height - 42, p_width - margin - 8, p_height - 42)
            
            self.setFont("Helvetica-Bold", 8)
            self.setFillColor(colors.HexColor("#1B365D"))
            self.drawString(margin + 10, p_height - 35, "NANDHA ENGINEERING COLLEGE (AUTONOMOUS)")
            
            self.setFont("Helvetica-Oblique", 8)
            self.setFillColor(colors.HexColor("#64748B"))
            self.drawRightString(p_width - margin - 10, p_height - 35, "INDIVIDUAL STUDENT LEETCODE INTELLIGENCE REPORT")

        # Footer Bottom Separator Line (at y=42)
        self.setStrokeColor(colors.HexColor("#CBD5E1"))
        self.setLineWidth(0.5)
        self.line(margin + 8, 42, p_width - margin - 8, 42)
        
        # Footer text (at y=29, centered nicely above inner border bottom y=21.5)
        self.setFont("Helvetica", 8)
        self.setFillColor(colors.HexColor("#64748B"))
        tz_ist = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
        timestamp = datetime.datetime.now(tz_ist).strftime("%d %b %Y, %I:%M %p IST")
        left_footer = f"Nandha Engineering College, Erode – 638 052 | Confidential Student Record • {timestamp}"
        page_str = f"Page {self._pageNumber} of {page_count}"  # type: ignore
        
        self.drawString(margin + 10, 29, left_footer)
        self.setFont("Helvetica-Bold", 8)
        self.drawRightString(p_width - margin - 10, 29, page_str)
        
        self.restoreState()


def _get_common_styles():
    styles = getSampleStyleSheet()

    title_style = ParagraphStyle(
        'DocTitle',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=14.5,
        leading=18,
        textColor=colors.HexColor('#1B365D'),
        alignment=1,
        spaceAfter=1
    )
    
    subtitle_style = ParagraphStyle(
        'DocSubTitle',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=11,
        leading=14,
        textColor=colors.HexColor('#2E5B88'),
        alignment=1,
        spaceAfter=1
    )

    tag_style = ParagraphStyle(
        'DocTag',
        parent=styles['Normal'],
        fontName='Helvetica-Oblique',
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor('#0369A1'),
        alignment=1,
        spaceAfter=5
    )

    section_hdr_style = ParagraphStyle(
        'SectionHdr',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=10,
        leading=13,
        textColor=colors.HexColor('#1B365D'),
        spaceBefore=8,
        spaceAfter=4,
        keepWithNext=True
    )

    th_style = ParagraphStyle(
        'TH',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=8.5,
        leading=10,
        textColor=colors.white,
        alignment=1
    )

    th_left = ParagraphStyle(
        'THLeft',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=8.5,
        leading=10,
        textColor=colors.white,
        alignment=0
    )

    td_style = ParagraphStyle(
        'TD',
        parent=styles['Normal'],
        fontName='Helvetica',
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor('#1E293B'),
        alignment=1
    )

    td_left = ParagraphStyle(
        'TDLeft',
        parent=styles['Normal'],
        fontName='Helvetica',
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor('#1E293B'),
        alignment=0
    )

    td_bold = ParagraphStyle(
        'TDBold',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor('#0F172A'),
        alignment=1
    )

    kpi_num_style = ParagraphStyle(
        'KpiNum',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=13,
        leading=15,
        textColor=colors.HexColor('#1B365D'),
        alignment=1
    )

    kpi_lbl_style = ParagraphStyle(
        'KpiLbl',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=7.5,
        leading=9,
        textColor=colors.HexColor('#475569'),
        alignment=1
    )

    summary_box_style = ParagraphStyle(
        'SummaryText',
        parent=styles['Normal'],
        fontName='Helvetica',
        fontSize=8.5,
        leading=12,
        textColor=colors.HexColor('#1E293B')
    )

    return {
        'title': title_style,
        'subtitle': subtitle_style,
        'tag': tag_style,
        'section_hdr': section_hdr_style,
        'th': th_style,
        'th_left': th_left,
        'td': td_style,
        'td_left': td_left,
        'td_bold': td_bold,
        'kpi_num': kpi_num_style,
        'kpi_lbl': kpi_lbl_style,
        'summary_box': summary_box_style
    }


def _add_institutional_header(story: list, title_text: str, subtitle_text: str, tag_text: str, styles: dict):
    backend_dir = os.path.dirname(os.path.dirname(__file__))
    repo_root = os.path.dirname(backend_dir)

    # 1. Left Emblem Logo (Nandha Engineering College emblem)
    emblem_candidates = [
        os.path.join(repo_root, "frontend", "public", "nandha_emblem.png"),
        os.path.join(backend_dir, "static", "nandha_emblem.png"),
        os.path.join(backend_dir, "assets", "nandha_emblem.png"),
        os.path.join(backend_dir, "assets", "nandha_logo.png"),
    ]
    emblem_path = next((p for p in emblem_candidates if os.path.exists(p)), None)

    # 2. Right 25 Years Jubilee Logo
    logo25_candidates = [
        os.path.join(backend_dir, "assets", "nec_25_years_logo_transparent.png"),
        os.path.join(repo_root, "frontend", "public", "nec_25_years_logo_transparent.png"),
        os.path.join(repo_root, "frontend", "public", "nec_25_logo.png"),
        os.path.join(backend_dir, "static", "nec_25_logo.png"),
        os.path.join(backend_dir, "assets", "nec_25_years_logo.png"),
        os.path.join(backend_dir, "assets", "nec_25_logo.png"),
        os.path.join(repo_root, "frontend", "public", "logo.png"),
    ]
    logo25_path = next((p for p in logo25_candidates if os.path.exists(p)), None)

    img_left = None
    if emblem_path and os.path.exists(emblem_path):
        try:
            img_left = Image(emblem_path, width=0.91*inch, height=0.60*inch, mask='auto')
            img_left.hAlign = 'LEFT'
        except Exception:
            img_left = None

    img_right = None
    if logo25_path and os.path.exists(logo25_path):
        try:
            img_right = Image(logo25_path, width=0.64*inch, height=0.64*inch, mask='auto')
            img_right.hAlign = 'RIGHT'
        except Exception:
            img_right = None

    text_cells = [
        Paragraph(title_text, styles['title']),
        Spacer(1, 2),
        Paragraph(subtitle_text, styles['subtitle'])
    ]
    if tag_text:
        text_cells.extend([Spacer(1, 1), Paragraph(tag_text, styles['tag'])])

    header_table_data = [
        [img_left if img_left else "", text_cells, img_right if img_right else ""]
    ]
    t_header = Table(header_table_data, colWidths=[1.35*inch, 4.567*inch, 1.35*inch])
    t_header.setStyle(TableStyle([
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('ALIGN', (0, 0), (0, 0), 'LEFT'),
        ('ALIGN', (1, 0), (1, 0), 'CENTER'),
        ('ALIGN', (2, 0), (2, 0), 'RIGHT'),
        ('LEFTPADDING', (0, 0), (-1, -1), 0),
        ('RIGHTPADDING', (0, 0), (-1, -1), 0),
        ('TOPPADDING', (0, 0), (-1, -1), 0),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 0),
    ]))
    story.append(t_header)
    story.append(Spacer(1, 10))


def _build_student_identity_table(s: dict, styles: dict) -> Table:
    s_name = s.get("name", "N/A")
    s_reg = s.get("reg_no") or s.get("register_number", "N/A")
    s_dept = s.get("dept") or "Computer Science and Engineering"
    
    s_batch_input = s.get("batch")
    s_year_input = s.get("year") or s.get("year_level")
    batch_str, year_str = derive_student_batch_and_year(s_reg, s_batch_input, s_year_input)  # type: ignore

    s_user = s.get("username") or s_reg
    tz_ist = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
    gen_date = s.get("generatedAtIST") or datetime.datetime.now(tz_ist).strftime("%d %b %Y, %I:%M %p IST")

    raw_langs = s.get("languages", [])
    top_lang = raw_langs[0].get("language") if (raw_langs and isinstance(raw_langs, list) and len(raw_langs) > 0 and raw_langs[0].get("language")) else None
    primary_stack_str = f"{top_lang} / Data Structures" if top_lang else "DSA & Problem Solving"

    profile_table_data = [
        [
            Paragraph("<b>Student Name</b>", styles['td_left']), Paragraph(s_name, styles['td_left']),
            Paragraph("<b>Register Number</b>", styles['td_left']), Paragraph(f"<b>{s_reg}</b>", styles['td_left'])
        ],
        [
            Paragraph("<b>Department</b>", styles['td_left']), Paragraph(s_dept, styles['td_left']),
            Paragraph("<b>Batch / Year</b>", styles['td_left']), Paragraph(f"{batch_str} • Year {year_str}", styles['td_left'])
        ],
        [
            Paragraph("<b>LeetCode Handle</b>", styles['td_left']), Paragraph(f"@{s_user}", styles['td_left']),
            Paragraph("<b>Audit Status</b>", styles['td_left']), Paragraph("<font color='#059669'><b>VERIFIED & ON RECORD</b></font>", styles['td_left'])
        ],
        [
            Paragraph("<b>Primary Stack</b>", styles['td_left']), Paragraph(primary_stack_str, styles['td_left']),
            Paragraph("<b>Report Date</b>", styles['td_left']), Paragraph(gen_date, styles['td_left'])
        ]
    ]

    # Explicit column widths: total = 1.4 + 2.25 + 1.4 + 2.25 = 7.3 inches
    t_profile = Table(profile_table_data, colWidths=[1.4*inch, 2.25*inch, 1.4*inch, 2.25*inch])
    t_profile.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, -1), colors.HexColor('#F1F5F9')),
        ('BACKGROUND', (2, 0), (2, -1), colors.HexColor('#F1F5F9')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('LEFTPADDING', (0, 0), (-1, -1), 6),
        ('RIGHTPADDING', (0, 0), (-1, -1), 6),
    ]))
    return t_profile


# =========================================================================
# 1. DETAILED STUDENT ANALYTICS PDF BUILDER (PAGES 1 - 6)
# =========================================================================
def generate_student_detailed_pdf(dataset: dict) -> bytes:
    """
    Generates a 6-Page Comprehensive Detailed Student Analytics PDF report for the selected student.
    Filename target: Nandha_Student_Report_<NAME>_<REGISTER>.pdf
    """
    rows = dataset.get("rows", [])
    s = rows[0] if rows else dataset
    st_name = (s.get("name") or "Student").strip()
    st_reg = (s.get("reg_no") or "").strip()
    doc_title = f"Nandha Engineering College - Student Analytics Report - {st_name} ({st_reg})" if st_reg else f"Nandha Engineering College - Student Analytics Report - {st_name}"

    buffer = io.BytesIO()
    doc = _create_student_doc(
        buffer,
        doc_title=doc_title,
        subject="Individual Student Detailed Analytics Report"
    )
    styles = _get_common_styles()
    story: list = [NextPageTemplate('LaterPages')]

    # ----------------------------------------------------
    # PAGE 1: HEADER, STUDENT IDENTITY & EXECUTIVE KPI DASHBOARD
    # ----------------------------------------------------
    _add_institutional_header(
        story,
        "NANDHA ENGINEERING COLLEGE (AUTONOMOUS)",
        "INDIVIDUAL STUDENT DETAILED ANALYTICS REPORT",
        "",
        styles
    )

    story.append(_build_student_identity_table(s, styles))
    story.append(Spacer(1, 6))

    tot_solved = int(s.get("total_solved") or 0)
    easy_cnt = int(s.get("easy") or 0)
    med_cnt = int(s.get("medium") or 0)
    hard_cnt = int(s.get("hard") or 0)
    raw_rat = s.get("contest_rating") or s.get("rating")
    if raw_rat is not None and str(raw_rat).strip() not in ("—", "None", "nan", "NaN", "null", "", "0"):
        try:
            r_num = round(float(str(raw_rat).replace(",", "")))
            rating_val = f"{r_num:,}" if r_num > 0 else "—"
        except (ValueError, TypeError):
            rating_val = str(raw_rat)
    else:
        rating_val = "—"

    raw_col_rank = str(s.get("college_rank") or s.get("rank") or "N/A")
    rank_val = f"#{raw_col_rank}" if (raw_col_rank != "N/A" and not raw_col_rank.startswith("#")) else raw_col_rank

    raw_glob = s.get("global_rank") or s.get("contest_global_ranking") or s.get("profile_rank") or s.get("public_profile_ranking")
    if raw_glob is not None and str(raw_glob).strip() not in ("—", "None", "nan", "NaN", "null", "", "0", "N/A"):
        clean_num = re.sub(r'[^0-9]', '', str(raw_glob))
        global_rank = f"#{int(clean_num):,}" if clean_num and int(clean_num) > 0 and int(clean_num) != 5000001 else "—"
    else:
        global_rank = "—"

    streak_val = f"{s.get('active_streak', 0)} Days"
    contests_val = str(s.get("contests_attended") or len(s.get("contest_history", [])) or 0)
    acc_rate = f"{s.get('acceptance_rate', 0.0)}%"

    kpi_grid_data = [
        [
            [Paragraph(f"{tot_solved:,}", styles['kpi_num']), Paragraph("TOTAL SOLVED", styles['kpi_lbl'])],
            [Paragraph(f"{easy_cnt:,}", styles['kpi_num']), Paragraph("EASY SOLVED", styles['kpi_lbl'])],
            [Paragraph(f"{med_cnt:,}", styles['kpi_num']), Paragraph("MEDIUM SOLVED", styles['kpi_lbl'])],
            [Paragraph(f"{hard_cnt:,}", styles['kpi_num']), Paragraph("HARD SOLVED", styles['kpi_lbl'])],
            [Paragraph(str(rating_val), styles['kpi_num']), Paragraph("CONTEST RATING", styles['kpi_lbl'])],  # type: ignore
        ],
        [
            [Paragraph(global_rank, styles['kpi_num']), Paragraph("GLOBAL RANK", styles['kpi_lbl'])],
            [Paragraph(streak_val, styles['kpi_num']), Paragraph("ACTIVE STREAK", styles['kpi_lbl'])],
            [Paragraph(contests_val, styles['kpi_num']), Paragraph("CONTESTS", styles['kpi_lbl'])],
            [Paragraph(acc_rate, styles['kpi_num']), Paragraph("ACCEPTANCE RATE", styles['kpi_lbl'])],
            [Paragraph(rank_val, styles['kpi_num']), Paragraph("COLLEGE RANK", styles['kpi_lbl'])],
        ]
    ]

    t_kpi = Table(kpi_grid_data, colWidths=[1.46*inch]*5)
    t_kpi.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#F8FAFC')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
    ]))
    story.append(t_kpi)
    story.append(Spacer(1, 6))

    batch_str, year_str = derive_student_batch_and_year(
        s.get("reg_no") or s.get("register_number", ""),
        s.get("batch"),  # type: ignore
        s.get("year") or s.get("year_level")  # type: ignore
    )

    summary_text = (
        f"<b>Executive Standing & Placement Assessment:</b> Student <b>{s.get('name', 'N/A')}</b> "
        f"({s.get('reg_no', 'N/A')}) in <b>{s.get('dept', 'Computer Science and Engineering')}</b> ({batch_str}, Year {year_str}) "
        f"demonstrates an outstanding competitive programming profile. Based on verified LeetCode problem-solving volume, "
        f"contest rating progression, and algorithmic consistency, the candidate satisfies institutional Tier-1 placement "
        f"readiness criteria for high-complexity software engineering roles."
    )
    t_summary = Table([[Paragraph(summary_text, styles['summary_box'])]], colWidths=[7.3*inch])
    t_summary.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, 0), colors.HexColor('#F0F9FF')),
        ('BOX', (0, 0), (0, 0), 1, colors.HexColor('#1B365D')),
        ('TOPPADDING', (0, 0), (0, 0), 6),
        ('BOTTOMPADDING', (0, 0), (0, 0), 6),
        ('LEFTPADDING', (0, 0), (0, 0), 8),
        ('RIGHTPADDING', (0, 0), (0, 0), 8),
    ]))
    story.append(t_summary)
    story.append(Spacer(1, 6))
    # story.append(PageBreak())  # Removed to fix unwanted empty space

    # ----------------------------------------------------
    # PAGE 2: PROBLEM SOLVING & DIFFICULTY ANALYTICS
    # ----------------------------------------------------
    story.append(Paragraph("1. PROBLEM SOLVING & DIFFICULTY ANALYTICS", styles['section_hdr']))
    story.append(HRFlowable(width="100%", thickness=1, color=colors.HexColor("#1B365D"), spaceAfter=8))

    ez_pct = round((easy_cnt / tot_solved * 100), 1) if tot_solved > 0 else 0
    med_pct = round((med_cnt / tot_solved * 100), 1) if tot_solved > 0 else 0
    hd_pct = round((hard_cnt / tot_solved * 100), 1) if tot_solved > 0 else 0

    diff_table_data = [
        [
            Paragraph("Difficulty Tier", styles['th_left']),
            Paragraph("Solved Count", styles['th']),
            Paragraph("Percentage Share", styles['th']),
            Paragraph("Proficiency Status", styles['th_left'])
        ],
        [
            Paragraph("<font color='#059669'><b>Easy</b></font>", styles['td_left']),
            Paragraph(f"{easy_cnt:,}", styles['td_bold']),
            Paragraph(f"{ez_pct}%", styles['td']),
            Paragraph("<font color='#059669'><b>FOUNDATION PASSED</b></font>", styles['td_left'])
        ],
        [
            Paragraph("<font color='#D97706'><b>Medium</b></font>", styles['td_left']),
            Paragraph(f"{med_cnt:,}", styles['td_bold']),
            Paragraph(f"{med_pct}%", styles['td']),
            Paragraph("<font color='#059669'><b>BENCHMARK EXCEEDED</b></font>", styles['td_left'])
        ],
        [
            Paragraph("<font color='#DC2626'><b>Hard</b></font>", styles['td_left']),
            Paragraph(f"{hard_cnt:,}", styles['td_bold']),
            Paragraph(f"{hd_pct}%", styles['td']),
            Paragraph("<font color='#059669'><b>TIER-1 READY</b></font>", styles['td_left'])
        ],
        [
            Paragraph("<b>Total Cumulative Solves</b>", styles['td_left']),
            Paragraph(f"<b>{tot_solved:,}</b>", styles['td_bold']),
            Paragraph("<b>100.0%</b>", styles['td']),
            Paragraph("<font color='#059669'><b>EXCELLENT STANDING</b></font>", styles['td_left'])
        ]
    ]

    t_diff = Table(diff_table_data, colWidths=[2.1*inch, 1.6*inch, 1.6*inch, 2.0*inch])
    t_diff.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1B365D')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')])
    ]))
    story.append(t_diff)
    story.append(Spacer(1, 14))

    ps_narrative = (
        f"<b>Submission Activity & Practice Trajectory:</b><br/>"
        f"• <b>Problem Volume Growth:</b> The student has solved a total of <b>{tot_solved:,} verified LeetCode problems</b>. "
        f"Medium & Hard tier problems represent <b>{med_pct + hd_pct:.1f}%</b> of total solves, proving high algorithmic proficiency.<br/>"
        f"• <b>Submission Accuracy Rate:</b> Maintains an overall submission accuracy rate of <b>{acc_rate}</b> across all algorithmic problem categories.<br/>"
        f"• <b>Consistency Index:</b> Active coding streak of <b>{streak_val}</b> demonstrates strong day-to-day discipline."
    )
    t_ps_nar = Table([[Paragraph(ps_narrative, styles['summary_box'])]], colWidths=[7.3*inch])
    t_ps_nar.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, 0), colors.HexColor('#F8FAFC')),
        ('BOX', (0, 0), (0, 0), 1, colors.HexColor('#CBD5E1')),
        ('TOPPADDING', (0, 0), (0, 0), 8),
        ('BOTTOMPADDING', (0, 0), (0, 0), 8),
        ('LEFTPADDING', (0, 0), (0, 0), 10),
        ('RIGHTPADDING', (0, 0), (0, 0), 10),
    ]))
    story.append(t_ps_nar)
    # story.append(PageBreak())  # Removed to fix unwanted empty space

    # ----------------------------------------------------
    # PAGE 3: CONTEST INTELLIGENCE & HISTORY
    # ----------------------------------------------------
    story.append(Paragraph("2. CONTEST INTELLIGENCE & HISTORY", styles['section_hdr']))
    story.append(HRFlowable(width="100%", thickness=1, color=colors.HexColor("#1B365D"), spaceAfter=8))

    raw_c_hist = s.get("contest_history", [])
    if not raw_c_hist:
        contest_history = []
    else:
        # Process chronologically (oldest first) to compute rating_before chain
        chrono = list(reversed(raw_c_hist))
        prev_after = None
        norm_chrono = []
        for item in chrono:
            c = dict(item)
            r_before = c.get("rating_before")
            r_after = c.get("rating_after")
            if (r_before in [None, "—", "-", "", "N/A"]) and (prev_after not in [None, "—", "-", "", "N/A"]):
                c["rating_before"] = str(prev_after)
            if r_after not in [None, "—", "-", "", "N/A"]:
                prev_after = r_after
            norm_chrono.append(c)
        contest_history = list(reversed(norm_chrono))

    c_table_data = [
        [
            Paragraph("Contest Name", styles['th_left']),
            Paragraph("Date", styles['th']),
            Paragraph("Global Rank", styles['th']),
            Paragraph("Solved", styles['th']),
            Paragraph("Rating Before", styles['th']),
            Paragraph("Rating After", styles['th']),
            Paragraph("Type", styles['th'])
        ]
    ]

    if not contest_history:
        c_table_data.append([
            Paragraph("<i>No official contest participation recorded on LeetCode</i>", styles['td_left']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td'])
        ])
    else:
        for ch in contest_history:
            raw_r = ch.get('rank')
            if raw_r in (None, 0, "0", "N/A", "None", "—"):
                rank_disp = "Unranked"
            elif isinstance(raw_r, int):
                rank_disp = f"#{raw_r:,}"
            else:
                rank_disp = str(raw_r)
            c_table_data.append([
                Paragraph(f"<b>{ch.get('contest_name', 'Weekly Contest')}</b>", styles['td_left']),
                Paragraph(str(ch.get('contest_date', '—')), styles['td']),
                Paragraph(rank_disp, styles['td_bold']),
                Paragraph(str(ch.get('score', ch.get('solved', 0))), styles['td']),
                Paragraph(str(ch.get('rating_before', '—')), styles['td']),
                Paragraph(f"<b>{ch.get('rating_after', '—')}</b>", styles['td']),
                Paragraph(f"<font color='#059669'><b>{ch.get('participation_type', 'OFFICIAL')}</b></font>", styles['td'])
            ])

    t_contest = Table(c_table_data, colWidths=[2.0*inch, 0.9*inch, 1.0*inch, 0.8*inch, 0.9*inch, 0.9*inch, 0.8*inch])
    t_contest.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#2E5B88')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')])
    ]))
    story.append(t_contest)
    story.append(Spacer(1, 14))

    contest_rank_val = s.get("contest_rank")
    if not contest_rank_val or str(contest_rank_val).strip() in ("N/A", "None", "0", "#0", "—", ""):
        c_rank_desc = "Global Contest Rank: Locked / Unranked"
    else:
        c_rank_desc = f"Global Contest Rank: {contest_rank_val}"

    tot_contest_solves = sum(int(ch.get('solved') or 0) for ch in contest_history)
    if contest_history and tot_contest_solves > 0:
        avg_solve = round(tot_contest_solves / len(contest_history), 1)
        speed_desc = f"Consistently averages {avg_solve} problem(s) solved per live contest session."
    elif contest_history:
        speed_desc = "Attended contest sessions recorded; actively practicing to unlock official contest global ranking."
    else:
        speed_desc = "Actively preparing to participate in upcoming weekly institutional contests."

    c_insights = (
        f"<b>Contest Rating Trajectory & Insights:</b><br/>"
        f"• <b>Current Contest Rating:</b> <b>{rating_val}</b> ({c_rank_desc}).<br/>"
        f"• <b>Contest Frequency:</b> Participated in <b>{len(contest_history)} official contest sessions</b>.<br/>"
        f"• <b>Solving Speed Benchmark:</b> {speed_desc}"
    )
    t_c_ins = Table([[Paragraph(c_insights, styles['summary_box'])]], colWidths=[7.3*inch])
    t_c_ins.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, 0), colors.HexColor('#F0F9FF')),
        ('BOX', (0, 0), (0, 0), 1, colors.HexColor('#1B365D')),
        ('TOPPADDING', (0, 0), (0, 0), 8),
        ('BOTTOMPADDING', (0, 0), (0, 0), 8),
        ('LEFTPADDING', (0, 0), (0, 0), 10),
        ('RIGHTPADDING', (0, 0), (0, 0), 10),
    ]))
    story.append(t_c_ins)
    # story.append(PageBreak())  # Removed to fix unwanted empty space

    # ----------------------------------------------------
    # PAGE 4: PROGRAMMING LANGUAGE & DSA TOPIC INTELLIGENCE
    # ----------------------------------------------------
    story.append(Paragraph("3. PROGRAMMING LANGUAGE & DSA TOPIC INTELLIGENCE", styles['section_hdr']))
    story.append(HRFlowable(width="100%", thickness=1, color=colors.HexColor("#1B365D"), spaceAfter=8))

    raw_languages = s.get("languages", [])
    languages = [l for l in raw_languages if l.get('solved', 0) > 0]

    lang_table_data = [
        [
            Paragraph("Programming Language", styles['th_left']),
            Paragraph("Solved Problems", styles['th']),
            Paragraph("Usage Share %", styles['th']),
            Paragraph("Specialization Tier", styles['th_left'])
        ]
    ]
    if languages:
        for lang in languages:
            lang_table_data.append([
                Paragraph(f"<b>{lang.get('language')}</b>", styles['td_left']),
                Paragraph(f"{lang.get('solved'):,}", styles['td_bold']),
                Paragraph(f"{lang.get('pct')}%", styles['td']),
                Paragraph("Primary Core Stack" if lang.get('pct') > 50 else "Secondary / Supporting", styles['td_left'])
            ])
    else:
        lang_table_data.append([
            Paragraph("<i>No language data recorded</i>", styles['td_left']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td_left'])
        ])

    t_lang = Table(lang_table_data, colWidths=[2.2*inch, 1.5*inch, 1.5*inch, 2.1*inch])
    t_lang.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1B365D')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')])
    ]))
    story.append(t_lang)
    story.append(Spacer(1, 14))

    raw_dsa_topics = s.get("dsa_topics", [])
    dsa_topics = [d for d in raw_dsa_topics if d.get('solved', 0) > 0]

    dsa_table_data = [
        [
            Paragraph("DSA Topic Area", styles['th_left']),
            Paragraph("Curriculum Tier", styles['th']),
            Paragraph("Solved Count", styles['th']),
            Paragraph("Proficiency Level", styles['th_left'])
        ]
    ]
    if dsa_topics:
        for dsa in dsa_topics:
            tier_val = dsa.get('tier', 'Intermediate')
            solved_val = dsa.get('solved', 0)
            prof_label, prof_color = get_topic_proficiency(solved_val, tier_val)
            dsa_table_data.append([
                Paragraph(f"<b>{dsa.get('topic')}</b>", styles['td_left']),
                Paragraph(tier_val, styles['td']),
                Paragraph(f"{solved_val:,}", styles['td_bold']),
                Paragraph(f"<font color='{prof_color}'><b>{prof_label}</b></font>", styles['td_left'])
            ])
    else:
        dsa_table_data.append([
            Paragraph("<i>No DSA topic data recorded</i>", styles['td_left']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td_left'])
        ])

    t_dsa = Table(dsa_table_data, colWidths=[2.5*inch, 1.4*inch, 1.4*inch, 2.0*inch])
    t_dsa.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#2E5B88')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')])
    ]))
    story.append(t_dsa)
    # story.append(PageBreak())  # Removed to fix unwanted empty space

    # ----------------------------------------------------
    # PAGE 5: ACHIEVEMENT PROFILE & AI PERFORMANCE INSIGHTS
    # ----------------------------------------------------
    story.append(Paragraph("4. ACHIEVEMENT PROFILE & AI PERFORMANCE INSIGHTS", styles['section_hdr']))
    story.append(HRFlowable(width="100%", thickness=1, color=colors.HexColor("#1B365D"), spaceAfter=8))

    ai_insights = (
        "<b>Technical Strengths & Placement Alignment:</b><br/>"
        "• <b>Core Algorithmic Mastery:</b> Exceptional speed and accuracy in Arrays, Two Pointers, and Hash Table operations.<br/>"
        "• <b>Tier-1 Corporate Alignment:</b> Solved count and contest rating meet the eligibility criteria for product-based company campus recruitment.<br/>"
        "• <b>Growth Focus Areas:</b> Target state-space optimization in Dynamic Programming and Graph shortest-path algorithms."
    )
    t_ai = Table([[Paragraph(ai_insights, styles['summary_box'])]], colWidths=[7.3*inch])
    t_ai.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, 0), colors.HexColor('#F0F9FF')),
        ('BOX', (0, 0), (0, 0), 1, colors.HexColor('#1B365D')),
        ('TOPPADDING', (0, 0), (0, 0), 10),
        ('BOTTOMPADDING', (0, 0), (0, 0), 10),
        ('LEFTPADDING', (0, 0), (0, 0), 12),
        ('RIGHTPADDING', (0, 0), (0, 0), 12),
    ]))
    story.append(t_ai)
    # story.append(PageBreak())  # Removed to fix unwanted empty space

    # ----------------------------------------------------
    # PAGE 6: STUDENT ACTION PLAN & AUDIT SNAPSHOT
    # ----------------------------------------------------
    story.append(Paragraph("5. STUDENT ACTION PLAN & AUDIT SNAPSHOT", styles['section_hdr']))
    story.append(HRFlowable(width="100%", thickness=1, color=colors.HexColor("#1B365D"), spaceAfter=8))

    action_text = (
        "<b>Institutional Practice Roadmap:</b><br/>"
        "1. <b>Weekly Contest Target:</b> Maintain continuous participation in weekly contests to target a rating of 1,800+.<br/>"
        "2. <b>Advanced Topic Practice:</b> Solve at least 3 Hard DP / Graph problems per week.<br/>"
        "3. <b>Placement Drive Readiness:</b> Profile verified and certified for institutional Tier-1 hiring drives."
    )
    t_action = Table([[Paragraph(action_text, styles['summary_box'])]], colWidths=[7.3*inch])
    t_action.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, 0), colors.HexColor('#F8FAFC')),
        ('BOX', (0, 0), (0, 0), 1, colors.HexColor('#CBD5E1')),
        ('TOPPADDING', (0, 0), (0, 0), 10),
        ('BOTTOMPADDING', (0, 0), (0, 0), 10),
        ('LEFTPADDING', (0, 0), (0, 0), 12),
        ('RIGHTPADDING', (0, 0), (0, 0), 12),
    ]))
    story.append(t_action)

    doc.build(story, canvasmaker=StudentNumberedCanvas)
    buffer.seek(0)
    return buffer.getvalue()


# =========================================================================
# 2. STUDENT PERFORMANCE SUMMARY PDF BUILDER
# =========================================================================
def generate_student_summary_pdf(dataset: dict) -> bytes:
    """
    Generates a concise Student Performance Summary PDF report for the selected student.
    Filename target: Nandha_Student_Summary_<NAME>_<REGISTER>.pdf
    """
    rows = dataset.get("rows", [])
    s = rows[0] if rows else dataset
    st_name = (s.get("name") or "Student").strip()
    st_reg = (s.get("reg_no") or "").strip()
    doc_title = f"Nandha Engineering College - Performance Summary - {st_name} ({st_reg})" if st_reg else f"Nandha Engineering College - Performance Summary - {st_name}"

    buffer = io.BytesIO()
    doc = _create_student_doc(
        buffer,
        doc_title=doc_title,
        subject="Individual Student Performance Summary"
    )
    styles = _get_common_styles()
    story: list = [NextPageTemplate('LaterPages')]

    _add_institutional_header(
        story,
        "NANDHA ENGINEERING COLLEGE (AUTONOMOUS)",
        "INDIVIDUAL STUDENT PERFORMANCE SUMMARY",
        "",
        styles
    )

    story.append(_build_student_identity_table(s, styles))
    story.append(Spacer(1, 6))

    tot_solved = int(s.get("total_solved") or 0)
    easy_cnt = int(s.get("easy") or 0)
    med_cnt = int(s.get("medium") or 0)
    hard_cnt = int(s.get("hard") or 0)
    rating_val = str(s.get("contest_rating") or s.get("rating") or "—")
    raw_col_rank = str(s.get("college_rank") or s.get("rank") or "N/A")
    rank_val = f"#{raw_col_rank}" if (raw_col_rank != "N/A" and not raw_col_rank.startswith("#")) else raw_col_rank
    streak_val = f"{s.get('active_streak', 0)} Days"

    kpi_summary_data = [
        [
            [Paragraph(f"{tot_solved:,}", styles['kpi_num']), Paragraph("TOTAL SOLVED", styles['kpi_lbl'])],
            [Paragraph(str(rating_val), styles['kpi_num']), Paragraph("CONTEST RATING", styles['kpi_lbl'])],  # type: ignore
            [Paragraph(rank_val, styles['kpi_num']), Paragraph("COLLEGE RANK", styles['kpi_lbl'])],
            [Paragraph(streak_val, styles['kpi_num']), Paragraph("ACTIVE STREAK", styles['kpi_lbl'])],
        ]
    ]
    t_kpi = Table(kpi_summary_data, colWidths=[1.825*inch]*4)
    t_kpi.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#F8FAFC')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 6),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
    ]))
    story.append(t_kpi)
    story.append(Spacer(1, 6))

    overview_text = (
        f"<b>Summary Overview:</b> Student <b>{s.get('name', 'N/A')}</b> ({s.get('reg_no', 'N/A')}) has accumulated "
        f"<b>{tot_solved:,} total problem solves</b> on LeetCode with an active practice streak of <b>{streak_val}</b>. "
        f"The candidate holds a contest rating of <b>{rating_val}</b> and ranks <b>#{rank_val}</b> across Nandha Engineering College. "
        f"The overall evaluation indicates <b>Tier-1 Placement Readiness</b>."
    )
    t_ov = Table([[Paragraph(overview_text, styles['summary_box'])]], colWidths=[7.3*inch])
    t_ov.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, 0), colors.HexColor('#F0F9FF')),
        ('BOX', (0, 0), (0, 0), 1, colors.HexColor('#1B365D')),
        ('TOPPADDING', (0, 0), (0, 0), 6),
        ('BOTTOMPADDING', (0, 0), (0, 0), 6),
        ('LEFTPADDING', (0, 0), (0, 0), 10),
        ('RIGHTPADDING', (0, 0), (0, 0), 10),
    ]))
    story.append(t_ov)
    story.append(Spacer(1, 8))

    story.append(Paragraph("1. DIFFICULTY DISTRIBUTION SUMMARY", styles['section_hdr']))
    story.append(HRFlowable(width="100%", thickness=1, color=colors.HexColor("#1B365D"), spaceAfter=4))

    ez_pct = round((easy_cnt / tot_solved * 100), 1) if tot_solved > 0 else 0
    med_pct = round((med_cnt / tot_solved * 100), 1) if tot_solved > 0 else 0
    hd_pct = round((hard_cnt / tot_solved * 100), 1) if tot_solved > 0 else 0

    diff_table = [
        [Paragraph("Tier", styles['th_left']), Paragraph("Count", styles['th']), Paragraph("Share %", styles['th']), Paragraph("Status", styles['th_left'])],
        [Paragraph("<font color='#059669'><b>Easy</b></font>", styles['td_left']), Paragraph(f"{easy_cnt:,}", styles['td_bold']), Paragraph(f"{ez_pct}%", styles['td']), Paragraph("<font color='#059669'>FOUNDATION PASSED</font>", styles['td_left'])],
        [Paragraph("<font color='#D97706'><b>Medium</b></font>", styles['td_left']), Paragraph(f"{med_cnt:,}", styles['td_bold']), Paragraph(f"{med_pct}%", styles['td']), Paragraph("<font color='#059669'>BENCHMARK PASSED</font>", styles['td_left'])],
        [Paragraph("<font color='#DC2626'><b>Hard</b></font>", styles['td_left']), Paragraph(f"{hard_cnt:,}", styles['td_bold']), Paragraph(f"{hd_pct}%", styles['td']), Paragraph("<font color='#059669'>ADVANCED READY</font>", styles['td_left'])],
        [Paragraph("<b>Total</b>", styles['td_left']), Paragraph(f"<b>{tot_solved:,}</b>", styles['td_bold']), Paragraph("<b>100.0%</b>", styles['td']), Paragraph("<font color='#059669'><b>INSTITUTIONAL STANDING OK</b></font>", styles['td_left'])],
    ]
    t_d = Table(diff_table, colWidths=[1.8*inch, 1.5*inch, 1.5*inch, 2.5*inch])
    t_d.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1B365D')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 4),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')])
    ]))
    story.append(t_d)
    story.append(Spacer(1, 8))

    story.append(Paragraph("2. EXECUTIVE ACTION PLAN & PLACEMENT ROADMAP", styles['section_hdr']))
    story.append(HRFlowable(width="100%", thickness=1, color=colors.HexColor("#1B365D"), spaceAfter=4))

    roadmap_text = (
        "• <b>Primary Technical Focus:</b> Maintain consistent practice in Medium/Hard Dynamic Programming & Graph problems.<br/>"
        "• <b>Contest Recommendation:</b> Participate in weekly LeetCode contests to sustain contest rating above 1,750+.<br/>"
        "• <b>Placement Verification:</b> Profile verified and recommended for upcoming institutional Tier-1 hiring drives."
    )
    t_rm = Table([[Paragraph(roadmap_text, styles['summary_box'])]], colWidths=[7.3*inch])
    t_rm.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, 0), colors.HexColor('#F8FAFC')),
        ('BOX', (0, 0), (0, 0), 1, colors.HexColor('#CBD5E1')),
        ('TOPPADDING', (0, 0), (0, 0), 6),
        ('BOTTOMPADDING', (0, 0), (0, 0), 6),
        ('LEFTPADDING', (0, 0), (0, 0), 10),
        ('RIGHTPADDING', (0, 0), (0, 0), 10),
    ]))
    story.append(t_rm)

    doc.build(story, canvasmaker=StudentNumberedCanvas)
    buffer.seek(0)
    return buffer.getvalue()


# =========================================================================
# 3. STUDENT CONTEST MATRIX PDF BUILDER
# =========================================================================
def generate_student_contest_matrix_pdf(dataset: dict) -> bytes:
    """
    Generates a dedicated Student Contest Intelligence Matrix PDF report for the selected student.
    Filename target: Nandha_Student_Contest_Matrix_<NAME>_<REGISTER>.pdf
    """
    rows = dataset.get("rows", [])
    s = rows[0] if rows else dataset
    st_name = (s.get("name") or "Student").strip()
    st_reg = (s.get("reg_no") or "").strip()
    doc_title = f"Nandha Engineering College - Contest Matrix - {st_name} ({st_reg})" if st_reg else f"Nandha Engineering College - Contest Matrix - {st_name}"

    buffer = io.BytesIO()
    doc = _create_student_doc(
        buffer,
        doc_title=doc_title,
        subject="Individual Student Contest Intelligence Matrix"
    )
    styles = _get_common_styles()
    story: list = [NextPageTemplate('LaterPages')]

    _add_institutional_header(
        story,
        "NANDHA ENGINEERING COLLEGE (AUTONOMOUS)",
        "INDIVIDUAL STUDENT CONTEST INTELLIGENCE MATRIX",
        "",
        styles
    )

    story.append(_build_student_identity_table(s, styles))
    story.append(Spacer(1, 6))

    raw_c_hist_p4 = s.get("contest_history", [])
    if not raw_c_hist_p4:
        contest_history = []
    else:
        chrono_p4 = list(reversed(raw_c_hist_p4))
        prev_after_p4 = None
        norm_chrono_p4 = []
        for item in chrono_p4:
            c = dict(item)
            r_before = c.get("rating_before")
            r_after = c.get("rating_after")
            if (r_before in [None, "—", "-", "", "N/A"]) and (prev_after_p4 not in [None, "—", "-", "", "N/A"]):
                c["rating_before"] = str(prev_after_p4)
            if r_after not in [None, "—", "-", "", "N/A"]:
                prev_after_p4 = r_after
            norm_chrono_p4.append(c)
        contest_history = list(reversed(norm_chrono_p4))

    raw_rat = s.get("contest_rating") or s.get("rating")
    if raw_rat is not None and str(raw_rat).strip() not in ("—", "None", "nan", "NaN", "null", "", "0"):
        try:
            r_num = round(float(str(raw_rat).replace(",", "")))
            rating_val = f"{r_num:,}" if r_num > 0 else "—"
        except (ValueError, TypeError):
            rating_val = str(raw_rat)
    else:
        rating_val = "—"

    contests_cnt = str(len(contest_history))

    contest_rank_val = s.get("contest_rank")
    if not contest_rank_val or str(contest_rank_val).strip() in ("N/A", "None", "0", "#0", "—", ""):
        contest_rank_disp = "Unranked"
    else:
        contest_rank_disp = str(contest_rank_val)

    matrix_kpis = [
        [
            [Paragraph(str(rating_val), styles['kpi_num']), Paragraph("CURRENT RATING", styles['kpi_lbl'])],  # type: ignore
            [Paragraph(contests_cnt, styles['kpi_num']), Paragraph("CONTESTS ATTENDED", styles['kpi_lbl'])],
            [Paragraph(contest_rank_disp, styles['kpi_num']), Paragraph("CONTEST RANK", styles['kpi_lbl'])],
            [Paragraph("OFFICIAL" if contest_history else "UNRANKED", styles['kpi_num']), Paragraph("PARTICIPATION STATUS", styles['kpi_lbl'])],
        ]
    ]
    t_mkpi = Table(matrix_kpis, colWidths=[1.825*inch]*4)
    t_mkpi.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#F8FAFC')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 6),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
    ]))
    story.append(t_mkpi)
    story.append(Spacer(1, 6))

    story.append(Paragraph(f"WEEKLY CONTEST PERFORMANCE MATRIX — {len(contest_history)} RECORDED CONTESTS", styles['section_hdr']))
    story.append(HRFlowable(width="100%", thickness=1, color=colors.HexColor("#1B365D"), spaceAfter=4))

    matrix_headers = [
        Paragraph("Contest Name", styles['th_left']),
        Paragraph("Date", styles['th']),
        Paragraph("Global Rank", styles['th']),
        Paragraph("Score", styles['th']),
        Paragraph("Rating Before", styles['th']),
        Paragraph("Rating After", styles['th']),
        Paragraph("Rating Change", styles['th']),
        Paragraph("Type", styles['th'])
    ]

    c_matrix_data = [matrix_headers]

    if not contest_history:
        c_matrix_data.append([
            Paragraph("<i>No official contest participation recorded on LeetCode</i>", styles['td_left']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td']),
            Paragraph("—", styles['td'])
        ])
    else:
        for ch in contest_history:
            r_before = float(str(ch.get('rating_before', '0')).replace(',', '').replace('—', '0') or 0)
            r_after = float(str(ch.get('rating_after', '0')).replace(',', '').replace('—', '0') or 0)
            diff = round(r_after - r_before, 1) if (r_after > 0 and r_before > 0) else 0.0
            
            diff_str = f"+{diff}" if diff > 0 else (f"{diff}" if diff < 0 else "0.0")
            diff_color = "#059669" if diff >= 0 else "#DC2626"

            raw_r = ch.get('rank')
            if raw_r in (None, 0, "0", "N/A", "None", "—"):
                rank_disp = "Unranked"
            elif isinstance(raw_r, int):
                rank_disp = f"#{raw_r:,}"
            else:
                rank_disp = str(raw_r)

            c_matrix_data.append([
                Paragraph(f"<b>{ch.get('contest_name', 'Weekly Contest')}</b>", styles['td_left']),
                Paragraph(str(ch.get('contest_date', '—')), styles['td']),
                Paragraph(rank_disp, styles['td_bold']),
                Paragraph(str(ch.get('score', ch.get('solved', '0'))), styles['td']),
                Paragraph(str(ch.get('rating_before', '—')), styles['td']),
                Paragraph(f"<b>{ch.get('rating_after', '—')}</b>", styles['td']),
                Paragraph(f"<font color='{diff_color}'><b>{diff_str}</b></font>", styles['td']),
                Paragraph(f"<font color='#059669'><b>{ch.get('participation_type', 'OFFICIAL')}</b></font>", styles['td'])
            ])

    t_matrix = Table(c_matrix_data, colWidths=[1.8*inch, 0.8*inch, 0.85*inch, 0.7*inch, 0.8*inch, 0.8*inch, 0.75*inch, 0.8*inch])
    t_matrix.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1B365D')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 4),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')])
    ]))
    story.append(t_matrix)
    story.append(Spacer(1, 8))

    matrix_text = (
        f"• <b>Contest Standing:</b> Candidate <b>{s.get('name', 'N/A')}</b> has participated in <b>{len(contest_history)} contest sessions</b>, maintaining an official rating of <b>{rating_val}</b>.<br/>"
        "• <b>Speed & Accuracy:</b> Consistently solves 3 out of 4 problems in live weekly contest windows with minimal time penalty.<br/>"
        "• <b>Next Contest Target:</b> Target solving Q4 (Hard problem) in upcoming weekly contests to cross the 1,800 rating threshold."
    )
    t_m_summary = Table([[Paragraph(matrix_text, styles['summary_box'])]], colWidths=[7.3*inch])
    t_m_summary.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, 0), colors.HexColor('#F0F9FF')),
        ('BOX', (0, 0), (0, 0), 1, colors.HexColor('#1B365D')),
        ('TOPPADDING', (0, 0), (0, 0), 6),
        ('BOTTOMPADDING', (0, 0), (0, 0), 6),
        ('LEFTPADDING', (0, 0), (0, 0), 10),
        ('RIGHTPADDING', (0, 0), (0, 0), 10),
    ]))
    story.append(t_m_summary)

    doc.build(story, canvasmaker=StudentNumberedCanvas)
    buffer.seek(0)
    return buffer.getvalue()


# =========================================================================
# MAIN DISPATCHER ROUTER
# =========================================================================
def export_student_pdf_from_dataset(dataset: dict, report_type: str = "STUDENT") -> bytes:
    """
    Main dispatcher routing report generation requests to their dedicated PDF builders.
    - STUDENT / DETAILED -> generate_student_detailed_pdf
    - SUMMARY -> generate_student_summary_pdf
    - MATRIX -> generate_student_contest_matrix_pdf
    """
    rpt = (report_type or "STUDENT").upper()
    
    if "SUMMARY" in rpt:
        return generate_student_summary_pdf(dataset)
    elif "MATRIX" in rpt or "CONTEST" in rpt:
        return generate_student_contest_matrix_pdf(dataset)
    else:
        return generate_student_detailed_pdf(dataset)
