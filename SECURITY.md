# 🛡️ Institutional Security Policy & Zero-Trust Governance

<div align="center">

<img src="https://raw.githubusercontent.com/nanthishvaran17/Leetcodeurl-s/main/docs/assets/nec_25_years_logo.png" alt="Nandha Engineering College 25 Years" width="130" style="border-radius: 50%; box-shadow: 0 8px 24px rgba(0,0,0,0.15); margin-bottom: 14px;" />

## NANDHA LEETCODE TRACKER
### Autonomous Institutional Contest Intelligence & Forensic Verification Platform
**Nandha Engineering College (Autonomous), Erode, Tamil Nadu, India**  
*Accredited by NAAC with 'A+' Grade • Approved by AICTE • Autonomous Institution Affiliated to Anna University*

[![Security Framework](https://img.shields.io/badge/Security_Standard-NIST_CSF_%26_ISO_27001-blue.svg?style=flat-square&logo=shield)](https://nandhaengg.org)
[![Zero Trust](https://img.shields.io/badge/Architecture-Zero--Trust_Level_4-emerald.svg?style=flat-square&logo=auth0)](https://nandha-leetcode.duckdns.org)
[![Cryptographic Audit](https://img.shields.io/badge/Forensic_Ledger-SHA--256_Immutable-purple.svg?style=flat-square&logo=databricks)](https://nandha-leetcode.duckdns.org)
[![Responsible Disclosure](https://img.shields.io/badge/Vulnerability_SLA-P0_%3C_12_Hours-rose.svg?style=flat-square&logo=target)](mailto:nanthishvaran17@gmail.com)

---

### *“Certified for Continuous Institutional Governance, Academic Integrity, and Zero-Trust Telemetry.”*

</div>

---

## 📑 Table of Contents
1. [🌟 Executive Statement](#-executive-statement)
2. [🏗️ Defense-in-Depth Architectural Model](#️-defense-in-depth-architectural-model)
3. [📋 Supported Versions & Patch Lifecycle](#-supported-versions--patch-lifecycle)
4. [🎯 Vulnerability Classification & Response SLA](#-vulnerability-classification--response-sla)
5. [📬 Reporting a Vulnerability (Coordinated Disclosure)](#-reporting-a-vulnerability-coordinated-disclosure)
6. [🔬 Scope & Permitted Security Research](#-scope--permitted-security-research)
7. [🏛️ Student PII & Academic Data Compliance](#️-student-pii--academic-data-compliance)
8. [🏆 Security Hall of Fame & Acknowledgements](#-security-hall-of-fame--acknowledgements)

---

## 🌟 Executive Statement

The **Nandha LeetCode Tracker Platform** serves as the central academic analytics, autonomous contest monitoring, and placement intelligence engine for Nandha Engineering College (Autonomous). Because the platform manages institutional student credentials, real-time Sunday contest telemetry, attendance logs, and accreditation records (NBA/NAAC), we maintain an unyielding commitment to software security, cryptographic data integrity, and responsible vulnerability disclosure.

Our infrastructure adheres to **Zero-Trust principles**: every internal and external API invocation is authenticated, authorization is verified at the database and application boundary, and all institutional reports are cryptographically signed with short-lived HMAC-SHA256 tokens.

---

## 🏗️ Defense-in-Depth Architectural Model

```mermaid
graph TD
    subgraph Layer_1 ["🌐 Layer 1: Edge & Network Perimeter"]
        CF["Nginx / Cloudflare Reverse Proxy & DuckDNS HTTPS"]
        SSL["TLS 1.3 / HTTP/2 Enforcement"]
        DDoS["UnifiedFastAPIGateway IP Rate-Limiting"]
        SEC_HDR["HSTS, CSP, COOP, Referrer-Policy"]
    end

    subgraph Layer_2 ["🔐 Layer 2: Cryptographic Identity & Auth"]
        JWT["HS256 Ephemeral JWT Tokens & Session ID Binding"]
        PASSKEY["FIDO2 / WebAuthn Passkeys, Android Keystore & TOTP 2FA"]
        HASH["bcrypt Salted Password Hashing (Zero Plaintext)"]
        RBAC["Multi-Tier RBAC Matrix: 10 Institutional Roles (Admin..Student)"]
    end

    subgraph Layer_3 ["⚡ Layer 3: Application & API Hardening"]
        FASTAPI["FastAPI Pure ASGI Gateway with Pydantic v2 & Safe 422 Coercion"]
        CSRF["Strict Origin & Referer Anti-CSRF Guard"]
        IDEM["Pure ASGI IdempotencyMiddleware Mutation Cache"]
        SEC_MIDDLE["RBAC Mentee Scoping, Hashed Client IP & HMAC Alert Tokens"]
    end

    subgraph Layer_4 ["🔬 Layer 4: Forensic Audit & Persistence"]
        DB["PostgreSQL 16 / SQLite WAL with QueuePool Isolation"]
        AUDIT["Immutable Append-Only Audit Logs & Snapshot Triggers"]
        SNAPSHOT["Weekly & Biweekly Contest SHA-256 Finalization Hashes"]
        DOCS["Sandboxed Document File Generation (.xlsx / .docx / .pdf)"]
    end

    Layer_1 --> Layer_2
    Layer_2 --> Layer_3
    Layer_3 --> Layer_4
```

---

## 📋 Supported Versions & Patch Lifecycle

We actively maintain and provide regular security patches for production releases. Security updates are deployed with **zero-downtime hotfixes** to our live cloud infrastructure.

| Ecosystem Component | Supported Branch / Build | Current Production Version | Security Patch SLA | Status |
| :--- | :--- | :--- | :--- | :---: |
| **Web Application** | `main` | **v4.9.5** | Immediate (< 12h for Critical) | 🟢 **Active Support** |
| **Android Native App (.APK / .AAB)** | `releases/android` | **v4.9.5 (VersionCode 138)** | Same-Day Signed Re-release | 🟢 **Active Support** |
| **Desktop Client (.EXE)** | `releases/windows` | **v4.7.3** | Next Maintenance Window | 🟢 **Active Support** |
| **FastAPI Core Engine** | `backend/` | **v4.9.5** | Continuous Live Hotfix | 🟢 **Active Support** |
| **Historical Releases** | Tags `< v4.6.0` | Legacy Builds | End-of-Life | 🔴 **Unsupported** |

> [!IMPORTANT]
> Institutional staff, department coordinators, placement officers, and student devices must keep their Android mobile application updated to **v4.9.5 (VersionCode 138) or newer** to receive active cryptographic protection, Android Keystore biometric unlock, Google Credential Manager (PKCE), live FCM push sync, direct HTTPS transport (`nandha-leetcode.duckdns.org`), and strict mentee-scoped governance.

---

## 🎯 Vulnerability Classification & Response SLA

We assess reported vulnerabilities according to the **Common Vulnerability Scoring System (CVSS v3.1)**:

| Severity Tier | CVSS Score Range | Examples | Response & Acknowledgment | Remediation Hotfix SLA |
| :---: | :---: | :--- | :---: | :---: |
| 🔴 **Critical (P0)** | `9.0 – 10.0` | Remote Code Execution (RCE), Authentication Bypass, SQL Injection, Unauthenticated Student Database Dump | **< 2 Hours** | **< 12 Hours** |
| 🟠 **High (P1)** | `7.0 – 8.9` | Privilege Escalation (Student -> HOD), IDOR affecting student personal records, RLS Bypass, SSRF | **< 6 Hours** | **< 24 Hours** |
| 🟡 **Medium (P2)** | `4.0 – 6.9` | Sensitive Header Exposure, Localized Rate-Limit Bypasses, CSRF on non-critical endpoints, Information Leakage | **< 12 Hours** | **< 48 Hours** |
| 🟢 **Low (P3)** | `0.1 – 3.9` | Minor information disclosure, missing verbose security banners, UI clickjacking without demonstrated impact | **< 24 Hours** | Next Sprint Release |

---

## 📬 Reporting a Vulnerability (Coordinated Disclosure)

If you discover a potential vulnerability within the Nandha LeetCode Tracker platform, **please do not publish or disclose it publicly** (e.g., via GitHub Issues, public Discord channels, or social media).

### 🛡️ Private Reporting Channels:
1. **GitHub Private Security Advisory:**  
   Navigate to the repository's **[Security Tab > Report a Vulnerability](https://github.com/nanthishvaran17/Leetcodeurl-s/security/advisories/new)** to submit a private, encrypted advisory directly to the core developers.
2. **Direct Security Contact:**  
   Send an encrypted email directly to the Institutional Platform Maintainer:  
   📧 **`nanthishvaran17@gmail.com`** or **`security@nandhaengg.org`**  
   *Subject line:* `[SECURITY REPORT] Potential Vulnerability in Nandha LeetCode Tracker`

### 📝 What to Include in Your Report:
To help us triage and remediate the issue rapidly, please provide:
* **Description:** A detailed explanation of the vulnerability and its potential risk.
* **Component Affected:** Target API endpoint, Web URL route, Android APK activity, or backend module.
* **Reproduction Steps:** Step-by-step instructions or cURL commands to reproduce the behavior.
* **Proof-of-Concept:** Screenshots, HTTP request/response transcripts, or sanitized PoC scripts.
* **Suggested Fix / Remediation:** If you have insights into remediation (e.g. input sanitization, policy constraint), feel free to include it.

> [!CAUTION]
> Under no circumstances should you extract, download, modify, or retain sensitive student PII, institutional passwords, internal API keys, or grading rubrics during your security research.

---

## 🔬 Scope & Permitted Security Research

### ✅ In-Scope Assets
* Production API endpoints hosted under `https://nandha-leetcode.duckdns.org/api/` (node IP `http://13.53.231.6`)
* Client application single-page interface: `https://nandha-leetcode.duckdns.org` (`http://13.53.231.6` node)
* Android application codebase and native plugins (`org.nandhaengg.leetcodesync`)
* Session management, JWT verification, and FIDO2 passkey flows
* Sunday Contest report verification and authenticated universal sharing tokens

### ❌ Out-of-Scope (Strictly Prohibited)
* Denial of Service (DoS / DDoS) attacks aimed at degrading availability for students or faculty
* Physical attacks against institutional infrastructure or college laboratory workstations
* Social engineering, phishing, or vishing targeting college staff, HODs, or students
* Spamming automated emails or WhatsApp SMS notifications
* Direct attacks against third-party upstream platforms (e.g., LeetCode GraphQL APIs, Firebase, Cloudflare, DuckDNS)

---

## 🏛️ Student PII & Academic Data Compliance

The Nandha LeetCode Tracker platform is engineered to comply with institutional academic governance, FERPA privacy standards, and the **Digital Personal Data Protection (DPDP) Act**:

* **Minimal Data Principle:** The system stores only academic-relevant identifiers (Register Number, Name, Department, Year, LeetCode Public Handle, and Contest Performance).
* **Cryptographic Salt & Hash:** Student and faculty passwords are encrypted using per-user salted **bcrypt** hashing (`rounds=10`). Plaintext passwords never enter the persistence layer.
* **Session Bound Security:** Ephemeral JWT access tokens have strict expiration policies. Refresh tokens are bound to device footprints and can be revoked globally by administrators with a single tap.
* **Audit Trail Immutability:** All administrative actions (student roster imports, mark adjustments, contest overrides) generate immutable audit logs recorded with timestamps and operator credentials.

---

## 🏆 Security Hall of Fame & Acknowledgements

We deeply appreciate and value security researchers and institutional students who dedicate their time to discovering and reporting vulnerabilities responsibly.

Researchers who submit valid, actionable, and previously unknown vulnerabilities will receive:
* Official written commendation and Certificate of Appreciation from the **Department of Computer Science & Engineering, Nandha Engineering College (Autonomous)**.
* Permanent attribution in our **Institutional Security Hall of Fame**.
* Formal recommendation letter for career development and cybersecurity credentials upon request.

---

> [!NOTE]
> *Nandha Engineering College (Autonomous) reserves the right to amend this Security Policy at any time. All updates are committed directly to this repository.*  
> **Last Verified & Audited:** December 25, 2026 • Platform Version 4.9.5 (Build 138)
