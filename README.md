<div align="center">

<a href="https://nandha-leetcode.duckdns.org"><img src="docs/assets/hero_v12.svg" alt="Nandha Engineering College — Nandha LeetCode Tracker · Autonomous Contest Intelligence · Forensic Verification · Code Similarity Audit · Faculty Mentorship" width="100%" /></a>

<br/>

<p align="center"><a href="https://nandha-leetcode.duckdns.org"><img src="docs/assets/btn_portal_v9.svg" alt="Open Live Portal" width="212" /></a>&nbsp;<a href="https://github.com/nanthishvaran17/Leetcodeurl-s/tree/main/releases/android"><img src="docs/assets/btn_apk_v9.svg" alt="Android APK v4.9.5 (Build 139)" width="212" /></a>&nbsp;<a href="https://github.com/nanthishvaran17/Leetcodeurl-s/releases/latest"><img src="docs/assets/btn_release_v9.svg" alt="Release v4.9.5 (Build 139)" width="212" /></a>&nbsp;<a href="#level-1-to-level-4-verification-matrix"><img src="docs/assets/btn_matrix_v9.svg" alt="Verification Matrix" width="212" /></a></p>

<p align="center"><a href="https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/SECURITY.md"><img src="docs/assets/badges/pill_security_v5.svg" alt="Zero-Trust Security" /></a> <a href="https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/LICENSE"><img src="docs/assets/badges/pill_license_v5.svg" alt="MIT License" /></a> <img src="docs/assets/badges/pill_python_v5.svg" alt="Python 3.12+" /> <img src="docs/assets/badges/pill_fastapi_v5.svg" alt="FastAPI ASGI" /> <img src="docs/assets/badges/pill_react_v5.svg" alt="React 18 · TS" /> <img src="docs/assets/badges/pill_capacitor_v5.svg" alt="Capacitor 7 · SDK 36" /> <a href="#quick-start--local-development"><img src="docs/assets/badges/pill_quickstart_v5.svg" alt="Quick Start" /></a></p>

<p align="center"><sub><b>Portal:</b> <a href="https://nandha-leetcode.duckdns.org">nandha-leetcode.duckdns.org</a> &nbsp;·&nbsp; <b>Release:</b> v4.9.5 (Build 139 · 16.05 MB) &nbsp;·&nbsp; <b>Target:</b> Android SDK 36 &nbsp;·&nbsp; <b>Scale:</b> 1,500+ Students</sub></p>

</div>

---

## Executive Overview

**Nandha LeetCode Tracker** is an institutional competitive-programming analytics, contest forensics, and automated mentorship platform engineered for **Nandha Engineering College (Autonomous)**.

Serving **1,500+ active students** across 8+ engineering departments, it replaces manual spreadsheets with a deterministic, tamper-evident verification pipeline. The platform ingests live LeetCode telemetry, audits Weekly & Biweekly contest submissions strictly against official windows, seals historical snapshots with SHA-256 hashes, and powers role-scoped workflows for **Faculty Mentors, HODs, Placement Cells, and College Leadership**.

> [!NOTE]
> **Hybrid Database & Runtime Resilience (`v4.9.5`)**:  
> • **Local Development**: Zero-config **SQLite (WAL mode)** out of the box.  
> • **Production Deployment**: **PostgreSQL 16** / hardened **SQLite WAL** with `QueuePool` LIFO recycling, automatic exhausted-pool recovery, `SessionLocal` leak-prevention AST verification, and immutable DB snapshot triggers (`trg_prevent_snapshot_mutation`).

---

## What's New in `v4.9.5` (Build `139`)

| Upgrade Area | Key Improvements |
|:---|:---|
| **Contest Similarity Mobile & Hero Polish** | Crisp responsive KPI cards, zero-truncation mobile layout (`360px` / `390px`), single-line `CONTEST SIMILARITY AUDIT` command banner, and chronological missing-code backfill with Pass 2 cooldown recovery (`auto_code_sync_service.py`). |
| **Placement & HR Candidate Finder** | Streamlined 5-tab filter workspace (`Academic`, `Identity`, `Coding Metrics`, `Contest Stats`, `Results & Sort`), balanced 2×5 grid, aligned `S.No` + `168px` locked `Student` column with `tabular-nums` spacing, full 13-column desktop fit, and duplicate-safe `lc_submissions` sync. |
| **Data Issues Year Filter & Excel Export** | Highlighted active Year pills (`bg-emerald-600`) in [StudentDataIssuesPage.tsx](frontend/src/pages/StudentDataIssuesPage.tsx) and left-aligned `Student Name`, `LeetCode Username`, and `LeetCode Profile URL` columns in Excel downloads (`data_issues.py`). |
| **Biweekly & Weekly Contest Engine** | Full tracking for **Weekly Contests** (Sunday 08:00–09:30 AM IST) and **Biweekly Contests** (Saturday 20:00–21:30 PM IST, dynamically discovered via LeetCode GraphQL metadata) with Cloudflare-proof scanning & post-window virtual solver detection. |
| **Self-Healing API & Watchdog** | Global Axios coercion of FastAPI `422` validation arrays eliminating React Error #31 crashes, `command_center` pagination up to `page_size=500`, `Promise.allSettled` allocation loading, and DNS-aware `LEETCODE_API` watchdog alerts. |
| **Unified Network & Mobile Sync** | Standardized direct HTTPS endpoint (`https://nandha-leetcode.duckdns.org`, eliminating 301 CORS issues) across Web, FastAPI, Capacitor 7 WebView, and signed `v4.9.5` Android APK (`Build 139`, `16.05 MB`, SHA-256 `606C3EE0...`). |

---

## The Collegiate Problem & Architecture

### Why Standard Scrapers Fail Institutions
* **Rate-Limiting & Cloudflare Blocks**: Uncoordinated scrapers hit 403/429 walls and stall cohort refreshes.
* **Virtual Contest Falsification**: Naive rank checks miscount post-contest virtual solves as official weekly participation.
* **The "Zero Solves" Hazard**: Transient network timeouts overwrite verified student progress with `0`.
* **Mentorship Blind Spots**: Faculty lack early-warning signals for streak drops, disengagement, and unallocated mentees.
* **Cross-Department Privacy Boundaries**: Faculty and HODs require strict cohort-level RBAC isolation.

### System Architecture & Data Flow

<div align="center">
  <img src="docs/assets/arch_3d_pro_v6.svg" alt="Nandha LeetCode Tracker — Synchronized 3D Telemetry Architecture with Mobile & Production Pop-Ups" width="100%" />
</div>

---

## Level 1 to Level 4 Verification Matrix

| Level | Technical Check | Verification Mechanism | Institutional Guarantee |
|:---:|:---|:---|:---|
| **Level 1** | **Profile Reachability** | Public GraphQL user profile probe | Confirms the registered LeetCode handle exists and is public. |
| **Level 2** | **Contest Attendance** | `userContestRankingHistory` query | Verifies official registration and attendance in the contest. |
| **Level 3** | **Accepted Solves Audit** | Problem slug & `Accepted` check | Confirms `Accepted` status on target Q1–Q4 problem IDs. |
| **Level 4A** | **Window Timestamp Audit** | Boundary check against contest window | Disqualifies solves outside live windows (Weekly Sunday 08:00–09:30 AM IST; Biweekly Saturday 20:00–21:30 PM IST). |
| **Level 4B** | **Submission ID Verification** | Live submission log matching | Separates live contest solves from retroactive virtual backfills. |
| **Level 4C** | **Snapshot Immutability** | **SHA-256 Hashing** + DB triggers | Seals snapshots via `trg_prevent_snapshot_mutation` to block tampering. |

> [!TIP]
> Digital student certificates embed **HMAC-SHA256 verification tokens** and QR codes linked to [`CertificateVerificationPage.tsx`](frontend/src/pages/CertificateVerificationPage.tsx).

---

## Weekly, Biweekly & Nightly Cloud Automation

| Automated Pipeline | Schedule (IST) | Execution Scope |
|:---|:---|:---|
| **LeetCode Weekly Contest** | Every Sunday, 08:00 AM – 09:30 AM IST | T-15m Warmup · Live Observation · T+90m Forensic Audit · T+135m Dispatch |
| **Post-9:30 AM Virtual Solver Audit** | After Sunday 09:30 AM IST Lock | Flags genuine post-window virtual practice separate from official participation (`/api/contests/post-930-solvers`) |
| **LeetCode Biweekly Contest** | Alternate Saturdays, 08:00 PM – 09:30 PM IST | Dynamically resolved timestamps & standings via GraphQL + REST artifact reconciliation |
| **Daily Full Roster & Contest Sync** | Daily 02:00 AM IST (`20:30 UTC`) | GitHub Actions Cloud Cron + `POST /api/cron/daily-full-sync` refreshes all student stats, badges, and contest standings |

---

## Live Production Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <b>Weekly Contest Intelligence Tracker</b><br/>
      <sub>Real-time Weekly Contest 533 KPIs, department attendance &amp; forensic audit</sub><br/><br/>
      <img src="docs/assets/screenshots/snap_01_weekly_tracker.png" alt="Weekly Contest Intelligence Tracker" width="100%" />
    </td>
    <td width="50%" align="center">
      <b>360° DSA Competency &amp; Forensic Profile</b><br/>
      <sub>Topic skill radar, live contest arena &amp; competency breakdown</sub><br/><br/>
      <img src="docs/assets/screenshots/snap_02_radar_profile.png" alt="360 Student Forensic Profile" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <b>Head-to-Head Compare Arena</b><br/>
      <sub>Direct student-to-student &amp; cohort benchmarking</sub><br/><br/>
      <img src="docs/assets/screenshots/snap_03_compare_arena.png" alt="Head-to-Head Compare Arena" width="100%" />
    </td>
    <td width="50%" align="center">
      <b>Placement &amp; HR Candidate Finder</b><br/>
      <sub>Filter by rating, global rank, difficulty mastery &amp; cutoff</sub><br/><br/>
      <img src="docs/assets/screenshots/snap_04_hr_candidate_finder.png" alt="Placement HR Candidate Finder" width="100%" />
    </td>
  </tr>
</table>

---

## Core Platform Capabilities

<table>
  <tr>
    <td width="50%" valign="top">

### Governance & Departmental Command
* **Management Oversight Hub**: Multi-college governance across Nandha Engineering College (NEC) and Nandha College of Technology (NCT).
* **HOD Command Center**: Cohort isolation across core departments (CSE, IT, ECE, EEE, AIDS, AIML, CSE-CS, CSE-IoT), 1:20 mentee balancing, and allocation controls.
* **Role Access Control Matrix**: Per-role page visibility across 10 institutional roles with instant WebSocket cache sync.
* **Staff Directory & Recycle Bin**: Lifecycle management, temp password email dispatch, session revocation, and soft-delete restore.

    </td>
    <td width="50%" valign="top">

### Analytics, Forensics & Placement
* **Head-to-Head Compare Arena**: Student-to-student and cohort-to-cohort benchmarking with unified mobile cards, matte graphite comparison bars, global rank, and DSA topic proficiency.
* **HR Candidate Finder**: 5-tab placement filter studio by rating, global rank, Easy/Medium/Hard mastery, 12th cutoff, compact aligned table, and Excel export.
* **Growth Intelligence & Time Machine**: Custom-window solve velocity deltas (`Today`, `7d`, `30d`, `All-Time`) and historical snapshot explorer.
* **Contest Integrity & Code Similarity**: Timestamp boundary auditing, post-9:30 AM solver detection, Q1–Q4 cluster similarity inspection, and zero-fallback verification.

    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">

### Mentoring, Messaging & Reporting
* **Faculty Action Center**: 4-tier intervention workflow with WhatsApp nudges and automated daily/weekly briefings.
* **Real-Time Institutional Messaging**: Direct role-aware chat with WebSocket `DELIVERED` / `READ` receipts and Firebase FCM push alerts.
* **15-Sheet Excel & PDF Suite**: SHA-256 sealed weekly contest workbooks, management summary PDFs, and `?openApproval=1` dispatch approval links.
* **Accreditation Studio**: Automated quantitative evidence for **NAAC Criteria 2 & 5** and **NBA CIE** audits.

    </td>
    <td width="50%" valign="top">

### Security, Telemetry & Clients
* **Google Password Manager & Passkeys**: Native Android Credential Manager (`androidx.credentials`), Digital Asset Links (`/.well-known/assetlinks.json`), Keystore Biometrics, WebAuthn Passkeys, and TOTP 2FA.
* **Emergency Watchdog & Self-Healing**: Real-time `QueuePool` recovery, automated email/1-click incident remediation (`13.53.231.6`), offline-DNS false-positive suppression, and zero-null session audit logs (`AuditLogPage.tsx`).
* **Matte Graphite UI & Performance**: Sub-300ms RAM-cached gateway responses, route prefetching, *What's New* spotlight tour, and mobile-first legal compliance (`LegalDocumentLayout.tsx`).
* **Multi-Platform Clients**: Configured for direct HTTPS (`https://nandha-leetcode.duckdns.org`) across React 18 Web PWA, Capacitor 7 Signed Android APK (`v4.9.5`, Build `139`, Target SDK 36), and Electron Windows Desktop app.

    </td>
  </tr>
</table>

---

## Evidence-First Integrity Protocol

External API failures and private profiles are classified deterministically so missing data is never misreported as zero:

| Platform State | Semantic Meaning | System Handling |
|:---|:---|:---|
| `UNKNOWN` | $\neq 0$ | Flagged as pending verification rather than zeroed out. |
| `PRIVATE_PROFILE` | $\neq 0$ | Flagged for mentor follow-up to restore public LeetCode visibility. |
| `FETCH_FAILED` | $\neq \text{ABSENT}$ | Isolated as transient network fault and queued for exponential backoff retry. |
| `UNAVAILABLE` | $\neq \text{NOT ATTENDED}$ | Awaits official LeetCode contest ranking finalization. |

---

## Production Technology Stack

| Layer | Technologies |
|:---|:---|
| **Frontend & Clients** | React 18, TypeScript 5, Vite 5, Tailwind CSS, Recharts, Framer Motion, Capacitor 7 (Android), Electron 44 (Desktop) |
| **Backend Core** | FastAPI (Pure ASGI Gateway), Python 3.12+, SQLAlchemy 2.0 ORM, APScheduler, Pydantic v2, `orjson` |
| **Storage & Cache** | PostgreSQL 16 (Production) / SQLite WAL (Local Dev), Pre-Gzipped RAM Response Cache, WebSocket Sync |
| **Notifications & Auth** | Google Apps Script Email Relay + SMTP/Brevo Failover, Firebase FCM & Firestore, WebAuthn Passkeys & Android Keystore |
| **Exports & Infrastructure** | OpenPyXL (15-Sheet Workbooks), ReportLab (HMAC PDFs), Docker Compose, Nginx SSL, GitHub Actions |

> Dependencies are pinned in [`requirements.txt`](requirements.txt) and [`frontend/package.json`](frontend/package.json).

---

## Quick Start & Local Development

### Prerequisites
* **Python** 3.10+ · **Node.js** 18+ · **Git**

### 1. Clone & Configure
```bash
git clone https://github.com/nanthishvaran17/Leetcodeurl-s.git
cd Leetcodeurl-s
cp .env.example .env
```
*(Uses `DATABASE_URL=sqlite:///./data/leetcode_tracker.db` out of the box. Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` in `.env`.)*

### 2. Start Backend & Frontend
```bash
# Terminal 1 — Backend API (http://127.0.0.1:8000/docs)
python -m venv venv
venv\Scripts\activate        # Linux/macOS: source venv/bin/activate
pip install -r requirements.txt
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload

# Terminal 2 — Frontend Dev Server (http://localhost:5173)
cd frontend
npm install
npm run dev
```

*(Optional)* Deploy or update on production (`13.53.231.6`) or launch the Docker stack:
```bash
# Production EC2 / Ubuntu auto-update
cd /var/www/leetcode-tracker && git pull origin main && bash scripts/deploy_update.sh

# Or Docker Compose stack
docker compose up --build -d
```

---

## Testing & Build Verification

```bash
# Backend test suites (DB pool resilience, watchdog DNS, badge sync, imports, parity)
python -m pytest backend/tests/ tests/ -v

# Frontend production bundle, signed Android APK & Play Store AAB (Capacitor 7)
cd frontend
npm run build
npm run build:apk
cd android && .\gradlew.bat bundleRelease   # Generates app-release.aab for Google Play Console
```

---

## Data Privacy, Security & Ethics

* **Public Telemetry Only**: Queries only public LeetCode GraphQL endpoints — student LeetCode credentials or session cookies are never collected.
* **Bounded Request Pacing**: Outbound requests use `asyncio.Semaphore(8)` with exponential backoff to avoid upstream strain.
* **Strict RBAC & Auditability**: Student contact data and WhatsApp alerts are scoped to assigned Faculty Mentors and HODs, aligned with **DPDP Act 2023** principles.

---

## Institutional Governance, Documentation & Credits

### Engineering & Academic Leadership
* **Mr. S. Nanthish** ([@nanthishvaran17](https://github.com/nanthishvaran17)) — *Chief Systems Architect & Lead Full-Stack / Mobile Release Engineer*
* **IVision-creator & Student Engineering Cell** — *Contributors, QA & UI verification*
* **Nandha Engineering College (Autonomous)**, Erode, Tamil Nadu — *Dr. S. Prabhu (HOD — CSE CS & IoT), M. Santhosh Kumar (Asst. Prof. / Placement Coordinator), and CIE Cell*

### Repository Documents

| Document | Purpose | Link |
|:---|:---|:---|
| **Changelog** | Release Notes (`v4.9.5` / Build `139`) & Version History | [CHANGELOG.md](CHANGELOG.md) |
| **Android Archive** | Signed APK (`Build 139`) & Play Store AAB Checksums & Notes | [releases/android/README.md](releases/android/README.md) |
| **Security Policy** | Zero-Trust SLAs & Vulnerability Reporting | [SECURITY.md](SECURITY.md) |
| **Contributing** | Development Setup & Pull Request Guidelines | [CONTRIBUTING.md](CONTRIBUTING.md) |
| **Code of Conduct** | Community Covenant v2.1 | [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) |
| **Support** | Help Desk & Contact Channels | [SUPPORT.md](SUPPORT.md) |
| **Citation** | Academic Citation Metadata | [CITATION.cff](CITATION.cff) |
| **License** | MIT Open-Source License | [LICENSE](LICENSE) |

---

## Frequently Asked Questions

<details>
<summary><b>How does the Sunday & Biweekly Contest Engine prevent attendance fraud?</b></summary>

Every submission timestamp is validated against the dynamically resolved official contest window (`Level 4A`) and matched to live submission IDs (`Level 4B`), filtering out post-contest virtual attempts before sealing weekly snapshots with SHA-256 hashes and PostgreSQL immutability triggers (`Level 4C`).
</details>

<details>
<summary><b>Can other institutions deploy this platform?</b></summary>

Yes. Under the MIT License, any institution can configure departments, roles, and campuses using SQLite for single-node setups or PostgreSQL 16 + Docker Compose in production.
</details>

<details>
<summary><b>Where can I download the Android APK, Windows Installer, or open the Live Portal?</b></summary>

* **Live HTTPS Portal**: [https://nandha-leetcode.duckdns.org](https://nandha-leetcode.duckdns.org) &nbsp;|&nbsp; **Server Node**: `13.53.231.6`
* **Android APK & Play Store AAB (`v4.9.5`, Build `139`)**: [releases/android/](releases/android/) · [nandha-leetcode.apk](releases/android/nandha-leetcode.apk) · [GitHub Releases](https://github.com/nanthishvaran17/Leetcodeurl-s/releases)
* **Privacy Policy & Account Deletion**: [https://nandha-leetcode.duckdns.org/privacy](https://nandha-leetcode.duckdns.org/privacy) · [Terms of Service](https://nandha-leetcode.duckdns.org/terms)
* **Windows Installer (`v4.7.3`)**: [Nandha_LeetCode_Intelligence_v4.7.3_Setup.exe](https://github.com/nanthishvaran17/Leetcodeurl-s/releases/download/v4.7.3/Nandha_LeetCode_Intelligence_v4.7.3_Setup.exe)
</details>

---

<div align="center">

If this platform helps your college, coding club, or engineering team, consider giving the repository a **Star** — and share your campus setup in [GitHub Discussions](https://github.com/nanthishvaran17/Leetcodeurl-s/discussions).

</div>
