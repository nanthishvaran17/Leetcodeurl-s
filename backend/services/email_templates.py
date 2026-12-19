import html as _html
from typing import Optional, Dict, Any
from backend.config import settings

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

    button_html = ""
    if action_button:
        # Check if action_button is a raw tag or full element
        if action_button.strip().startswith("<table") or action_button.strip().startswith("<div"):
            button_html = f"""
            <div style="margin-top: 20px; text-align: center;">
                {action_button}
            </div>
            """
        else:
            button_html = f"""
            <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-top: 20px;">
                <tr>
                    <td align="center" style="padding: 0;">
                        {action_button}
                    </td>
                </tr>
            </table>
            """
        if fallback_url:
            display_url = fallback_url.split('?')[0] if '?' in fallback_url else fallback_url
            button_html += f"""
            <div style="margin-top: 20px; text-align: center; font-size: 13px; color: #475569;">
                <p style="margin: 0 0 6px 0; font-weight: 600; color: #334155;">Or copy and paste this link into your browser:</p>
                <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 14px; word-break: break-all; font-family: monospace; font-size: 12px; color: #2563eb; text-align: center; margin: 0 auto; max-width: 520px; line-height: 1.5;">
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
            padding: 20px 0;
        }}
        .email-container {{
            width: 100% !important;
            max-width: 600px !important;
            margin: 0 auto !important;
            background-color: #ffffff;
            border-radius: 8px;
            overflow: hidden;
            box-shadow: 0 4px 6px rgba(0, 0, 0, 0.05);
        }}
        .header {{
            background-color: #0f172a;
            padding: 24px;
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
            .email-wrapper {{ padding: 0 !important; }}
            .email-container {{ width: 100% !important; max-width: 100% !important; border-radius: 0 !important; box-shadow: none !important; }}
            .email-content {{ padding: 16px 12px !important; font-size: 13px !important; }}
            .email-content h2 {{ font-size: 16px !important; margin-bottom: 12px !important; }}
            .header {{ padding: 16px 12px !important; }}
            .header h1 {{ font-size: 14px !important; letter-spacing: 0.2px !important; }}
            .header .sub-header {{ font-size: 12px !important; }}
            .header-logo {{ width: 90px !important; max-width: 90px !important; margin-bottom: 10px !important; }}
            .footer {{ padding: 14px 12px !important; font-size: 11px !important; }}
            .footer p {{ font-size: 11px !important; margin-bottom: 4px !important; }}
            .btn {{ display: block !important; width: 100% !important; padding: 12px 10px !important; box-sizing: border-box !important; font-size: 14px !important; }}

            /* Keep side-by-side 2-column layout on mobile — no stacking */
            .data-table {{
                table-layout: fixed !important;
                width: 100% !important;
            }}
            .data-table td, .data-table th {{
                padding: 9px 11px !important;
                font-size: 12px !important;
                line-height: 1.45 !important;
                word-break: break-word !important;
                overflow-wrap: anywhere !important;
                display: table-cell !important;
                box-sizing: border-box !important;
            }}
            .data-table td:first-child, .data-table th:first-child, .stack-label {{
                width: 38% !important;
                font-size: 11px !important;
                font-weight: 700 !important;
                border-right: 1px solid #e2e8f0 !important;
            }}
            .data-table td:nth-child(2), .data-table th:nth-child(2), .stack-value {{
                width: 62% !important;
                font-size: 12px !important;
            }}
            .safe-wrap {{
                word-break: break-word !important;
                overflow-wrap: anywhere !important;
                max-width: 100% !important;
            }}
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
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" class="email-wrapper" style="background-color: #f4f7f6; margin: 0; padding: 20px 0; width: 100%;">
        <tr>
            <td align="center" style="padding: 0;">
                <!--[if mso]>
                <table role="presentation" align="center" border="0" cellpadding="0" cellspacing="0" width="600">
                <tr>
                <td>
                <![endif]-->
                <table role="presentation" class="email-container" align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; width: 100%; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.05);">
                    <tr>
                        <td class="header" style="background-color: #0f172a; padding: 24px; text-align: center; border-bottom: 4px solid #3b82f6;">
                            {logo_html}
                            <h1 style="color: #ffffff; margin: 0; font-size: 18px; font-weight: 700; letter-spacing: 0.5px; line-height: 1.4; word-break: break-word; overflow-wrap: anywhere;">{institution_title}</h1>
                            <div class="sub-header" style="color: #38bdf8; margin: 4px 0 0 0; font-size: 14px; font-weight: 500;">{system_subtitle}</div>
                        </td>
                    </tr>
                    <tr>
                        <td class="email-content" style="padding: 28px 20px; line-height: 1.6; font-size: 15px; color: #1e293b; word-break: break-word; overflow-wrap: anywhere;">
                            <h2 style="color: #0f172a; margin-top: 0; margin-bottom: 16px; font-size: 20px; line-height: 1.3; word-break: break-word; overflow-wrap: anywhere;">{title}</h2>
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
