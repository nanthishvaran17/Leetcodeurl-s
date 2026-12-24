import html
import logging
from typing import Optional, List, Dict, Any
from backend.services.email_service import send_email
from backend.config import settings

logger = logging.getLogger(__name__)

from backend.services.email_templates import generate_professional_template
from backend.services.email_template_registry import (
    resolve_email_template,
    get_email_branding,
    _render_optional_signature,
)


def _format_greeting_p(tpl: Dict[str, Any]) -> str:
    if not tpl["greeting_text"].strip():
        return ""
    return f'<p style="margin-top: 0; margin-bottom: 16px; font-size: 15px; color: #1e293b;">{tpl["greeting_html"]}</p>'


def _format_notice_box(tpl: Dict[str, Any]) -> str:
    if not tpl["notice_text"].strip():
        return ""
    heading = html.escape(tpl["notice_heading"].strip())
    heading_html = f'<strong style="display:block;margin-bottom:4px;">{heading}</strong>' if heading else ""
    return f'<div class="security-notice">{heading_html}{tpl["notice_html"]}</div>'


def _format_sig(tpl: Dict[str, Any]) -> str:
    return _render_optional_signature(tpl["closing_html"], tpl["signature_name"], tpl["signature_org"])


def notify_staff_created(
    staff_email: str,
    staff_name: str,
    role: str,
    username: str,
    setup_token: str,
    initial_password: Optional[str] = None,
    institutional_id: Optional[str] = None,
    department: Optional[str] = None,
    created_by: Optional[str] = None,
):
    """Sends a welcome email with Staff ID, initial login password, and secure setup link to newly created staff."""
    safe_name = html.escape(str(staff_name or ""))
    safe_role = html.escape(str(role or ""))
    safe_email = html.escape(str(staff_email or ""))
    safe_username = html.escape(str(username or ""))
    safe_staff_id = html.escape(str(institutional_id or "")) if institutional_id else ""
    safe_dept = html.escape(str(department or "")) if (department and department not in ("N/A", "None", "null")) else ""
    safe_pwd = html.escape(str(initial_password)) if initial_password else ""

    tpl = resolve_email_template("staff_created", {
        "staff_name": staff_name,
        "role": role,
        "staff_email": staff_email,
        "username": username,
        "institutional_id": institutional_id or "Assigned",
        "department": department or "Institutional",
        "initial_password": initial_password or "",
    })
    if not tpl["enabled"]:
        logger.info(f"[NOTIFY] Skipping staff_created email (disabled by Admin Mail Settings) for {staff_email}")
        return
    title = tpl["title"]
    portal_base = settings.FRONTEND_ORIGIN.rstrip("/")
    setup_url = f"{portal_base}/setup-account?token={setup_token}"
    login_url = f"{portal_base}/#/login"
    greeting_html = _format_greeting_p(tpl)

    # Ensure notice text never contradicts an included temporary password
    notice_tpl = dict(tpl)
    if safe_pwd and "not included" in (notice_tpl.get("notice_text") or "").lower():
        override_notice = (
            "Please sign in with your Staff ID / Username and temporary password above, "
            "then update your password immediately after your first login. Keep your credentials confidential."
        )
        notice_tpl["notice_text"] = override_notice
        notice_tpl["notice_html"] = html.escape(override_notice)

    notice_html = _format_notice_box(notice_tpl)
    sig_html = _format_sig(tpl)

    staff_id_row = (
        f'<tr><td>Staff ID</td><td><strong style="font-family:monospace; color:#1d4ed8;">{safe_staff_id}</strong></td></tr>'
        if safe_staff_id else ""
    )
    dept_row = f"<tr><td>Department</td><td>{safe_dept}</td></tr>" if safe_dept else ""
    created_by_row = f"<tr><td>Provisioned By</td><td>{html.escape(str(created_by))}</td></tr>" if created_by else ""

    password_card = ""
    if safe_pwd:
        password_card = f"""
        <div style="margin: 20px 0; padding: 16px 20px; background: #eff6ff; border: 1px dashed #3b82f6; border-radius: 8px; text-align: center;">
            <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; color: #1e40af; margin-bottom: 6px;">
                Temporary Login Password
            </div>
            <div style="font-family: 'Courier New', Consolas, monospace; font-size: 20px; font-weight: 700; letter-spacing: 1.5px; color: #1d4ed8; word-break: break-all;">
                {safe_pwd}
            </div>
            <div style="font-size: 12px; color: #334155; margin-top: 8px;">
                Sign in directly at <a href="{login_url}" target="_blank" style="color: #2563eb; font-weight: 600;">{login_url}</a> using your Email/Username and this password, or click below to customize your password.
            </div>
        </div>
        """

    content = f"""
    {greeting_html}
    <p>{tpl['intro_html']}</p>
    <p><strong>Account Details:</strong></p>
    <table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%;">
        {staff_id_row}
        <tr>
            <td>Name</td>
            <td>{safe_name}</td>
        </tr>
        <tr>
            <td>Role</td>
            <td>{safe_role}</td>
        </tr>
        {dept_row}
        <tr>
            <td>Email</td>
            <td>{safe_email}</td>
        </tr>
        <tr>
            <td>Username</td>
            <td><span style="font-family:monospace;">{safe_username}</span></td>
        </tr>
        {created_by_row}
    </table>

    {password_card}
    {notice_html}
    {sig_html}
    """

    cta_text = tpl["cta_label"] or "Set Up My Account"
    action_button = f'<a href="{setup_url}" class="btn" target="_blank" style="display: inline-block; background-color: #2563eb; color: #ffffff !important; text-decoration: none; padding: 14px 28px; border-radius: 6px; font-weight: bold; font-size: 16px; text-align: center; min-width: 220px;">{cta_text}</a>'
    html_body = generate_professional_template(title, content, action_button, fallback_url=setup_url)

    logger.info(f"[NOTIFY] Sending staff creation email to {staff_email} (staff_id={institutional_id or 'N/A'})")
    ok, delivery_ref = send_email(staff_email, tpl["subject"], html_body=html_body)
    if ok:
        logger.info(f"[NOTIFY_STAFF_CREATED_SUCCESS] Delivered credentials email to {staff_email} | ref={delivery_ref}")
    else:
        logger.error(f"[NOTIFY_STAFF_CREATED_FAILED] Failed delivering credentials email to {staff_email} | error={delivery_ref}")


def notify_staff_updated(staff_email: str, staff_name: str, changes: dict):
    """Sends an email indicating that the staff profile was updated."""
    if not changes:
        return

    tpl = resolve_email_template("staff_updated", {"staff_name": staff_name})
    if not tpl["enabled"]:
        return

    title = tpl["title"]
    changes_html = "".join([f'<tr><td>{k.replace("_", " ").title()}</td><td style="word-break: break-word;">{v}</td></tr>' for k, v in changes.items()])
    greeting_html = _format_greeting_p(tpl)
    notice_html = _format_notice_box(tpl)
    sig_html = _format_sig(tpl)

    content = f"""
    {greeting_html}
    <p>{tpl['intro_html']}</p>

    <table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%;">
        {changes_html}
    </table>
    {notice_html}
    {sig_html}
    """

    html_body = generate_professional_template(title, content)
    send_email(staff_email, tpl["subject"], html_body=html_body)


def notify_password_changed(staff_email: str, staff_name: str, new_password: Optional[str] = None):
    from backend.time_utils import now_ist
    timestamp = now_ist().strftime("%Y-%m-%d %H:%M:%S IST")
    tpl = resolve_email_template("password_changed", {
        "staff_name": staff_name,
        "staff_email": staff_email,
        "timestamp": timestamp,
    })
    if not tpl["enabled"] and not new_password:
        return
    title = "Temporary Password Issued" if new_password else tpl["title"]

    if new_password:
        pwd_box = f"""
        <p>An administrator has reset your password and issued a new temporary password for your account:</p>
        <div style="text-align: center; margin: 24px 0;">
            <div style="font-size: 22px; font-weight: bold; letter-spacing: 2px; color: #2563eb; background: #eff6ff; padding: 14px 24px; border: 1px dashed #3b82f6; border-radius: 8px; display: inline-block; max-width: 100%; box-sizing: border-box; word-break: break-all;">
                {new_password}
            </div>
        </div>
        <p style="color: #dc2626; font-weight: 500;">Please log in using this temporary password and change it immediately for your security.</p>
        """
    else:
        pwd_box = """
        <div class="security-notice">
            For your security, your password is never displayed or sent by email.
        </div>
        """

    greeting_html = _format_greeting_p(tpl)
    notice_footer = tpl["notice_html"] or "If you did not perform this action, please contact the system administrator immediately."
    sig_html = _format_sig(tpl)
    content = f"""
    {greeting_html}
    <p>{tpl['intro_html']}</p>
    <br/>
    <p><strong>Account:</strong> {staff_email}</p>
    <p><strong>Date & Time:</strong> {timestamp}</p>
    
    {pwd_box}
    <p>{notice_footer}</p>
    {sig_html}
    """
    html_body = generate_professional_template(title, content)
    subject = "Security Alert: Temporary Password Issued" if new_password else tpl["subject"]
    send_email(staff_email, subject, html_body=html_body)


def notify_forgot_password_otp(staff_email: str, otp: str):
    tpl = resolve_email_template("forgot_password_otp", {"otp": otp, "staff_email": staff_email})
    title = tpl["title"]
    greeting_html = _format_greeting_p(tpl)
    sig_html = _format_sig(tpl)
    content = f"""
    {greeting_html}
    <p style="margin-top: 0;">{tpl['intro_html']}</p>

    <div style="text-align: center; margin: 28px 0;">
        <div style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #1e293b; background: #f1f5f9; padding: 16px 24px; border-radius: 8px; display: inline-block; max-width: 100%; box-sizing: border-box; word-break: break-all;">
            {otp}
        </div>
    </div>

    <p>{tpl['notice_html']}</p>
    {sig_html}
    """
    html_body = generate_professional_template(title, content)
    send_email(staff_email, tpl["subject"], html_body=html_body)


def notify_student_created(student_email: str, student_name: str, reg_no: str, department: str, year: str):
    if not student_email:
        return

    tpl = resolve_email_template("student_created", {
        "student_name": student_name,
        "reg_no": reg_no,
        "department": department,
        "year": year,
    })
    if not tpl["enabled"]:
        return

    title = tpl["title"]
    greeting_html = _format_greeting_p(tpl)
    notice_html = _format_notice_box(tpl)
    sig_html = _format_sig(tpl)
    content = f"""
    {greeting_html}
    <p>{tpl['intro_html']}</p>

    <table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%;">
        <tr><td>Name</td><td>{student_name}</td></tr>
        <tr><td>Register Number</td><td>{reg_no}</td></tr>
        <tr><td>Department</td><td>{department}</td></tr>
        <tr><td>Academic Year</td><td>{year}</td></tr>
    </table>
    {notice_html}
    {sig_html}
    """
    html_body = generate_professional_template(title, content)
    send_email(student_email, tpl["subject"], html_body=html_body)


def notify_student_updated(recipient_email: str, recipient_name: str, student_name: str, reg_no: str, changes: dict):
    if not changes:
        return

    tpl = resolve_email_template("student_updated", {
        "recipient_name": recipient_name,
        "student_name": student_name,
        "reg_no": reg_no,
    })
    if not tpl["enabled"]:
        return

    title = tpl["title"]
    changes_html = "".join([f'<tr><td>{k.replace("_", " ").title()}</td><td style="word-break: break-word;">{v}</td></tr>' for k, v in changes.items()])
    greeting_html = _format_greeting_p(tpl)
    notice_html = _format_notice_box(tpl)
    sig_html = _format_sig(tpl)

    content = f"""
    {greeting_html}
    <p>{tpl['intro_html']}</p>

    <table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%;">
        {changes_html}
    </table>
    {notice_html}
    {sig_html}
    """
    html_body = generate_professional_template(title, content)
    send_email(recipient_email, tpl["subject"], html_body=html_body)


def notify_faculty_allocation(faculty_email: str, faculty_name: str, students: List[dict]):
    if not students:
        return

    tpl = resolve_email_template("faculty_allocation", {
        "faculty_name": faculty_name,
        "student_count": str(len(students)),
    })
    if not tpl["enabled"]:
        return

    title = tpl["title"]
    greeting_html = _format_greeting_p(tpl)

    if tpl["is_customized"] and tpl["intro_text"].strip():
        content = f"""
        {greeting_html}
        <p>{tpl['intro_html']}</p>
        """
    elif len(students) == 1:
        content = f"""
        {greeting_html}
        <p>A new student has been assigned to your mentoring portfolio.</p>
        """
    else:
        content = f"""
        {greeting_html}
        <p><strong>{len(students)} students</strong> have been newly assigned to your mentoring portfolio.</p>
        """

    table_rows = ""
    for s in students:
        table_rows += f"""
            <tr>
                <td style="padding: 10px 12px; border-bottom: 1px solid #e2e8f0; word-break: break-word;">{s.get('name', 'N/A')}</td>
                <td style="padding: 10px 12px; border-bottom: 1px solid #e2e8f0; word-break: break-word;">{s.get('reg_no', 'N/A')}</td>
                <td style="padding: 10px 12px; border-bottom: 1px solid #e2e8f0; word-break: break-word;">{s.get('year_level', 'N/A')}</td>
            </tr>
        """

    notice_p = tpl["notice_html"] or "Please log in to the faculty portal to review your updated student list."
    sig_html = _format_sig(tpl)
    content += f"""
        <table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%;">
            <thead>
                <tr>
                    <th style="text-align: left; padding: 10px 12px; border-bottom: 2px solid #cbd5e1; background-color: #f8fafc; color: #475569; font-weight: 600; font-size: 13px;">Student Name</th>
                    <th style="text-align: left; padding: 10px 12px; border-bottom: 2px solid #cbd5e1; background-color: #f8fafc; color: #475569; font-weight: 600; font-size: 13px;">Register Number</th>
                    <th style="text-align: left; padding: 10px 12px; border-bottom: 2px solid #cbd5e1; background-color: #f8fafc; color: #475569; font-weight: 600; font-size: 13px;">Academic Year</th>
                </tr>
            </thead>
            <tbody>
                {table_rows}
            </tbody>
        </table>
        <p>{notice_p}</p>
        {sig_html}
    """

    portal_url = f"{settings.FRONTEND_ORIGIN}/faculty"
    cta_text = tpl["cta_label"] or "View Portfolio"
    action_button = f'<a href="{portal_url}" class="btn" target="_blank">{cta_text}</a>'

    html_body = generate_professional_template(title, content, action_button, fallback_url=portal_url)
    send_email(faculty_email, tpl["subject"], html_body=html_body)


def notify_faculty_unallocation(faculty_email: str, faculty_name: str, students: List[dict]):
    if not students:
        return

    tpl = resolve_email_template("faculty_unallocation", {
        "faculty_name": faculty_name,
        "student_count": str(len(students)),
    })
    if not tpl["enabled"]:
        return

    title = tpl["title"]
    greeting_html = _format_greeting_p(tpl)
    notice_html = _format_notice_box(tpl)
    sig_html = _format_sig(tpl)
    intro_line = tpl["intro_html"] if (tpl["is_customized"] and tpl["intro_text"].strip()) else (
        "The following student has been removed from your mentoring portfolio."
        if len(students) == 1
        else f"<strong>{len(students)} students</strong> have been removed from your mentoring portfolio."
    )

    if len(students) == 1:
        s = students[0]
        content = f"""
        {greeting_html}
        <p>{intro_line}</p>
        <table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%;">
            <tr><td>Name</td><td>{s.get('name')}</td></tr>
            <tr><td>Register Number</td><td>{s.get('reg_no')}</td></tr>
            <tr><td>Department</td><td>{s.get('department')}</td></tr>
        </table>
        {notice_html}
        {sig_html}
        """
    else:
        content = f"""
        {greeting_html}
        <p>{intro_line}</p>
        {notice_html}
        {sig_html}
        """

    html_body = generate_professional_template(title, content)
    send_email(faculty_email, tpl["subject"], html_body=html_body)


def notify_default_password_reset(staff_email: str, staff_name: str, temp_password: str):
    """Sends a notification to a staff member with their administrator-issued temporary password."""
    tpl = resolve_email_template("password_reset_admin", {
        "staff_name": staff_name,
        "staff_email": staff_email,
    })
    if not tpl["enabled"]:
        return
    title = tpl["title"]
    portal_url = f"{settings.FRONTEND_ORIGIN.rstrip('/')}/#/login"
    greeting_html = _format_greeting_p(tpl)
    notice_html = _format_notice_box(tpl)
    sig_html = _format_sig(tpl)
    safe_pwd = html.escape(str(temp_password or ""))
    pwd_block = (
        f"""
        <div style="margin: 20px 0; padding: 16px 20px; background: #eff6ff; border: 1px dashed #3b82f6; border-radius: 8px; text-align: center;">
            <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; color: #1e40af; margin-bottom: 6px;">
                Temporary Login Password
            </div>
            <div style="font-family: 'Courier New', Consolas, monospace; font-size: 20px; font-weight: 700; letter-spacing: 1.5px; color: #1d4ed8; word-break: break-all;">
                {safe_pwd}
            </div>
        </div>
        """
        if safe_pwd else ""
    )

    content = f"""
    {greeting_html}
    <p>{tpl['intro_html']}</p>

    <table class="data-table" role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%;">
        <tr>
            <td>Institutional Email</td>
            <td style="word-break: break-all;"><strong>{html.escape(str(staff_email))}</strong></td>
        </tr>
    </table>

    {pwd_block}
    {notice_html}
    {sig_html}
    """

    cta_text = tpl["cta_label"] or "Login to Reset Password"
    action_button = f'<a href="{portal_url}" class="btn" target="_blank">{cta_text}</a>'

    html_body = generate_professional_template(title, content, action_button, fallback_url=portal_url)
    ok, delivery_ref = send_email(staff_email, tpl["subject"], html_body=html_body)
    if not ok:
        logger.error(f"[NOTIFY_DEFAULT_PWD_RESET_FAILED] Failed for {staff_email}: {delivery_ref}")

def notify_admin_staff_created(admin_email: str, staff_data: dict, admin_data: dict, event_data: dict):
    """Sends a detailed, professional institutional email to the administrator when a staff account is created."""
    import datetime
    from backend.time_utils import ensure_ist, now_utc

    staff_name = staff_data.get('full_name')
    role = staff_data.get('role')
    department = staff_data.get('department')
    email = staff_data.get('email')
    account_status = staff_data.get('status', 'Active')
    created_by = admin_data.get('created_by')

    tpl = resolve_email_template("admin_staff_created", {
        "staff_name": staff_name or "",
        "role": role or "",
        "department": department or "",
        "email": email or "",
        "created_by": created_by or "",
    })
    if not tpl["enabled"]:
        return

    branding = get_email_branding()
    title = tpl["title"]
    subject_line = tpl["subject"]
    
    # Canonical timezone conversion to IST (Asia/Kolkata)
    raw_created_at = staff_data.get('created_at')
    if isinstance(raw_created_at, datetime.datetime):
        created_at_ist = ensure_ist(raw_created_at)
    elif isinstance(raw_created_at, str) and raw_created_at.strip():
        try:
            parsed = datetime.datetime.fromisoformat(raw_created_at.replace("Z", "+00:00"))
            created_at_ist = ensure_ist(parsed)
        except Exception:
            created_at_ist = ensure_ist(now_utc())
    else:
        created_at_ist = ensure_ist(now_utc())

    created_date = created_at_ist.strftime("%d %B %Y") if created_at_ist else "Unknown Date"
    created_time = created_at_ist.strftime("%I:%M %p IST") if created_at_ist else "Unknown Time"
    event_timestamp_str = f"{created_date}, {created_time}"
    
    account_id = staff_data.get('account_id')
    staff_id = staff_data.get('staff_id')
    permissions = staff_data.get('permissions', [])
    
    event_id = event_data.get('event_id')
    created_by = admin_data.get('created_by')
    
    # Standardized 2-Column Table Styles
    label_style = "padding:10px 12px; border-bottom:1px solid #e2e8f0; color:#64748b; font-weight:600; font-size:11px; text-transform:uppercase; letter-spacing:0.5px; width:35%; background-color:#f8fafc; vertical-align:top;"
    value_style = "padding:10px 12px; border-bottom:1px solid #e2e8f0; color:#0f172a; font-weight:600; font-size:14px; vertical-align:top; word-break:break-word; overflow-wrap:anywhere;"
    
    # Build Staff Details Rows
    details_rows = []
    if staff_name: details_rows.append(f"<tr><td class='stack-label' style='{label_style}'>STAFF NAME</td><td class='stack-value safe-wrap' style='{value_style}'>{staff_name}</td></tr>")
    if role: details_rows.append(f"<tr><td class='stack-label' style='{label_style}'>DESIGNATION / ROLE</td><td class='stack-value safe-wrap' style='{value_style}'>{role}</td></tr>")
    if department and department not in ["None", "N/A", "null"]: details_rows.append(f"<tr><td class='stack-label' style='{label_style}'>DEPARTMENT</td><td class='stack-value safe-wrap' style='{value_style}'>{department}</td></tr>")
    if email: details_rows.append(f"<tr><td class='stack-label' style='{label_style}'>EMAIL ADDRESS</td><td class='stack-value safe-wrap' style='{value_style}'>{email}</td></tr>")
    
    status_color = "#16a34a" if str(account_status).lower() == "active" else "#dc2626"
    status_html = f"<span style='color:{status_color}; font-weight:bold;'>{account_status}</span>"
    details_rows.append(f"<tr><td class='stack-label' style='{label_style}'>ACCOUNT STATUS</td><td class='stack-value safe-wrap' style='{value_style}'>{status_html}</td></tr>")
    details_rows.append(f"<tr><td class='stack-label' style='{label_style}'>CREATED DATE</td><td class='stack-value safe-wrap' style='{value_style}'>{created_date}</td></tr>")
    details_rows.append(f"<tr><td class='stack-label' style='{label_style}'>CREATED TIME</td><td class='stack-value safe-wrap' style='{value_style}'>{created_time}</td></tr>")
    
    details_html = f'<table role="presentation" border="0" cellpadding="0" cellspacing="0" class="data-table" style="width:100%; border-collapse:separate; border-spacing:0; border:1px solid #e2e8f0; border-radius:6px; margin:16px 0; overflow:hidden; table-layout:fixed;">{"".join(details_rows)}</table>'
    
    # System Access
    if permissions:
        perms_html = "".join([f"<li style='margin-bottom:4px;'>{p}</li>" for p in permissions if p])
        sys_access = f"<ul style='padding-left:20px; color:#334155; margin:0;'>{perms_html}</ul>"
    else:
        sys_access = "<p style='color:#334155; margin:0;'>The account has been configured according to the assigned role.</p>"
        
    # Account Info Rows
    acc_rows = []
    if account_id: acc_rows.append(f"<tr><td class='stack-label' style='{label_style}'>ACCOUNT ID</td><td style='{value_style} font-family:monospace;'>{account_id}</td></tr>")
    if staff_id and staff_id not in ["None", "N/A", "null"]: acc_rows.append(f"<tr><td class='stack-label' style='{label_style}'>STAFF ID</td><td style='{value_style} font-family:monospace;'>{staff_id}</td></tr>")
    if created_by: acc_rows.append(f"<tr><td class='stack-label' style='{label_style}'>CREATED BY</td><td class='stack-value safe-wrap' style='{value_style}'>{created_by}</td></tr>")
    acc_rows.append(f"<tr><td class='stack-label' style='{label_style}'>CREATED ON</td><td class='stack-value safe-wrap' style='{value_style}'>{event_timestamp_str}</td></tr>")
    
    acc_info_html = f'<table role="presentation" border="0" cellpadding="0" cellspacing="0" class="data-table" style="width:100%; border-collapse:separate; border-spacing:0; border:1px solid #e2e8f0; border-radius:6px; margin:16px 0; overflow:hidden; table-layout:fixed;">{"".join(acc_rows)}</table>'
    
    # Audit Info Rows
    audit_label_style = "padding:8px 10px 8px 0; border-bottom:1px solid #e2e8f0; color:#64748b; font-weight:600; font-size:11px; text-transform:uppercase; letter-spacing:0.5px; width:35%; vertical-align:top; word-break:break-word;"
    audit_value_style = "padding:8px 0 8px 10px; border-bottom:1px solid #e2e8f0; color:#334155; vertical-align:top; word-break:break-word; overflow-wrap:anywhere;"
    
    audit_rows = [
        f"<tr><td class='stack-label' style='{audit_label_style}'>EVENT:</td><td style='{audit_value_style} font-weight:bold; color:#0f172a;'>Staff Account Created</td></tr>"
    ]
    if event_id: audit_rows.append(f"<tr><td class='stack-label' style='{audit_label_style}'>EVENT ID:</td><td class='stack-value safe-wrap' style='{audit_value_style}'>{event_id}</td></tr>")
    if account_id: audit_rows.append(f"<tr><td class='stack-label' style='{audit_label_style}'>ACCOUNT ID:</td><td class='stack-value safe-wrap' style='{audit_value_style}'>{account_id}</td></tr>")
    if created_by: audit_rows.append(f"<tr><td class='stack-label' style='{audit_label_style}'>CREATED BY:</td><td class='stack-value safe-wrap' style='{audit_value_style}'>{created_by}</td></tr>")
    audit_rows.append(f"<tr><td class='stack-label' style='{audit_label_style}'>TIMESTAMP:</td><td class='stack-value safe-wrap' style='{audit_value_style}'>{event_timestamp_str}</td></tr>")
    audit_rows.append(f"<tr><td class='stack-label' style='{audit_label_style}'>STATUS:</td><td class='stack-value safe-wrap' style='{audit_value_style}'><span style='color:#16a34a; font-weight:bold;'>Successful</span></td></tr>")
    
    audit_html = f'<div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:16px; margin-top:24px;"><table role="presentation" border="0" cellpadding="0" cellspacing="0" class="data-table" style="width:100%; font-size:12px; font-family:monospace; border-collapse:collapse; table-layout:fixed;">{"".join(audit_rows)}</table></div>'
    
    greeting_html = _format_greeting_p(tpl)
    sec_heading = html.escape(tpl["notice_heading"].strip() or "Security Notice")
    sig_html = _format_sig(tpl)
    notice_card = (
        f'<div class="security-notice" style="margin-top:32px; background:#fff1f2; border:1px solid #fecdd3; padding:16px; border-radius:6px; box-sizing:border-box; width:100%; max-width:100%;">'
        f'<h4 style="margin:0 0 8px 0; color:#be123c; font-size:13px; text-transform:uppercase;">{sec_heading}</h4>'
        f'<p style="margin:0; font-size:13px; color:#9f1239; line-height:1.5;">{tpl["notice_html"]}</p>'
        f'</div>'
        if tpl["notice_text"].strip() else ""
    )

    content = f"""
    <div style="text-align:center; margin-bottom:32px;">
        <h2 style="margin:0; font-size:20px; color:#1e293b; letter-spacing:-0.5px;">{branding['institution_title']}</h2>
        <p style="margin:4px 0 0 0; font-size:14px; color:#64748b; font-weight:500;">{branding['system_subtitle']}</p>
    </div>
    
    {greeting_html}
    <p style="color:#334155; font-size:15px; line-height:1.6;">{tpl['intro_html']}</p>
    
    <div style="margin-top:32px;">
        <h4 style="color:#0f172a; margin:0 0 12px 0; font-size:14px; text-transform:uppercase; letter-spacing:0.5px; border-bottom:1px solid #e2e8f0; padding-bottom:8px;">Staff Account Details</h4>
        {details_html}
    </div>
    
    <div style="margin-top:32px;">
        <h4 style="color:#0f172a; margin:0 0 12px 0; font-size:14px; text-transform:uppercase; letter-spacing:0.5px; border-bottom:1px solid #e2e8f0; padding-bottom:8px;">System Access</h4>
        {sys_access}
    </div>
    
    <div style="margin-top:32px;">
        <h4 style="color:#0f172a; margin:0 0 12px 0; font-size:14px; text-transform:uppercase; letter-spacing:0.5px; border-bottom:1px solid #e2e8f0; padding-bottom:8px;">Account Information</h4>
        {acc_info_html}
    </div>
    
    {notice_card}
    {audit_html}
    {sig_html}
    """
    
    portal_url = f"{settings.FRONTEND_ORIGIN}/settings"
    cta_text = tpl["cta_label"] or "View Staff Account"
    action_button = f'<a href="{portal_url}" class="btn" style="display:inline-block; background-color:#2563eb; color:#ffffff; padding:14px 28px; text-decoration:none; border-radius:6px; font-weight:bold; font-size:15px; text-align:center; min-width:200px; box-sizing:border-box;">{cta_text}</a>'
    
    html_body = generate_professional_template(title, content, action_button, fallback_url=settings.FRONTEND_ORIGIN)
    send_email(admin_email, subject_line, html_body=html_body)




def notify_reporting_manager_staff_assigned(manager_email: str, manager_name: str, manager_role: str, staff_data: dict, admin_data: dict):
    """Sends an email notification to the HOD/Admin reporting manager when a new staff member is assigned to them."""
    staff_name = staff_data.get('full_name') or "Staff Member"
    staff_role = staff_data.get('role') or "Faculty"
    staff_dept = staff_data.get('department') or "General"
    staff_email = staff_data.get('email') or "N/A"
    created_by = admin_data.get('created_by') or "Institutional Administration"

    tpl = resolve_email_template("reporting_manager_assigned", {
        "manager_name": manager_name,
        "manager_role": manager_role,
        "staff_name": staff_name,
        "staff_role": staff_role,
        "staff_dept": staff_dept,
        "staff_email": staff_email,
        "created_by": created_by,
    })
    if not tpl["enabled"]:
        return

    branding = get_email_branding()
    title = tpl["title"]
    subject = tpl["subject"]

    greeting_html = _format_greeting_p(tpl)
    sig_html = _format_sig(tpl)
    content = f"""
    <div style="text-align:center; margin-bottom:24px;">
        <h2 style="margin:0; font-size:20px; color:#1e293b; letter-spacing:-0.5px;">{branding['institution_title']}</h2>
        <p style="margin:4px 0 0 0; font-size:14px; color:#64748b; font-weight:500;">{branding['system_subtitle']}</p>
    </div>

    {greeting_html}
    <p style="color:#334155; font-size:14px; line-height:1.6;">
        {tpl['intro_html']}
    </p>

    <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:14px 14px; margin:20px 0;">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" style="width:100%; border-collapse:collapse; font-size:13.5px; table-layout:fixed;">
            <tr>
                <td style="padding:9px 10px 9px 0; border-bottom:1px solid #e2e8f0; color:#64748b; font-weight:600; width:38%; vertical-align:top; word-break:break-word;">Staff Name:</td>
                <td style="padding:9px 0 9px 10px; border-bottom:1px solid #e2e8f0; color:#0f172a; font-weight:700; width:62%; vertical-align:top; word-break:break-word; overflow-wrap:anywhere;">{staff_name}</td>
            </tr>
            <tr>
                <td style="padding:9px 10px 9px 0; border-bottom:1px solid #e2e8f0; color:#64748b; font-weight:600; vertical-align:top; word-break:break-word;">Designation / Role:</td>
                <td style="padding:9px 0 9px 10px; border-bottom:1px solid #e2e8f0; color:#4f46e5; font-weight:700; vertical-align:top; word-break:break-word;">{staff_role}</td>
            </tr>
            <tr>
                <td style="padding:9px 10px 9px 0; border-bottom:1px solid #e2e8f0; color:#64748b; font-weight:600; vertical-align:top; word-break:break-word;">Department:</td>
                <td style="padding:9px 0 9px 10px; border-bottom:1px solid #e2e8f0; color:#0f172a; font-weight:600; vertical-align:top; word-break:break-word;">{staff_dept}</td>
            </tr>
            <tr>
                <td style="padding:9px 10px 9px 0; border-bottom:1px solid #e2e8f0; color:#64748b; font-weight:600; vertical-align:top; word-break:break-word;">Email Address:</td>
                <td style="padding:9px 0 9px 10px; border-bottom:1px solid #e2e8f0; color:#0f172a; font-family:monospace; vertical-align:top; word-break:break-all;">{staff_email}</td>
            </tr>
            <tr>
                <td style="padding:9px 10px 9px 0; color:#64748b; font-weight:600; vertical-align:top; word-break:break-word;">Assigned By:</td>
                <td style="padding:9px 0 9px 10px; color:#0f172a; font-weight:600; vertical-align:top; word-break:break-word;">{created_by}</td>
            </tr>
        </table>
    </div>

    <p style="color:#64748b; font-size:12px; margin-top:16px;">
        {tpl['notice_html']}
    </p>
    {sig_html}
    """

    portal_url = f"{settings.FRONTEND_ORIGIN}/settings"
    cta_text = tpl["cta_label"] or "View in Portal"
    action_button = f'<a href="{portal_url}" class="btn" style="display:inline-block; background-color:#4f46e5; color:#ffffff; padding:12px 24px; text-decoration:none; border-radius:6px; font-weight:bold; font-size:14px; text-align:center;">{cta_text}</a>'
    html_body = generate_professional_template(title, content, action_button, fallback_url=settings.FRONTEND_ORIGIN)

    send_email(manager_email, subject, html_body=html_body)
