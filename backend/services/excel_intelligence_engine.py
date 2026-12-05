import re
import datetime
from typing import Dict, Any, List, Optional, Tuple
import pandas as pd  # type: ignore

# Canonical student import schema fields
CANONICAL_FIELDS = {
    "reg_no": {
        "label": "REG NO / ROLL NO",
        "required": True,
        "synonyms": ["reg_no", "regno", "reg_number", "register_no", "register_number", "registration_no", "roll_no", "rollno", "roll_number"]
    },
    "name": {
        "label": "NAME",
        "required": True,
        "synonyms": ["name", "student_name", "full_name", "candidate_name", "name_of_the_student", "student"]
    },
    "department": {
        "label": "DEPARTMENT",
        "required": True,
        "synonyms": ["dept", "department", "branch", "stream", "dept_name", "department_name", "branch_name"]
    },
    "year_level": {
        "label": "YEAR LEVEL",
        "required": True,
        "synonyms": ["year", "year_level", "academic_year", "student_year", "class", "yr"]
    },
    "email": {
        "label": "EMAIL",
        "required": True,
        "synonyms": ["email", "mail_id", "email_id", "email_address", "institutional_email", "college_email", "mail"]
    },
    "phone_number": {
        "label": "MOBILE / WHATSAPP NUMBER",
        "required": False,
        "synonyms": [
            "phone_number", "phone", "phone_no", "phone_num", "ph", "ph_no", "phno",
            "mobile", "mobile_number", "mobile_no", "mobile_num", "mob", "mob_no", "mob_number",
            "whatsapp", "whatsapp_number", "whatsapp_no", "whatsapp_num",
            "contact", "contact_number", "contact_no", "cell", "cell_no", "telephone", "tel",
            "student_mobile", "student_mobile_no", "student_phone", "student_phone_no"
        ]
    },
    "leetcode_url": {
        "label": "PRIMARY LEETCODE LINK",
        "required": True,
        "synonyms": ["primary_leetcode_link", "leetcode_profile_link", "leetcode_url", "leetcode", "profile_link", "leetcode_link", "primary_leetcode", "leetcode_handle", "primary_account"]
    },
    "sec_leetcode_url": {
        "label": "SECONDARY LEETCODE LINK",
        "required": False,
        "synonyms": ["secondary_leetcode_link", "secondary_leetcode_profile_link", "secondary_leetcode", "secondary_account", "secondary_link", "secondary_leetcode_handle", "alternate_leetcode"]
    },
    "section": {
        "label": "SECTION",
        "required": False,
        "synonyms": ["section", "sec", "class_section", "sec_name"]
    },
    "batch": {
        "label": "ACADEMIC BATCH",
        "required": False,
        "synonyms": ["batch", "academic_batch", "passing_batch", "batch_year", "grad_year", "graduation_year"]
    },
    "twelfth_cutoff": {
        "label": "12TH CUT-OFF",
        "required": False,
        "synonyms": ["cut_off", "cutoff", "twelfth_cutoff", "cut_off_marks", "cutoff_marks", "cutoff_mark", "12th_cutoff", "12th_cut_off", "cut_off_score", "12th_cutoff_mark", "12th_mark", "hsc_cutoff", "tnea_cutoff"]
    },
    "college": {
        "label": "COLLEGE",
        "required": False,
        "synonyms": ["college", "college_name", "institution", "institution_name", "campus", "inst", "colg"]
    }
}

# --- Institutional Register Number Decoder ---

def normalize_reg_no(reg_no_val: Any) -> str:
    """
    Normalizes and cleans institutional register numbers.
    Auto-corrects common typos like '73225...' where the '2' in admission year '25' was accidentally omitted.
    e.g. '73225CCL02' -> '732225CCL02'
    """
    if reg_no_val is None or pd.isna(reg_no_val):
        return ""
    reg = str(reg_no_val).strip().upper()
    if not reg:
        return ""
    
    # Auto-correct missing '2' in 7322[3-6] (e.g. 73225CCL02 -> 732225CCL02)
    if re.match(r'^7322[3-6][A-Z]', reg):
        reg = reg[:4] + '2' + reg[4:]
    return reg

def decode_reg_no_attributes(reg_no_val: Any) -> Dict[str, Optional[str]]:
    """
    Intelligently decodes Year, Batch, and Department from institutional Register Number.
    Handles college pattern rules:
      23... / 732223... -> IV Year (2023-2027)
      24... / 732224... -> III Year (2024-2028)
      25... / 732225... -> II Year (2025-2029)
      26... / 732226... -> I Year (2026-2030)
      CS/CC -> CSE(CS), CI/IOT -> CSE(IOT), IT -> IT, AI/AD/AIDS -> AIDS, EC/ECE -> ECE
    """
    reg = normalize_reg_no(reg_no_val)
    result: Dict[str, Optional[str]] = {"year": None, "batch": None, "department": None}
    if not reg:
        return result

    # 1. Decode Year and Batch from 7322YY pattern or starting batch digits 22/23/24/25/26/27 (e.g. 23CC001)
    year_match = re.search(r'7322(\d{2})', reg)
    if not year_match:
        year_match = re.search(r'^(?:7322)?(22|23|24|25|26|27)', reg)
    if not year_match:
        year_match = re.search(r'\b(22|23|24|25|26|27)[A-Z0-9]', reg)

    if year_match:
        yr_code = year_match.group(1)
        if yr_code == "22":
            result["year"] = "IV Year"
            result["batch"] = "2022-2026"
        elif yr_code == "23":
            result["year"] = "IV Year"
            result["batch"] = "2023-2027"
        elif yr_code == "24":
            result["year"] = "III Year"
            result["batch"] = "2024-2028"
        elif yr_code == "25":
            result["year"] = "II Year"
            result["batch"] = "2025-2029"
        elif yr_code == "26":
            result["year"] = "I Year"
            result["batch"] = "2026-2030"
        elif yr_code == "27":
            result["year"] = "I Year"
            result["batch"] = "2027-2031"

    # 2. Decode Department branch from reg_no sub-string
    if any(b in reg for b in ["CC", "CYBER"]):
        result["department"] = "CSE(CS)"
    elif any(b in reg for b in ["CI", "IOT"]):
        result["department"] = "CSE(IOT)"
    elif "IT" in reg:
        result["department"] = "IT"
    elif any(b in reg for b in ["AIDS", "AI", "AD"]):
        result["department"] = "AIDS"
    elif any(b in reg for b in ["ECE", "EC"]):
        result["department"] = "ECE"
    elif any(b in reg for b in ["EEE", "EE"]):
        result["department"] = "EEE"
    elif any(b in reg for b in ["AGRI", "AG"]):
        result["department"] = "AGRI"
    elif any(b in reg for b in ["MECH", "ME"]):
        result["department"] = "MECH"
    elif any(b in reg for b in ["CIVIL", "CE"]):
        result["department"] = "CIVIL"
    elif any(b in reg for b in ["CSE", "CS"]):
        result["department"] = "CSE"

    return result

# --- Value Normalizers ---

def normalize_year_value(val: Any) -> Tuple[str, str]:
    """
    Normalizes year input to canonical 'I Year', 'II Year', 'III Year', 'IV Year' or 'I', 'II', 'III', 'IV'.
    Returns (canonical_year_str, confidence_level)
    """
    if val is None or pd.isna(val):
        return ("", "NONE")
    
    s = str(val).strip().upper()
    if not s:
        return ("", "NONE")
    
    # Strip common suffixes
    s_clean = re.sub(r'[\s_\-\.\,]+', ' ', s).strip()

    if s_clean in ["1", "I", "FIRST", "FIRST YEAR", "1ST", "1ST YEAR", "I YEAR", "YEAR 1", "YR 1", "YR I"]:
        return ("I Year", "HIGH")
    elif s_clean in ["2", "II", "SECOND", "SECOND YEAR", "2ND", "2ND YEAR", "II YEAR", "YEAR 2", "YR 2", "YR II"]:
        return ("II Year", "HIGH")
    elif s_clean in ["3", "III", "THIRD", "THIRD YEAR", "3RD", "3RD YEAR", "III YEAR", "YEAR 3", "YR 3", "YR III"]:
        return ("III Year", "HIGH")
    elif s_clean in ["4", "IV", "FOURTH", "FOURTH YEAR", "4TH", "4TH YEAR", "IV YEAR", "YEAR 4", "YR 4", "YR IV"]:
        return ("IV Year", "HIGH")

    # Partial digit check
    if "4" in s_clean or "IV" in s_clean: return ("IV Year", "MEDIUM")
    if "3" in s_clean or "III" in s_clean: return ("III Year", "MEDIUM")
    if "2" in s_clean or "II" in s_clean: return ("II Year", "MEDIUM")
    if "1" in s_clean or "I" in s_clean: return ("I Year", "MEDIUM")

    return (s, "LOW")

def normalize_batch_value(val: Any) -> Tuple[Optional[str], str]:
    """
    Normalizes academic batch to canonical 'YYYY-YYYY' (e.g. 2023-2027).
    Returns (canonical_batch_str, confidence_level)
    """
    if val is None or pd.isna(val):
        return (None, "HIGH")

    s = str(val).strip()
    if not s:
        return (None, "HIGH")

    # Regex for 4-digit years
    match = re.search(r'(\d{4})[\s\-\–\/to]+(\d{4})', s, re.IGNORECASE)
    if match:
        y1, y2 = match.group(1), match.group(2)
        return (f"{y1}-{y2}", "HIGH")

    # Short format like 23-27
    short_match = re.search(r'(\d{2})[\s\-\–\/to]+(\d{2})', s, re.IGNORECASE)
    if short_match:
        y1, y2 = "20" + short_match.group(1), "20" + short_match.group(2)
        return (f"{y1}-{y2}", "MEDIUM")

    return (s, "LOW")

def normalize_department_value(val: Any, existing_depts: Dict[str, Any]) -> Tuple[str, Optional[int], str, bool]:
    """
    Resolves department string against database Department master.
    Returns (dept_code, dept_id, confidence, is_new_dept)
    """
    if val is None or pd.isna(val):
        return ("CSE", None, "LOW", False)

    raw_dept = str(val).strip()
    if not raw_dept:
        return ("CSE", None, "LOW", False)

    dept_upper = raw_dept.upper().replace(".", "").replace(" ", "").replace("&", "")
    
    # Check exact code or name in existing departments
    for key, dept_obj in existing_depts.items():
        k_clean = str(key).upper().replace(".", "").replace(" ", "").replace("&", "")  # type: ignore
        if dept_upper == k_clean or (len(dept_upper) >= 4 and dept_upper in k_clean):
            code = (getattr(dept_obj, 'code', None) or str(key))  # type: ignore
            d_id = getattr(dept_obj, 'id', None)
            return (code, d_id, "HIGH", False)

    # Common synonym aliases
    if any(k in dept_upper for k in ["CYBER", "CSECS", "CS"]):
        for key, dept_obj in existing_depts.items():
            if "CS" in str(key).upper():  # type: ignore
                return (getattr(dept_obj, 'code', None) or key, getattr(dept_obj, 'id', None), "HIGH", False)
    elif any(k in dept_upper for k in ["IOT", "CSEIOT", "CI"]):
        for key, dept_obj in existing_depts.items():
            if "IOT" in str(key).upper() or "CI" in str(key).upper():  # type: ignore
                return (getattr(dept_obj, 'code', None) or key, getattr(dept_obj, 'id', None), "HIGH", False)
    elif any(k in dept_upper for k in ["IT", "INFORMATION"]):
        for key, dept_obj in existing_depts.items():
            if "IT" in str(key).upper():  # type: ignore
                return (getattr(dept_obj, 'code', None) or key, getattr(dept_obj, 'id', None), "HIGH", False)
    elif any(k in dept_upper for k in ["AIDS", "ARTIFICIAL"]):
        for key, dept_obj in existing_depts.items():
            if "AIDS" in str(key).upper():  # type: ignore
                return (getattr(dept_obj, 'code', None) or key, getattr(dept_obj, 'id', None), "HIGH", False)

    # Guard against student names accidentally passed as department
    # Student names typically have spaces, initials like ' T', ' P', or 'S.' and len >= 4
    if len(raw_dept.split()) >= 2 or re.search(r'[\s\.]+[A-Z]$', dept_upper) or re.search(r'^[A-Z]\.[\sA-Z]+$', dept_upper):
        if not any(k in dept_upper for k in ["ENGINEERING", "TECHNOLOGY", "SCIENCE", "DEPARTMENT", "CSE", "ECE", "EEE", "MECH", "CIVIL", "IT", "AIDS", "CS"]):
            # This is a student name, NOT a department! Fallback safely to CSE without polluting department master
            return ("CSE", None, "LOW", False)

    # Flag as newly discovered department
    return (raw_dept.upper(), None, "HIGH", True)

def normalize_leetcode_url(val: Any) -> Tuple[Optional[str], Optional[str]]:
    """
    Extracts LeetCode username handle and returns (canonical_url, username)
    """
    if val is None or pd.isna(val):
        return (None, None)

    s = str(val).strip()
    if not s:
        return (None, None)

    from backend.leetcode_client import extract_leetcode_username
    username, std_url, status = extract_leetcode_username(s)
    if username:
        return (f"https://leetcode.com/u/{username.lower()}/", username.lower())
    return (s, None)

SERIAL_NO_PATTERNS = {
    "s_no", "sno", "sl_no", "slno", "sr_no", "srno", "serial_no", 
    "serial_number", "no", "no_", "order", "index", "s_num", "snum", "sl"
}

def detect_column_headers(raw_headers: List[str], df: Optional[pd.DataFrame] = None) -> Tuple[Dict[str, str], Dict[str, str], List[str]]:
    """
    Analyzes raw Excel sheet headers and column data to map them to internal canonical fields.
    Intelligently handles Serial Numbers (S.No), Roll Numbers, Names, LeetCode links, and Departments.
    Returns: (mapped_columns, confidence_map, unmapped_headers)
    """
    mapped_columns: Dict[str, str] = {}
    confidence_map: Dict[str, str] = {}
    unmapped_headers: List[str] = []

    used_canonicals = set()

    for h in raw_headers:
        clean_h = str(h).strip().lower().replace(" ", "_").replace(".", "").replace("-", "_")  # type: ignore

        # 0. Serial number check (S.No / Sl.No / No should NEVER map to reg_no or name)
        if clean_h in SERIAL_NO_PATTERNS:
            mapped_columns[h] = "exclude"
            confidence_map[h] = "HIGH"
            continue

        # 1. Content-based deep inspection if dataframe is available
        if df is not None and h in df.columns:
            sample_vals = [str(x).strip() for x in df[h].dropna().head(25).tolist() if str(x).strip() and str(x).strip().lower() != "nan"]
            if sample_vals:
                # Pure sequential integers: 1, 2, 3, 4, 5... (Serial Number)
                if all(v.isdigit() and int(v) < 1000 for v in sample_vals):
                    mapped_columns[h] = "exclude"
                    confidence_map[h] = "HIGH"
                    continue

                # Mobile / WhatsApp Phone Numbers (10-digit Indian mobiles, 0-prefixed, or +91/91-prefixed)
                if "phone_number" not in used_canonicals and clean_h not in CANONICAL_FIELDS["reg_no"]["synonyms"]:
                    def _is_phone_sample(val: str) -> bool:
                        s_val = re.sub(r'\.0+$', '', val.strip())
                        if s_val.lower().startswith("whatsapp:"):
                            s_val = s_val[9:].strip()
                        digits_only = re.sub(r'\D', '', s_val)
                        return bool(re.match(r'^(?:91|0)?[6-9]\d{9}$', digits_only))

                    phone_matches = sum(1 for v in sample_vals if _is_phone_sample(v))
                    if phone_matches / len(sample_vals) >= 0.5:
                        mapped_columns[h] = "phone_number"
                        confidence_map[h] = "HIGH"
                        used_canonicals.add("phone_number")
                        continue

                # Roll / Register numbers (e.g. 23CC001, 732223CS001, 24IT021)
                reg_matches = sum(
                    1 for v in sample_vals
                    if re.match(r'^(?:7322)?\d{2}[A-Z0-9]{3,8}$', v.upper())
                    and not re.match(r'^[6-9]\d{9}$', v)
                )
                if reg_matches / len(sample_vals) >= 0.5 and "reg_no" not in used_canonicals:
                    mapped_columns[h] = "reg_no"
                    confidence_map[h] = "HIGH"
                    used_canonicals.add("reg_no")
                    continue

                # LeetCode profile links
                lc_matches = sum(1 for v in sample_vals if "leetcode.com" in v.lower())
                if lc_matches / len(sample_vals) >= 0.4 and "leetcode_url" not in used_canonicals:
                    mapped_columns[h] = "leetcode_url"
                    confidence_map[h] = "HIGH"
                    used_canonicals.add("leetcode_url")
                    continue

                # Email addresses
                email_matches = sum(1 for v in sample_vals if "@" in v and "." in v)
                if email_matches / len(sample_vals) >= 0.5 and "email" not in used_canonicals:
                    mapped_columns[h] = "email"
                    confidence_map[h] = "HIGH"
                    used_canonicals.add("email")
                    continue

                # Student Names (Alphabetic with spaces / initials, no numbers)
                name_matches = sum(1 for v in sample_vals if re.match(r'^[A-Za-z\s\.\,\']+$', v) and len(v) >= 3 and v.upper() not in ["CSE", "ECE", "EEE", "IT", "MECH", "CIVIL", "AIDS"])
                if name_matches / len(sample_vals) >= 0.6 and "name" not in used_canonicals:
                    mapped_columns[h] = "name"
                    confidence_map[h] = "HIGH"
                    used_canonicals.add("name")
                    continue

        matched_field = None
        confidence = "LOW"

        # 2. Exact or Synonym match
        for field_key, meta in CANONICAL_FIELDS.items():
            if field_key in used_canonicals:
                continue
            for syn in meta["synonyms"]:
                if clean_h == syn:
                    matched_field = field_key
                    confidence = "HIGH"
                    break
            if matched_field:
                break

        # 3. Substring match fallback (guarded against short serial tokens)
        if not matched_field and len(clean_h) >= 4 and clean_h not in SERIAL_NO_PATTERNS:
            for field_key, meta in CANONICAL_FIELDS.items():
                if field_key in used_canonicals:
                    continue
                for syn in meta["synonyms"]:
                    if len(syn) >= 4 and (syn in clean_h or clean_h in syn):
                        matched_field = field_key
                        confidence = "MEDIUM"
                        break
                if matched_field:
                    break

        if matched_field:
            mapped_columns[h] = matched_field
            confidence_map[h] = confidence
            used_canonicals.add(matched_field)
        else:
            unmapped_headers.append(h)
            confidence_map[h] = "LOW"

    return (mapped_columns, confidence_map, unmapped_headers)


def find_best_header_row_and_dataframe(file_bytes: bytes) -> Tuple[pd.DataFrame, List[str]]:
    """
    Intelligently inspects uploaded Excel/CSV file bytes to locate the actual header row.
    Skips institutional title banners, dates, empty header lines, or metadata rows.
    Returns (cleaned_dataframe, raw_headers_list).
    """
    import io

    def _safe_read_df(header_arg=None):
        try:
            return pd.read_excel(io.BytesIO(file_bytes), header=header_arg)
        except Exception:
            pass
        try:
            return pd.read_excel(io.BytesIO(file_bytes), header=header_arg, engine='openpyxl')
        except Exception:
            pass
        try:
            return pd.read_excel(io.BytesIO(file_bytes), header=header_arg, engine='xlrd')
        except Exception:
            pass
        for enc in ['utf-8', 'utf-8-sig', 'latin1', 'cp1252', 'iso-8859-1']:
            for sep in [',', '\t', ';']:
                try:
                    df = pd.read_csv(io.BytesIO(file_bytes), header=header_arg, encoding=enc, sep=sep)
                    if not df.empty and len(df.columns) > 1:
                        return df
                except Exception:
                    continue
        return None

    df_raw = _safe_read_df(header_arg=None)

    if df_raw is None or df_raw.empty:
        df_std = _safe_read_df(header_arg=0)
        if df_std is not None and not df_std.empty:
            return df_std, [str(c).strip() for c in df_std.columns]  # type: ignore
        return pd.DataFrame(), []

    header_keywords = {
        "reg", "roll", "register", "reg_no", "regno", "roll_no", "rollno",
        "name", "student", "candidate", "full_name",
        "dept", "department", "branch", "stream",
        "year", "academic_year", "class", "yr",
        "email", "mail", "phone", "mobile", "whatsapp", "contact", "leetcode", "link", "handle", "profile",
        "section", "sec", "batch", "s_no", "sl_no", "rank", "solved", "score"
    }

    best_row_idx = 0
    max_score = 0

    max_search_rows = min(15, len(df_raw))
    for r_idx in range(max_search_rows):
        row_vals = [str(x).strip().lower() for x in df_raw.iloc[r_idx].values if pd.notna(x)]
        if not row_vals:
            continue
        
        score = 0
        for val in row_vals:
            clean_v = re.sub(r'[\s_\-\.]+', '_', val)
            for kw in header_keywords:
                if kw in clean_v or clean_v in kw:
                    score += 1
                    break
        
        if score > max_score:
            max_score = score
            best_row_idx = r_idx

    if max_score > 0 and best_row_idx > 0:
        headers = [str(x).strip() if pd.notna(x) else f"Unnamed: {i}" for i, x in enumerate(df_raw.iloc[best_row_idx].values)]
        data_df = df_raw.iloc[best_row_idx + 1:].copy().reset_index(drop=True)
        data_df.columns = headers
        data_df = data_df.dropna(how="all")
        return data_df, headers

    df_std = _safe_read_df(header_arg=0)
    if df_std is not None and not df_std.empty:
        return df_std, [str(c).strip() for c in df_std.columns]  # type: ignore

    return pd.DataFrame(), []

