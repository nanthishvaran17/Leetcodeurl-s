<div align="center">

<a href="https://nandha-leetcode.duckdns.org"><img src="docs/assets/nec_crest_pair.svg" alt="Nandha Engineering College (Autonomous) — 25 Years Crest" width="144" /></a>

<h1>Nandha LeetCode Tracker</h1>

<p><strong>Institutional LeetCode contest verification, AST code similarity forensics, and role-scoped faculty mentorship.</strong><br/><sub>Nandha Engineering College (Autonomous), Erode &nbsp;·&nbsp; NAAC 'A+' Grade &nbsp;·&nbsp; AICTE Approved &nbsp;·&nbsp; Anna University Affiliated</sub></p>

<p>
  <a href="https://nandha-leetcode.duckdns.org"><strong>Live Portal</strong></a>
  &nbsp;·&nbsp;
  <a href="releases/android/nandha-leetcode.apk"><strong>Android APK (v4.9.5 · Build 139)</strong></a>
  &nbsp;·&nbsp;
  <a href="CHANGELOG.md"><strong>Changelog</strong></a>
  &nbsp;·&nbsp;
  <a href="#verification--data-integrity"><strong>Verification Matrix</strong></a>
  &nbsp;·&nbsp;
  <a href="#quick-start"><strong>Quick Start</strong></a>
  &nbsp;·&nbsp;
  <a href="SECURITY.md"><strong>Security</strong></a>
</p>

<p>
  <a href="CHANGELOG.md"><img src="docs/assets/badges/badge_release.svg" alt="Release v4.9.5 (Build 139)" /></a>
  <a href="releases/android/"><img src="docs/assets/badges/badge_apk.svg" alt="Android APK 16.05 MB SDK 36" /></a>
  <img src="docs/assets/badges/badge_scale.svg" alt="1,500+ Active Students" />
  <img src="docs/assets/badges/badge_stack.svg" alt="FastAPI React 18 TypeScript" />
  <a href="SECURITY.md"><img src="docs/assets/badges/badge_security.svg" alt="Zero-Trust RBAC" /></a>
  <a href="LICENSE"><img src="docs/assets/badges/badge_license.svg" alt="MIT License" /></a>
</p>

<br/>

<a href="https://nandha-leetcode.duckdns.org"><img src="docs/assets/platform_hero.png" alt="Nandha LeetCode Tracker — Executive Analytics Command Center" width="100%" /></a>

</div>

---

## Overview

**Nandha LeetCode Tracker** is an institutional competitive-programming platform built for **Nandha Engineering College (Autonomous)**, serving **1,500+ active students** across 8+ departments.

Instead of manual spreadsheets or brittle scrapers, it verifies Weekly and Biweekly LeetCode contest participation directly against official contest windows, flags copied Q1–Q4 code submissions side-by-side, seals historical snapshots with SHA-256 hashes, and scopes mentorship workflows for **Faculty Mentors, HODs, Placement Officers, and Administrators**.

> [!NOTE]
> Runs out of the box on **SQLite (WAL mode)** for local development and **PostgreSQL 16** in production with `QueuePool` recovery and immutable DB snapshot triggers (`trg_prevent_snapshot_mutation`).

---

## Platform Capabilities

| Area | Capabilities |
|:---|:---|
| **Contests & Forensics** | Live tracking for **Weekly** (Sun 08:00–09:30 IST) and **Biweekly** (Sat 20:00–21:30 IST) contests, post-9:30 AM virtual solver detection, and Level 1–4 window auditing. |
| **Code Similarity Audit** | Repeated & renamed-variable Q1–Q4 solution clustering ([CodeSimilarityPage](frontend/src/pages/CodeSimilarityPage.tsx)), side-by-side code comparison, viva review notes, and Excel/PDF evidence dossiers. |
| **Mentoring & Governance** | Multi-college oversight (NEC & NCT), HOD cohort isolation (`CSE`, `IT`, `ECE`, `EEE`, `AIDS`, `AIML`, `CSE-CS`, `CSE-IoT`), 1:20 mentee balancing, and 10-role RBAC matrix. |
| **Analytics & Placement** | Head-to-Head Compare Arena, 5-tab HR Candidate Finder (rating, global rank, difficulty mastery, 12th cutoff), Growth Time Machine (`Today` / `7d` / `30d`), and NAAC/NBA evidence exports. |
| **Reporting & Messaging** | 15-sheet SHA-256 sealed Excel workbooks, HMAC-signed PDF verification certificates ([CertificateVerificationPage](frontend/src/pages/CertificateVerificationPage.tsx)), role-aware chat, and Firebase FCM push alerts. |
| **Security & Clients** | Android Credential Manager (`androidx.credentials`), WebAuthn Passkeys, TOTP 2FA, queue-pool watchdog recovery, React 18 Web PWA, Signed Android APK (`SDK 36`), and Windows Desktop app. |

---

## Product Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <b>Weekly Contest Intelligence Tracker</b><br/>
      <sub>Live contest KPIs, branch attendance &amp; forensic audit matrix</sub><br/><br/>
      <img src="docs/assets/screenshots/snap_01_weekly_tracker.png" alt="Weekly Contest Intelligence Tracker" width="100%" />
    </td>
    <td width="50%" align="center">
      <b>360° Student Competency Profile</b><br/>
      <sub>Verified DSA topic radar, contest arena &amp; submission history</sub><br/><br/>
      <img src="docs/assets/screenshots/snap_02_radar_profile.png" alt="360 Student Forensic Profile" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <b>Head-to-Head Compare Arena</b><br/>
      <sub>Peer-to-peer &amp; cohort benchmarking across topics and ranks</sub><br/><br/>
      <img src="docs/assets/screenshots/snap_03_compare_arena.png" alt="Head-to-Head Compare Arena" width="100%" />
    </td>
    <td width="50%" align="center">
      <b>Placement &amp; HR Candidate Finder</b><br/>
      <sub>Multi-criteria shortlisting by rating, rank, solved tiers &amp; cutoff</sub><br/><br/>
      <img src="docs/assets/screenshots/snap_04_hr_candidate_finder.png" alt="Placement HR Candidate Finder" width="100%" />
    </td>
  </tr>
</table>

---

## Architecture

<div align="center">
  <img src="docs/assets/arch_3d_pro_v6.svg" alt="Nandha LeetCode Tracker — Telemetry & Deployment Architecture" width="100%" />
</div>

---

## Verification & Data Integrity

Every student submission is audited through four progressive checks and never zeroed out on transient network errors:

| Stage | Check | Outcome |
|:---:|:---|:---|
| **Level 1** | Profile Reachability | Confirms registered LeetCode username exists and is public. |
| **Level 2** | Contest Registration | Queries `userContestRankingHistory` for official contest attendance. |
| **Level 3** | Problem Acceptance | Verifies `Accepted` status across contest problems Q1–Q4. |
| **Level 4A** | Timestamp Window Audit | Accepts only submissions within live contest bounds (`Sun 08:00–09:30` / `Sat 20:00–21:30` IST). |
| **Level 4B** | Virtual Solver Separation | Routes post-window submissions to virtual practice telemetry (`/api/contests/post-930-solvers`). |
| **Level 4C** | Snapshot Sealing | Seals records with SHA-256 hashes and PostgreSQL/SQLite immutability triggers. |

<details>
<summary><b>Status Classification &amp; Cloud Automation Schedule (IST)</b></summary>

#### Evidence-First Failure Classification
| State | Meaning | Handling |
|:---|:---|:---|
| `UNKNOWN` | ≠ 0 | Pending verification rather than overwritten with zero. |
| `PRIVATE_PROFILE` | ≠ 0 | Flagged for mentor follow-up to make profile public. |
| `FETCH_FAILED` | ≠ Absent | Queued for exponential backoff retry. |
| `UNAVAILABLE` | ≠ Not Attended | Awaits official LeetCode ranking finalization. |

#### Scheduled Pipelines
| Pipeline | Schedule (IST) | Scope |
|:---|:---|:---|
| **Weekly Contest Autopilot** | Sundays, 08:00–09:30 | Warmup, live tracking, T+90m audit, and T+135m report dispatch |
| **Post-9:30 AM Audit** | Sundays after 09:30 | Separates late virtual practice from official attendance |
| **Biweekly Contest Autopilot** | Alternate Saturdays, 20:00–21:30 | Dynamic GraphQL contest discovery &amp; code sync |
| **Daily Roster Sync** | Daily, 02:00 (`20:30 UTC`) | GitHub Actions Cron (`POST /api/cron/daily-full-sync`) |

</details>

---

## Tech Stack

| Layer | Technologies |
|:---|:---|
| **Frontend & Mobile** | React 18, TypeScript, Vite, Tailwind CSS, TanStack Query, Recharts, Framer Motion, Capacitor 7 (Android), Electron |
| **Backend** | FastAPI, Python 3.11+, SQLAlchemy 2.0, APScheduler, Pydantic v2, `orjson` |
| **Database & Realtime** | PostgreSQL 16 (Production) / SQLite WAL (Local Dev), RAM Response Cache, WebSockets |
| **Auth & Notifications** | JWT + WebAuthn Passkeys + TOTP 2FA, Android Credential Manager, Firebase FCM &amp; Firestore, Email Relay |
| **Exports & Infra** | OpenPyXL (15-Sheet XLSX), ReportLab (HMAC PDF), Docker Compose, Nginx, GitHub Actions |

Dependencies are pinned in [`requirements.txt`](requirements.txt) and [`frontend/package.json`](frontend/package.json).

---

## Quick Start

### Prerequisites
Python 3.11+ · Node.js 18+ · Git

```bash
git clone https://github.com/nanthishvaran17/Leetcodeurl-s.git
cd Leetcodeurl-s
cp .env.example .env
```

Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` in `.env` (uses local SQLite `./data/leetcode_tracker.db` by default).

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

<details>
<summary><b>Testing, Android APK Build &amp; Production Deployment Commands</b></summary>

```bash
# Run backend test suite
python -m pytest backend/tests/ tests/ -v

# Build production web bundle & signed Android APK (Capacitor 7)
cd frontend
npm run build
npm run build:apk

# Build Play Store App Bundle (AAB)
cd android && .\gradlew.bat bundleRelease

# Production server update or Docker Compose
bash scripts/deploy_update.sh
docker compose up --build -d
```

</details>

---

## Releases & Documentation

| Resource | Details | Link |
|:---|:---|:---|
| **Live Web Portal** | Production HTTPS portal | [nandha-leetcode.duckdns.org](https://nandha-leetcode.duckdns.org) |
| **Android APK (`v4.9.5`)** | Signed `Build 139` (`16.05 MB`, SDK 36) | [releases/android/](releases/android/) · [nandha-leetcode.apk](releases/android/nandha-leetcode.apk) |
| **Changelog** | Version history &amp; Build 139 notes | [CHANGELOG.md](CHANGELOG.md) |
| **Security & Privacy** | Zero-trust SLAs, Privacy Policy &amp; Terms | [SECURITY.md](SECURITY.md) · [Privacy](https://nandha-leetcode.duckdns.org/privacy) · [Terms](https://nandha-leetcode.duckdns.org/terms) |
| **Governance & License** | Contributing, Code of Conduct, Support, Citation | [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · [SUPPORT.md](SUPPORT.md) · [CITATION.cff](CITATION.cff) · [LICENSE](LICENSE) |

---

## Credits & Privacy

* **Architecture & Lead Engineering:** **Mr. S. Nanthish** ([@nanthishvaran17](https://github.com/nanthishvaran17)) with **IVision-creator &amp; Student Engineering Cell**
* **Institution:** **Nandha Engineering College (Autonomous)**, Erode — Dept. of CSE (Cyber Security &amp; IoT), Placement Cell &amp; CIE Cell
* **Privacy:** Collects only public LeetCode telemetry (`asyncio.Semaphore(8)` paced); student LeetCode credentials are never stored.

<details>
<summary><b>FAQ — Frequently Asked Questions</b></summary>

* **How does contest verification prevent fake attendance?**  
  Submissions are checked against the live contest time window (`Level 4A`) and matched to live submission IDs (`Level 4B`) before sealing snapshots with SHA-256 hashes and DB immutability triggers (`Level 4C`).
* **Can other institutions self-host this?**  
  Yes — licensed under [MIT](LICENSE) with zero-config SQLite for local/small deployments and PostgreSQL 16 + Docker Compose for production.
* **Where are desktop and older mobile binaries?**  
  Check [GitHub Releases](https://github.com/nanthishvaran17/Leetcodeurl-s/releases) for Windows installers (`v4.7.3`) and signed Android APKs/AABs (`v4.9.5`).

</details>

---

<div align="center">

<p>Built with ❤️ by <b><a href="https://github.com/nanthishvaran17">Mr. S. Nanthish</a></b></p>
<sub>Nandha Engineering College (Autonomous), Erode &nbsp;·&nbsp; Open Source under <a href="LICENSE">MIT License</a></sub>

</div>
