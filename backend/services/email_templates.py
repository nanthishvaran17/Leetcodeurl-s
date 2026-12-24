import html as _html
import re as _re
from typing import Optional, Dict, Any
from backend.config import settings


_TD_BASE_STYLE = (
    "padding: 11px 13px; border-bottom: 1px solid #e2e8f0; "
    "font-size: 13.5px; line-height: 1.5; vertical-align: top; "
    "word-break: break-word; overflow-wrap: anywhere; box-sizing: border-box;"
)
_TD_LABEL_STYLE = (
    "padding: 11px 13px; border-bottom: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0; "
    "width: 38%; background-color: #f8fafc; color: #334155; font-weight: 700; "
    "font-size: 12.5px; line-height: 1.45; vertical-align: top; "
    "word-break: break-word; overflow-wrap: anywhere; box-sizing: border-box;"
)
_TD_VAL_STYLE = (
    "padding: 11px 13px; border-bottom: 1px solid #e2e8f0; "
    "width: 62%; color: #0f172a; font-weight: 500; "
    "font-size: 13.5px; line-height: 1.5; vertical-align: top; "
    "word-break: break-word; overflow-wrap: anywhere; box-sizing: border-box;"
)
_TH_BASE_STYLE = (
    "padding: 10px 12px; border-bottom: 2px solid #cbd5e1; background-color: #f8fafc; "
    "color: #334155; font-weight: 700; font-size: 12px; text-align: left; "
    "line-height: 1.4; vertical-align: top; word-break: break-word; "
    "overflow-wrap: anywhere; box-sizing: border-box;"
)


def _merge_inline_style(tag_attrs: str, default_style: str) -> str:
    """Ensures an HTML tag carries baseline inline CSS even when <style> blocks are stripped by mobile mail apps."""
    m = _re.search(r'\bstyle\s*=\s*(["\'])(.*?)\1', tag_attrs, flags=_re.IGNORECASE | _re.DOTALL)
    if not m:
        return f'{tag_attrs} style="{default_style}"'
    existing = m.group(2).strip()
    if "padding" in existing.lower():
        if "word-break" not in existing.lower():
            existing = existing.rstrip(";") + "; word-break: break-word; overflow-wrap: anywhere;"
        return tag_attrs[:m.start(2)] + existing + tag_attrs[m.end(2):]
    merged = f"{default_style.rstrip(';')} ; {existing}" if existing else default_style
    return tag_attrs[:m.start(2)] + merged + tag_attrs[m.end(2):]


def _harden_email_fragment(fragment_html: str) -> str:
    """
    Upgrades `.data-table`, `.security-notice`, `.btn`, and `<p>` blocks inside email content with
    inline padding, borders, and mobile-safe wrapping so clients that strip <style> / @media
    (Android Gmail IMAP/POP, Outlook Android, Samsung Mail, etc.) never collapse cells together.
    """
    if not fragment_html:
        return fragment_html

    def _harden_data_table(tbl_match: _re.Match) -> str:
        tbl_html = tbl_match.group(0)
        # Count max cells in first row to distinguish 2-column key-value tables from multi-column tables
        first_tr = _re.search(r"<tr\b[^>]*>(.*?)</tr>", tbl_html, flags=_re.IGNORECASE | _re.DOTALL)
        col_count = len(_re.findall(r"<(?:td|th)\b", first_tr.group(1), flags=_re.IGNORECASE)) if first_tr else 2
        is_kv = col_count == 2 and not _re.search(r"<th\b", tbl_html, flags=_re.IGNORECASE)

        def _harden_tr(tr_m: _re.Match) -> str:
            tr_html = tr_m.group(0)
            cell_idx = 0

            def _harden_cell(c_m: _re.Match) -> str:
                nonlocal cell_idx
                tag = c_m.group(1).lower()
                attrs = c_m.group(2) or ""
                idx_now = cell_idx
                cell_idx += 1
                if tag == "th":
                    return f"<th{_merge_inline_style(attrs, _TH_BASE_STYLE)}>"
                if is_kv:
                    dflt = _TD_LABEL_STYLE if idx_now == 0 else _TD_VAL_STYLE
                else:
                    dflt = _TD_BASE_STYLE
                return f"<td{_merge_inline_style(attrs, dflt)}>"

            return _re.sub(r"<(td|th)\b([^>]*)>", _harden_cell, tr_html, flags=_re.IGNORECASE)

        hardened = _re.sub(r"<tr\b[^>]*>.*?</tr>", _harden_tr, tbl_html, flags=_re.IGNORECASE | _re.DOTALL)
        # Wrap wide 3+ column tables in horizontal-scroll container for narrow 320px-380px screens
        if col_count >= 3:
            hardened = f'<div style="width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; margin: 14px 0;">{hardened}</div>'
        return hardened

    out = _re.sub(
        r'<table\b[^>]*\bclass\s*=\s*["\'][^"\']*\bdata-table\b[^"\']*["\'][^>]*>.*?</table>',
        _harden_data_table,
        fragment_html,
        flags=_re.IGNORECASE | _re.DOTALL,
    )

    def _harden_notice(div_m: _re.Match) -> str:
        attrs = div_m.group(1) or ""
        notice_default = (
            "background-color: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #f59e0b; "
            "padding: 14px 16px; border-radius: 6px; margin: 20px 0; color: #92400e; "
            "font-size: 13.5px; line-height: 1.55; word-break: break-word; overflow-wrap: anywhere; box-sizing: border-box;"
        )
        return f"<div{_merge_inline_style(attrs, notice_default)}>"

    out = _re.sub(
        r'<div\b([^>]*\bclass\s*=\s*["\'][^"\']*\bsecurity-notice\b[^"\']*["\'][^>]*)>',
        _harden_notice,
        out,
        flags=_re.IGNORECASE,
    )

    def _harden_btn(a_m: _re.Match) -> str:
        attrs = a_m.group(1) or ""
        btn_default = (
            "display: inline-block; background-color: #2563eb; color: #ffffff !important; "
            "text-decoration: none; padding: 13px 26px; border-radius: 8px; font-weight: 700; "
            "font-size: 15px; line-height: 1.3; text-align: center; box-sizing: border-box;"
        )
        return f"<a{_merge_inline_style(attrs, btn_default)}>"

    out = _re.sub(
        r'<a\b([^>]*\bclass\s*=\s*["\'][^"\']*\bbtn\b[^"\']*["\'][^>]*)>',
        _harden_btn,
        out,
        flags=_re.IGNORECASE,
    )
    return out

def generate_professional_template(
    title: str,
    content: str,
    action_button: Optional[str] = None,
    fallback_url: Optional[str] = None,
    branding_override: Optional[Dict[str, Any]] = None,
) -> str:
    """
    Generates a standardized professional HTML email wrapper with institutional branding.
    Optimized for Gmail (Android/Mobile/Desktop), Outlook (Desktop/Web), Apple Mail, and mobile screens (320px-430px).
    """
    logo_src = "cid:nec_logo.png"
    show_logo = True
    institution_title = settings.COLLEGE_NAME
    system_subtitle = "LeetCode Intelligence System"
    footer_tagline = "Student Performance &bull; Contest Intelligence &bull; Analytics &bull; Reports"
    footer_disclaimer = "This is an automated system-generated email.<br/>Please do not reply to this message."
    footer_copyright = f"&copy; 2026 {_html.escape(settings.COLLEGE_NAME)}. All rights reserved."
    try:
        from backend.services.email_template_registry import get_email_branding, DEFAULT_EMAIL_LOGO_URL
        branding = dict(branding_override) if branding_override is not None else get_email_branding()
        institution_title = _html.escape(str(branding.get("institution_title") or settings.COLLEGE_NAME))
        system_subtitle = _html.escape(str(branding.get("system_subtitle") or system_subtitle))
        raw_show = str(branding.get("show_logo", "true")).strip().lower()
        show_logo = raw_show not in ("false", "0", "no")
        raw_logo_url = str(branding.get("logo_url") or "").strip()
        if raw_logo_url and raw_logo_url != DEFAULT_EMAIL_LOGO_URL:
            logo_src = _html.escape(raw_logo_url, quote=True)
        raw_tagline = str(branding.get("footer_tagline") or "").strip()
        if raw_tagline:
            footer_tagline = _html.escape(raw_tagline)
        raw_disc = str(branding.get("footer_disclaimer") or "").strip()
        if raw_disc:
            footer_disclaimer = _html.escape(raw_disc).replace("\n", "<br/>")
        raw_copy = str(branding.get("footer_copyright") or "").strip()
        if raw_copy:
            footer_copyright = _html.escape(raw_copy)
        else:
            footer_copyright = f"&copy; 2026 {institution_title}. All rights reserved."
    except Exception:
        pass

    logo_html = (
        f'<img src="{logo_src}" alt="{institution_title} Logo" class="header-logo" width="96" height="96" '
        f'style="width:96px; max-width:96px; height:96px; margin:0 auto 12px auto; display:block; border-radius:50%; '
        f'border:2px solid rgba(56,189,248,0.35); outline:none; text-decoration:none;" />'
        if show_logo else ""
    )

    content = _harden_email_fragment(content)
    button_html = ""
    if action_button:
        hardened_btn = _harden_email_fragment(action_button)
        # Check if action_button is a raw tag or full element
        if hardened_btn.strip().startswith("<table") or hardened_btn.strip().startswith("<div"):
            button_html = f"""
            <div style="margin-top: 22px; text-align: center;">
                {hardened_btn}
            </div>
            """
        else:
            button_html = f"""
            <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-top: 22px;">
                <tr>
                    <td align="center" style="padding: 4px 0;">
                        {hardened_btn}
                    </td>
                </tr>
            </table>
            """
        if fallback_url:
            display_url = fallback_url.split('?')[0] if '?' in fallback_url else fallback_url
            button_html += f"""
            <div style="margin-top: 20px; text-align: center; font-size: 13px; color: #475569;">
                <p style="margin: 0 0 8px 0; font-weight: 600; color: #334155;">Or copy and paste this link into your browser:</p>
                <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 14px; word-break: break-all; font-family: monospace; font-size: 12px; color: #2563eb; text-align: center; margin: 0 auto; max-width: 520px; line-height: 1.55;">
                    <a href="{fallback_url}" style="color: #2563eb; text-decoration: underline; word-break: break-all; font-family: monospace; font-size: 12px;">{display_url}</a>
                </div>
            </div>
            """

    return f"""<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" lang="en">
<head>
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light dark">
    <meta name="supported-color-schemes" content="light dark">
    <title>{title}</title>
    <!--[if mso]>
    <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:AllowPNG/>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
    </noscript>
    <![endif]-->
    <style type="text/css">
        body {{
            font-family: Arial, Helvetica, sans-serif;
            background-color: #f4f7f6;
            color: #333333;
            margin: 0;
            padding: 0;
            width: 100% !important;
            -webkit-text-size-adjust: 100%;
            -ms-text-size-adjust: 100%;
        }}
        table {{
            border-collapse: collapse;
            mso-table-lspace: 0pt;
            mso-table-rspace: 0pt;
        }}
        img {{
            border: 0;
            height: auto;
            line-height: 100%;
            outline: none;
            text-decoration: none;
            -ms-interpolation-mode: bicubic;
            max-width: 100%;
            display: block;
        }}
        a {{
            color: #3b82f6;
            text-decoration: underline;
        }}
        .email-wrapper {{
            width: 100% !important;
            background-color: #f4f7f6;
            margin: 0;
            padding: 18px 8px;
            box-sizing: border-box;
        }}
        .email-container {{
            width: 100% !important;
            max-width: 600px !important;
            margin: 0 auto !important;
            background-color: #ffffff;
            border-radius: 10px;
            overflow: hidden;
            box-shadow: 0 4px 10px rgba(0, 0, 0, 0.06);
        }}
        .header {{
            background-color: #0f172a;
            padding: 24px 20px;
            text-align: center;
            border-bottom: 4px solid #3b82f6;
        }}
        .header-logo {{
            width: 96px;
            max-width: 96px;
            height: 96px;
            margin: 0 auto 12px auto;
            display: block;
            border-radius: 50%;
            border: 2px solid rgba(56, 189, 248, 0.35);
            box-shadow: 0 0 18px rgba(56, 189, 248, 0.25);
        }}
        .header h1 {{
            color: #ffffff !important;
            margin: 0;
            font-size: 18px;
            font-weight: 700;
            letter-spacing: 0.5px;
            line-height: 1.4;
            word-break: break-word;
            overflow-wrap: anywhere;
        }}
        .header .sub-header {{
            color: #38bdf8 !important;
            margin: 4px 0 0 0;
            font-size: 14px;
            font-weight: 500;
        }}
        .email-content {{
            padding: 32px 24px;
            line-height: 1.6;
            font-size: 15px;
            color: #1e293b;
            word-break: break-word;
            overflow-wrap: anywhere;
        }}
        .email-content h2 {{
            color: #0f172a;
            margin-top: 0;
            margin-bottom: 16px;
            font-size: 20px;
            line-height: 1.3;
            word-break: break-word;
            overflow-wrap: anywhere;
        }}
        .footer {{
            background-color: #f8fafc;
            padding: 24px 20px;
            text-align: center;
            font-size: 13px;
            color: #0f172a;
            border-top: 1px solid #e2e8f0;
            line-height: 1.5;
            word-break: break-word;
            overflow-wrap: anywhere;
        }}
        .footer p {{
            margin: 0;
            line-height: 1.5;
            color: #0f172a;
        }}
        .btn {{
            display: inline-block;
            background-color: #3b82f6;
            color: #ffffff !important;
            text-decoration: none !important;
            padding: 14px 28px;
            border-radius: 6px;
            font-weight: 600;
            font-size: 16px;
            text-align: center;
            min-height: 44px;
            line-height: 20px;
            box-sizing: border-box;
        }}
        .data-table {{
            width: 100% !important;
            border: 1px solid #e2e8f0;
            border-radius: 8px;
            border-collapse: separate;
            border-spacing: 0;
            margin: 20px 0;
            overflow: hidden;
            table-layout: fixed;
        }}
        .data-table th, .data-table td {{
            padding: 10px 13px;
            border-bottom: 1px solid #e2e8f0;
            word-break: break-word;
            overflow-wrap: anywhere;
            font-size: 13px;
            line-height: 1.5;
            vertical-align: top;
            box-sizing: border-box;
        }}
        .data-table tr:last-child td {{
            border-bottom: none;
        }}
        .data-table td:first-child, .data-table th:first-child {{
            font-weight: 600;
            color: #1e293b;
            width: 38% !important;
            background-color: #f8fafc;
            border-right: 1px solid #e2e8f0;
        }}
        .data-table td:nth-child(2), .data-table th:nth-child(2) {{
            color: #0f172a;
            font-weight: 500;
            width: 62% !important;
        }}
        .security-notice {{
            background-color: #fffbeb;
            border-left: 4px solid #f59e0b;
            padding: 16px;
            border-radius: 4px;
            margin: 24px 0;
            color: #92400e;
            font-size: 14px;
            word-break: break-word;
            overflow-wrap: anywhere;
        }}
        /* Responsive styles for mobile devices */
        @media only screen and (max-width: 600px) {{
            .email-wrapper {{ padding: 10px 6px !important; }}
            .email-container {{ width: 100% !important; max-width: 100% !important; border-radius: 8px !important; box-shadow: none !important; }}
            .email-content {{ padding: 20px 15px !important; font-size: 14px !important; line-height: 1.65 !important; }}
            .email-content p {{ margin-top: 0 !important; margin-bottom: 14px !important; line-height: 1.6 !important; }}
            .email-content li {{ margin-bottom: 8px !important; line-height: 1.55 !important; }}
            .email-content h2 {{ font-size: 17px !important; margin-bottom: 14px !important; }}
            .header {{ padding: 18px 14px !important; }}
            .header h1 {{ font-size: 15px !important; letter-spacing: 0.2px !important; line-height: 1.4 !important; }}
            .header .sub-header {{ font-size: 12.5px !important; }}
            .header-logo {{ width: 84px !important; max-width: 84px !important; height: 84px !important; margin-bottom: 10px !important; }}
            .footer {{ padding: 18px 14px !important; font-size: 11.5px !important; }}
            .footer p {{ font-size: 11.5px !important; margin-bottom: 6px !important; }}
            .btn {{ display: block !important; width: 100% !important; max-width: 100% !important; padding: 13px 14px !important; margin: 8px 0 !important; box-sizing: border-box !important; font-size: 14.5px !important; }}

            /* Clean spacing inside key-value and report tables on small phones */
            .data-table {{
                table-layout: fixed !important;
                width: 100% !important;
                margin: 16px 0 !important;
            }}
            .data-table td, .data-table th {{
                padding: 10px 11px !important;
                font-size: 12.5px !important;
                line-height: 1.5 !important;
                word-break: break-word !important;
                overflow-wrap: anywhere !important;
                display: table-cell !important;
                box-sizing: border-box !important;
            }}
            .data-table td:first-child, .data-table th:first-child, .stack-label {{
                width: 38% !important;
                font-size: 11.5px !important;
                font-weight: 700 !important;
                padding-right: 12px !important;
                border-right: 1px solid #e2e8f0 !important;
            }}
            .data-table td:nth-child(2), .data-table th:nth-child(2), .stack-value {{
                width: 62% !important;
                font-size: 12.5px !important;
                padding-left: 12px !important;
            }}
            .safe-wrap {{
                word-break: break-word !important;
                overflow-wrap: anywhere !important;
                max-width: 100% !important;
            }}
        }}
        @media only screen and (max-width: 400px) {{
            .email-wrapper {{ padding: 6px 4px !important; }}
            .email-content {{ padding: 16px 12px !important; }}
            .data-table td, .data-table th {{ padding: 9px 9px !important; font-size: 12px !important; }}
        }}

        /* Dark mode overrides */
        @media (prefers-color-scheme: dark) {{
            body, .email-wrapper {{ background-color: #0f172a !important; color: #f8fafc !important; }}
            .email-container {{ background-color: #1e293b !important; color: #f8fafc !important; }}
            .email-content {{ color: #f8fafc !important; }}
            .email-content h2 {{ color: #ffffff !important; }}
            .footer {{ background-color: #0f172a !important; color: #f8fafc !important; border-top-color: #1e293b !important; }}
            .footer p {{ color: #f8fafc !important; }}
            .data-table {{ border-color: #334155 !important; }}
            .data-table td, .data-table th {{ border-bottom-color: #334155 !important; }}
            .data-table td:first-child, .data-table th:first-child {{ background-color: #0f172a !important; color: #f8fafc !important; border-right-color: #334155 !important; }}
            .data-table td:nth-child(2), .data-table th:nth-child(2) {{ color: #ffffff !important; }}
            .security-notice {{ background-color: #451a03 !important; color: #fef3c7 !important; border-left-color: #f59e0b !important; }}
        }}

        /* Outlook OGSC Dark Mode targeting */
        [data-ogsc] .email-wrapper {{ background-color: #0f172a !important; }}
        [data-ogsc] .email-container {{ background-color: #1e293b !important; }}
        [data-ogsc] .email-content {{ color: #f8fafc !important; }}
        [data-ogsc] .email-content h2 {{ color: #ffffff !important; }}
        [data-ogsc] .footer {{ background-color: #0f172a !important; color: #f8fafc !important; }}
        [data-ogsc] .footer p {{ color: #f8fafc !important; }}
        [data-ogsc] .data-table td:first-child, [data-ogsc] .data-table th:first-child {{ background-color: #0f172a !important; color: #f8fafc !important; }}
        [data-ogsc] .data-table td:nth-child(2), [data-ogsc] .data-table th:nth-child(2) {{ color: #ffffff !important; }}

        @keyframes magicDigitReveal {{
            0% {{
                opacity: 0.15;
                transform: scale(0.4) translateY(12px);
                border-color: #1e293b;
            }}
            60% {{
                opacity: 1;
                transform: scale(1.22) translateY(-4px);
                border-color: #38bdf8;
            }}
            100% {{
                opacity: 1;
                transform: scale(1) translateY(0);
                border-color: #38bdf8;
            }}
        }}
        @keyframes magicPulse {{
            0%, 100% {{
                color: #38bdf8;
                transform: scale(1);
            }}
            50% {{
                color: #e0f2fe;
                transform: scale(1.12);
            }}
        }}
        @keyframes otpBoxPulse {{
            0%, 100% {{
                border-color: #38bdf8;
                box-shadow: 0 0 16px rgba(56, 189, 248, 0.4);
            }}
            50% {{
                border-color: #818cf8;
                box-shadow: 0 0 30px rgba(99, 102, 241, 0.65);
            }}
        }}
        .otp-pulse-card {{
            animation: otpBoxPulse 2.4s ease-in-out infinite;
        }}
    </style>
</head>
<body style="background-color: #f4f7f6; margin: 0; padding: 0; font-family: Arial, Helvetica, sans-serif;">
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" class="email-wrapper" style="background-color: #f4f7f6; margin: 0; padding: 18px 8px; width: 100%; box-sizing: border-box;">
        <tr>
            <td align="center" style="padding: 0;">
                <!--[if mso]>
                <table role="presentation" align="center" border="0" cellpadding="0" cellspacing="0" width="600">
                <tr>
                <td>
                <![endif]-->
                <table role="presentation" class="email-container" align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; width: 100%; margin: 0 auto; background-color: #ffffff; border-radius: 10px; overflow: hidden; box-shadow: 0 4px 10px rgba(0, 0, 0, 0.06);">
                    <tr>
                        <td class="header" style="background-color: #0f172a; padding: 22px 18px; text-align: center; border-bottom: 4px solid #3b82f6;">
                            {logo_html}
                            <h1 style="color: #ffffff; margin: 0; font-size: 17px; font-weight: 700; letter-spacing: 0.4px; line-height: 1.4; word-break: break-word; overflow-wrap: anywhere;">{institution_title}</h1>
                            <div class="sub-header" style="color: #38bdf8; margin: 6px 0 0 0; font-size: 13.5px; font-weight: 500; line-height: 1.4;">{system_subtitle}</div>
                        </td>
                    </tr>
                    <tr>
                        <td class="email-content" style="padding: 24px 18px; line-height: 1.65; font-size: 14.5px; color: #1e293b; word-break: break-word; overflow-wrap: anywhere;">
                            <h2 style="color: #0f172a; margin-top: 0; margin-bottom: 16px; font-size: 19px; line-height: 1.35; word-break: break-word; overflow-wrap: anywhere;">{title}</h2>
                            {content}
                            {button_html}
                        </td>
                    </tr>
                    <tr>
                        <td class="footer" style="background-color: #f8fafc; padding: 20px 16px; text-align: center; font-size: 13px; color: #334155; border-top: 1px solid #e2e8f0; line-height: 1.5; word-break: break-word; overflow-wrap: anywhere;">
                            <p style="margin: 0 0 4px 0; font-size: 13px; font-weight: 700; color: #1e293b; line-height: 1.5;">{institution_title} &bull; {system_subtitle}</p>
                            <p style="margin: 0 0 12px 0; font-size: 12px; font-weight: 600; color: #475569; line-height: 1.5;">{footer_tagline}</p>
                            <p style="margin: 0 0 4px 0; font-size: 12px; font-weight: 500; color: #334155; line-height: 1.5;">{footer_disclaimer}</p>
                            <p style="margin: 10px 0 0 0; font-size: 12px; font-weight: 500; color: #334155; line-height: 1.5;">{footer_copyright}</p>
                        </td>
                    </tr>
                </table>
                <!--[if mso]>
                </td>
                </tr>
                </table>
                <![endif]-->
            </td>
        </tr>
    </table>
</body>
</html>
"""
