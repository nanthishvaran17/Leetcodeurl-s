<div align="center">

<a href="https://nandha-leetcode.duckdns.org"><img src="docs/assets/hero_v11.svg" alt="Nandha Engineering College — Nandha LeetCode Tracker · Weekly Contest Intelligence · Forensic Verification · Faculty Mentorship" width="100%" /></a>

<br/>

<p align="center"><a href="https://nandha-leetcode.duckdns.org"><img src="docs/assets/btn_portal_v8.svg" alt="Open Live Portal" width="198" /></a>&nbsp;<a href="https://github.com/nanthishvaran17/Leetcodeurl-s/tree/main/releases/android"><img src="docs/assets/btn_apk_v8.svg" alt="Android APK v4.8.0" width="198" /></a>&nbsp;<a href="https://github.com/nanthishvaran17/Leetcodeurl-s/releases/latest"><img src="docs/assets/btn_release_v8.svg" alt="Release v4.8.0 (Build 127)" width="198" /></a>&nbsp;<a href="#level-1-to-level-4-verification-matrix"><img src="docs/assets/btn_matrix_v8.svg" alt="Verification Matrix" width="198" /></a></p>

<p align="center"><a href="https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/SECURITY.md"><img src="docs/assets/badges/pill_security_v4.svg" alt="Zero-Trust Security" /></a> <a href="https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/LICENSE"><img src="docs/assets/badges/pill_license_v4.svg" alt="MIT License" /></a> <img src="docs/assets/badges/pill_python_v4.svg" alt="Python 3.12+" /> <img src="docs/assets/badges/pill_fastapi_v4.svg" alt="FastAPI" /> <img src="docs/assets/badges/pill_react_v4.svg" alt="React 18 & TypeScript" /> <img src="docs/assets/badges/pill_capacitor_v4.svg" alt="Capacitor 7" /> <a href="#quick-start--local-development"><img src="docs/assets/badges/pill_quickstart_v4.svg" alt="Quick Start" /></a></p>

</div>

---

## Executive Overview

**Nandha LeetCode Tracker** is an institutional competitive-programming analytics, contest forensics, and automated mentorship engine engineered for **Nandha Engineering College (Autonomous)**.

Operating across **1,500+ active students** in 8+ engineering departments, the platform replaces manual spreadsheets with a deterministic, tamper-evident data pipeline. It ingests public LeetCode telemetry, verifies live contest solves against official contest windows, enforces database-level immutability triggers, and delivers actionable insights to Faculty Mentors, Heads of Departments (HODs), College Leadership, and Placement Recruiters.

> [!NOTE]
> **Database Architecture & Compatibility**:  
> • **Local Development**: Defaults to **SQLite (WAL mode)** for zero-config startup and rapid prototyping.  
> • **Production Deployment**: Runs on **PostgreSQL 16** with multi-worker connection pooling, row-level locks, and immutable snapshot triggers (`trg_prevent_snapshot_mutation`).

---

## The Collegiate Problem & Architecture

### Why Standard Scrapers Fail Institutions
* **Rate-Limiting & Scraping Failures**: Uncoordinated batch requests trigger Cloudflare challenge walls and IP blocks.
* **Virtual Contest Falsification**: Naive rank checks credit post-contest virtual solves as official weekly participation.
* **The "Zero Solves" Hazard**: Transient network timeouts overwrite verified student progress with `0`.
* **Mentorship Blind Spots**: Faculty lack early-warning signals for disengagement, streak drops, and absent cohorts.
* **Cross-Department Privacy Boundaries**: Faculty and HODs require strict cohort-level RBAC data isolation.

### System Architecture & Data Flow

<div align="center">
  <img src="docs/assets/arch_3d_flow_v1.svg" alt="Nandha LeetCode Tracker — 3D Live Telemetry Pipeline: GraphQL Fetch -> Semaphore(8) Ingestion -> Level 1-4 Forensic Audit -> PostgreSQL 16 + SHA-256 Sealing -> FastAPI & Multi-Client Delivery" width="100%" />
</div>

<details>
<summary><b>View Text Flowchart Diagram (Mermaid)</b></summary>

```mermaid
flowchart TD
    subgraph Ingestion ["Ingestion & Synchronization Layer"]
        LC["LeetCode Public GraphQL / REST API"]
        DYN["Controlled Concurrency Engine (Semaphore 8)"]
        RATE["Rate-Limiting & Request Pacing"]
        SCHED["APScheduler Daemons (Cron & Event)"]
        SCHED --> DYN --> RATE --> LC
    end

    subgraph Verification ["Forensic Verification Layer"]
        TIME["Boundary Timestamp Audit (Weekly / Biweekly)"]
        CLASS["Solver Classifier (Level 1 to Level 4)"]
        LC --> TIME --> CLASS
    end

    subgraph Storage ["Core Persistence Layer"]
        DB[("PostgreSQL 16 / SQLite WAL")]
        TRIG["Immutability Triggers (trg_prevent_snapshot_mutation)"]
        AUDIT["Tamper-Evident Audit Trail (SHA-256 Sealing)"]
        CLASS --> DB
        DB --- TRIG
        DB --- AUDIT
    end

    subgraph Services ["Application & Business Logic"]
        API["FastAPI Pure ASGI Gateway"]
        MGT["Executive Governance Service"]
        FAC["Faculty Action & Mentoring Service"]
        HOD["HOD Command Center Service"]
        REP["15-Sheet OpenPyXL Report Engine"]
        DB --> API
        API --> MGT & FAC & HOD & REP
    end

    subgraph Presentation ["Presentation & Client Delivery"]
        WEB["React 18 / Tailwind Web PWA"]
        APK["Capacitor 7 Native Android App"]
        KIOSK["4K Smart TV Kiosk Mode"]
        EXCEL["15-Sheet OpenPyXL Workbook & PDF"]
        WA["WhatsApp / FCM Push / Email Dispatch"]
        API --> WEB & APK & KIOSK
        REP --> EXCEL
        FAC --> WA
    end
```

</details>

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
> Digital student certificates issued by the platform embed **HMAC-SHA256 verification tokens** and QR codes linked to [`CertificateVerificationPage.tsx`](frontend/src/pages/CertificateVerificationPage.tsx).

---

## Weekly & Biweekly Contest Autopilot

| Contest Event | Official Window (IST) | Lifecycle Schedule |
|:---|:---|:---|
| **LeetCode Weekly Contest** | Every Sunday, 08:00 AM – 09:30 AM IST | T-15m Warmup · Live Observation · T+90m Forensic Audit · T+135m Dispatch |
| **LeetCode Biweekly Contest** | Alternate Saturdays, 08:00 PM – 09:30 PM IST | Dynamically resolved timestamps from official LeetCode GraphQL metadata |

---

## Live Production Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <b>Executive Analytics Command Center</b><br/>
      <sub>Real-time leaderboards, KPIs &amp; department completion tracking</sub><br/><br/>
      <img src="docs/assets/screenshots/snap_01_dashboard.png" alt="Executive Analytics Dashboard" width="100%" />
    </td>
    <td width="50%" align="center">
      <b>360° DSA Competency &amp; Forensic Profile</b><br/>
      <sub>Topic skill radar, digital student pass &amp; contest progression</sub><br/><br/>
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
* **HOD Command Center**: Cohort isolation across core departments (CSE, IT, ECE, EEE, AIDS, AIML, CSE-CS, CSE-IoT), 1:20 mentee capacity balancing, and allocation controls.
* **Role Access Control Matrix**: Per-role page visibility across 10 institutional roles with instant WebSocket cache sync.
* **Staff Directory & Recycle Bin**: Lifecycle management, temp password email dispatch, session revocation, and soft-delete restore.

    </td>
    <td width="50%" valign="top">

### Analytics, Forensics & Placement
* **Head-to-Head Compare Arena**: Student-to-student and cohort-to-cohort benchmarking across ratings, global rank, and difficulty tiers.
* **HR Candidate Finder**: Placement filter studio by rating, global rank, Easy/Medium/Hard mastery, 12th cutoff, and Excel export.
* **Growth Intelligence & Time Machine**: Custom-window solve velocity deltas (`Today`, `7d`, `30d`, `All-Time`) and historical snapshot explorer.
* **Contest Integrity & Code Replay**: Boundary timestamp auditing, similarity detection, and official contest submission replay.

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
* **Biometric App Lock & WebAuthn**: Native Android Keystore biometric unlock, browser Passkeys / Windows Hello, and TOTP 2FA.
* **Host Telemetry & Auto-Fix**: Live storage, RAM, swap, CPU monitoring, and DB-persisted HMAC repair controls.
* **Multi-Platform Clients**: React 18 Web PWA, Capacitor 7 Native Android APK (`v4.8.0`, Build 127), and Electron 44 Windows Desktop app.
* **Hall of Fame 4K Kiosk Mode**: Full-screen campus TV display with auto-rotating podiums and contest countdowns.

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

*(Optional)* Seed demo data or launch the full Docker stack:
```bash
python -m backend.scripts.seed_demo_data
docker compose up --build -d
```

---

## Testing & Build Verification

```bash
# Backend test suites
python -m pytest backend/tests/ tests/ -v

# Frontend production bundle & signed Android APK (Capacitor 7)
cd frontend
npm run build
npm run build:apk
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
| **Changelog** | Release Notes (`v4.8.0` / Build 127) & Version History | [CHANGELOG.md](CHANGELOG.md) |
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

* **Live Web Portal**: [https://nandha-leetcode.duckdns.org](https://nandha-leetcode.duckdns.org)
* **Android APK (`v4.8.0`, Build 127)**: [releases/android/nandha-leetcode.apk](releases/android/nandha-leetcode.apk) · [GitHub Releases](https://github.com/nanthishvaran17/Leetcodeurl-s/releases/latest)
* **Windows Installer (`v4.7.3`)**: [Nandha_LeetCode_Intelligence_v4.7.3_Setup.exe](https://github.com/nanthishvaran17/Leetcodeurl-s/releases/download/v4.7.3/Nandha_LeetCode_Intelligence_v4.7.3_Setup.exe)
</details>

---

<div align="center">

If this platform helps your college, coding club, or engineering team, consider giving the repository a **Star** — and share your campus setup in [GitHub Discussions](https://github.com/nanthishvaran17/Leetcodeurl-s/discussions).

</div>
