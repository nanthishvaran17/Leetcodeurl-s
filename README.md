<div align="center">

<img src="https://raw.githubusercontent.com/nanthishvaran17/Leetcodeurl-s/main/docs/assets/nec_25_years_logo.png" alt="Nandha Engineering College 25 Years" width="128" />

<br/><br/>

<a href="https://nandha-leetcode.duckdns.org">
  <img src="docs/assets/hero_header.svg" alt="Nandha LeetCode Tracker — Autonomous Institutional Contest Intelligence • Level 4 Forensic Verification • Student Mentorship Platform" width="100%" />
</a>

<br/>

<p align="center">
  <a href="https://nandha-leetcode.duckdns.org">
    <img alt="Live Platform" src="https://img.shields.io/badge/LIVE_PLATFORM-NANDHA--LEETCODE.DUCKDNS.ORG-10B981?style=for-the-badge&logo=googlechrome&logoColor=white" />
  </a>
  <a href="https://github.com/nanthishvaran17/Leetcodeurl-s/releases/latest">
    <img alt="Version 4.7.9" src="https://img.shields.io/badge/RELEASE-v4.7.9_(BUILD_126)-2563EB?style=for-the-badge&logo=github&logoColor=white" />
  </a>
  <a href="https://github.com/nanthishvaran17/Leetcodeurl-s/tree/main/releases/android">
    <img alt="Download Android APK" src="https://img.shields.io/badge/ANDROID_APK-DOWNLOAD_v4.7.9-F59E0B?style=for-the-badge&logo=android&logoColor=white" />
  </a>
</p>

<p align="center">
  <a href="https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/CODE_OF_CONDUCT.md">
    <img alt="Code of Conduct" src="https://img.shields.io/badge/Code_of_Conduct-v2.1-0D9488?style=flat-square&logo=readthedocs&logoColor=white" />
  </a>
  <a href="https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/CONTRIBUTING.md">
    <img alt="Contributing" src="https://img.shields.io/badge/PRs-Welcome-16A34A?style=flat-square&logo=git&logoColor=white" />
  </a>
  <a href="https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/SECURITY.md">
    <img alt="Security Zero-Trust" src="https://img.shields.io/badge/Security-Zero_Trust-DC2626?style=flat-square&logo=shield&logoColor=white" />
  </a>
  <a href="https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/LICENSE">
    <img alt="License MIT" src="https://img.shields.io/badge/License-MIT-4F46E5?style=flat-square&logo=opensourceinitiative&logoColor=white" />
  </a>
</p>

<p align="center">
  <img alt="Python 3.12+" src="https://img.shields.io/badge/Python-3.12%2B-3776AB?style=flat-square&logo=python&logoColor=white" />
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-0.115%2B-009688?style=flat-square&logo=fastapi&logoColor=white" />
  <img alt="React 18" src="https://img.shields.io/badge/React-18.3-20232A?style=flat-square&logo=react&logoColor=61DAFB" />
  <img alt="TypeScript 5" src="https://img.shields.io/badge/TypeScript-5.6-3178C6?style=flat-square&logo=typescript&logoColor=white" />
  <img alt="Database" src="https://img.shields.io/badge/SQLite_WAL_%7C_PostgreSQL-336791?style=flat-square&logo=postgresql&logoColor=white" />
  <img alt="Capacitor 7" src="https://img.shields.io/badge/Capacitor-7.0-119EFF?style=flat-square&logo=capacitor&logoColor=white" />
  <img alt="Android APK" src="https://img.shields.io/badge/Android-API_34%2B-3DDC84?style=flat-square&logo=android&logoColor=white" />
  <img alt="Vite 5" src="https://img.shields.io/badge/Vite-5.4-646CFF?style=flat-square&logo=vite&logoColor=white" />
  <img alt="Docker" src="https://img.shields.io/badge/Docker-Ready-2496ED?style=flat-square&logo=docker&logoColor=white" />
</p>

<img src="docs/assets/tagline_banner.svg" alt="Every contest tracked. Every solve verified. 1,500+ student engineering careers empowered." width="100%" />

<br/>

| 🌐 Live Production Portal | 📱 Mobile App (Android) | 🔍 Verification Engine | 🏗️ Architecture & Setup |
| :---: | :---: | :---: | :---: |
| [**nandha-leetcode.duckdns.org**](https://nandha-leetcode.duckdns.org) | [**Download APK v4.7.9**](https://github.com/nanthishvaran17/Leetcodeurl-s/tree/main/releases/android) | [**Level 1–4 Forensic Matrix**](#level-1-to-level-4-verification-matrix) | [**Quick Start Guide**](#quick-start--local-development) |

</div>

> [!IMPORTANT]
> ### 📢 What's New in Version 4.7.9 (Platform Release — December 20, 2026 | Build 126)
> - **📱 App-Wide Mobile Native Back, Chrome `popstate` Guards & Exit App Flow (`SundayReportApprovalModal.tsx`, `useEscapeKey.ts`, `App.tsx`, `AccountProfileSettings.tsx`, `ReportsPage.tsx`, `ReportPreview.tsx`, `FacultyActionCenter.tsx`, `HODCommandCenter.tsx`, `HRCandidateFinderPage.tsx`, `WeeklyContestPage.tsx`, `SystemHealthPage.tsx`)**: Fixed the root-mounted `SundayReportApprovalModal` `useEscapeKey` guard (`isOpen && !sending`), connected all page modals, bottom-sheet dropdowns, preview sheets, filter drawers, and mobile sub-tabs to the global LIFO `useEscapeKey` + `popstate` stack, added Chrome/PWA tab history sync, and restored clean 2-tap root `"Press back again to exit"` + Exit Confirmation modal behavior on Android.
> - **📊 Sunday Live Contest Report Accuracy & Matrix UI (`contest_performance_service.py`, `reports.py`, `ReportsPage.tsx`, `WeeklyContestPage.tsx`, `LeaderboardTable.tsx`, `FastStudentRow.tsx`)**: Fixed `SUNDAY_LIVE_CONTEST` metadata (`Weekly Contest 533`), prevented historical data leakage on `NOT_ATTENDED` rows, widened `Dept / Year` (`CSE(CS)`), upgraded Student Matrix toolbar/headers, and removed decorative UI dots.
> - **🔐 Biometric App Lock & Scheduler Approval Link (`auth.py`, `scheduler.py`, `notifications.py`, `SundayReportApprovalModal.tsx`)**: Repaired biometric device enrollment, prevented double App Lock on cold launch, added `?openApproval=1` email approval link auto-open with critical-category mute bypass, and built/signed Capacitor 7 APK `v4.7.9` (`versionCode 126`, `15.85 MB`).
>
> **Previous Highlights (v4.7.8 | Build 121–122):**
> - **🛡️ Role Page Access Control (`RoleAccessControlTab.tsx`, `role_access_registry.py`, `AuthProvider.tsx`, `Sidebar.tsx`, `MobileBottomNav.tsx`)**: Added per-role page access matrix controls for all 10 institutional roles with live WebSocket + no-cache enforcement.
> - **📊 Upgraded Student Analytics & Curved Pill Bottom Nav (`IndividualAnalyticsDashboard.tsx`, `MobileBottomNav.tsx`)**: Redesigned Difficulty Progression & Live Profile Summary charts and restored the signature `rounded-full` floating bottom island navigation bar.
>
> **Previous Highlights (v4.7.7 | Build 120):**
> - **🧑‍💼 Clean 3-Step Staff Creation Modal (`CreateStaffModal.tsx`, `index.css`)**: Rebuilt the staff onboarding modal into a crisp 3-step workflow (`Role & Scope`, `Identity & Contact`, `Security & Review`) with uniform `h-11` form fields, clean light/dark theme contrast, `object-cover` photo preview, and fixed-position password visibility toggles free of click-shake (`no-tap-scale` + safe `button:active` selector).
> - **📱 Capacitor 7 Android Sync (`v4.7.7` | Build `120`)**: Rebuilt `frontend/dist`, synced updated mobile assets across all 7 Capacitor plugins into `frontend/android`, and prepared the release pipeline.
>
> **Previous Highlights (v4.7.6 | Build 119):**
> - **🧭 Mobile App Bar & Full-Height Sidebar Overhaul (`Navbar.tsx`, `Sidebar.tsx`, `App.tsx`)**: Anchored the mobile navigation drawer edge-to-edge (`100dvh`, `rounded-r-2xl`), fixed bottom-card scroll overlap, added distinct role/status badge colors, added an authenticated user/Sign-Out strip in the sidebar, unified mobile top-bar alignment with `CollegeLogo`, and repositioned the notification `9+` badge cleanly onto the outer corner of the bell button.
> - **👥 HOD Mentorship & 1:20 Ratio Allocation Fix (`HODCommandCenter.tsx`, `command_center.py`)**: Returned `max_capacity: 20` and `workload_status` from `/api/command-center/faculty/workload`, fixed overloaded mentor progress bar coloring, connected **Auto-Distribute** & **Manual Assign** actions in the Pending Queue, and replaced clipped mentee scroll boxes with expandable/searchable mentee lists.
> - **🪪 Staff Identity Verification & Management (`staff_verification.py`, `StaffVerificationSection.tsx`, `CreateStaffModal.tsx`, `AccountProfileSettings.tsx`)**: Enhanced staff verification review flows, role/department assignment controls, and Android `keystore.properties` release signing support.
>
> **Previous Highlights (v4.7.5 | Build 118):**
> - **🛰️ Live AWS EC2 Telemetry & In-App Restart Control (`ServerTelemetryPanel.tsx`, `SettingsPage.tsx`, `SystemHealthPage.tsx`, `settings.py`, `system_health.py`, `server_restart_service.py`)**: Surfaced live AWS EC2 storage, RAM, swap, CPU load, and OS update telemetry in Admin Settings & System Health, fixed the Firestore health check, and added an Admin-gated EC2 restart control with an in-app confirmation dialog and availability warnings.
> - **✅ Strict Contest Rating & Zero-Fallback Accuracy (`constants.py`, `excel_exporter.py`, `weekly_performance_pdf_exporter.py`, `report_data_service.py`, `weekly_intelligence_service.py`, `hr_candidate_finder.py`, `analytics.py`, `command_center.py`, `ComparePage.tsx`, `HRCandidateFinderPage.tsx`, `StudentProfilePage.tsx`, `IDCardGenerator.tsx`)**: Enforced `resolve_authentic_contest_rating()` so unrated or unverified rows strictly render `—`/`None` in all reports, and eliminated remaining dummy fallbacks across HR Candidate Finder, Compare Arena, 360° Student Profile, and HOD Command Center.
> - **📱 Full Signed Capacitor Android APK (`v4.7.5`, Build 118, `15.87 MB`)**: Rebuilt `frontend/dist`, synced Capacitor 7 (`npx cap sync android`), verified APK Signature Scheme v2 + `versionCode 118` (`minSdk 24`, `targetSdk 36`), and synchronized all APK download targets (`/nandha-leetcode.apk`, `/api/download/apk`, `/api/downloads/apk`).
>
> **Post-Build 118 Maintenance (December 18, 2026):**
> - **🧭 Admin & Staff Workflow Updates (`AdminStaffAllocationPanel.tsx`, `StaffVerificationSection.tsx`, `StaffManagement.tsx`, `SettingsPage.tsx`)**: Made student row-range selection exact by default, improved staff review and management flows, clarified account deactivation, and removed the System Configuration JSON import/export controls.
> - **📱 Mobile Interaction Updates (`StaffActivityLogsModal.tsx`, `index.css`, `mobile-auth.html`)**: Improved the activity-log bottom sheet and drawer scrolling, and disabled pinch-to-zoom across mobile pages and drawers.
> - **📧 Static Email Branding (`email_templates.py`, `email_service.py`)**: Uses a cached optimized PNG logo for inline email branding, with a self-hosted `/email_logo.png` fallback instead of an animated GIF.
> - **🔐 Secure Android Release Signing (`android_apk.yml`, `build.gradle`)**: Release builds now restore the signing keystore from GitHub Actions secrets in a temporary location; signing passwords are no longer provided as workflow defaults.
>
> **Previous Highlights (v4.7.4 | Build 117):**
> - **✅ 100% Live LeetCode Parity & Strict Report Rating Integrity (`WC 510–532`)**: Removed legacy startup `AUTHENTIC_COUNTS` overwrite hooks in `weekly_session_manager.py`, enforced `resolve_authentic_contest_rating()` across Excel/PDF exporters and report services (`excel_exporter.py`, `weekly_performance_pdf_exporter.py`, `report_data_service.py`, `weekly_intelligence_service.py`, `constants.py`) so unrated or unverified accounts strictly render `—`/`None`, quarantined shared handles (`DATA_ERROR`), eliminated fabricated fallback defaults, and enforced canonical synthetic test-student exclusions across all dashboards and analytics.
> - **🔔 Reliable Notification & Chat Delete + Below-Navbar Portal Toasts (`main.tsx`, `NotificationContext.tsx`, `GlobalNotificationContext.tsx`, `NotificationPanel.tsx`, `NotificationCenter.tsx`, `ConversationList.tsx`, `MessagesPage.tsx`, `notifications.py`, `messaging_service.py`)**: Fixed `ConditionalNotificationCenter` unmounting confirmation modals (`confirmAction`), wired `api` auth/CORS headers + `event_id` delete matching across broadcast WebSocket notifications, added touch `stopPropagation()`, guarded `FOR_ME` chat deletions against background polls, and routed messaging toasts into the root `document.body` portal below the mobile header.
> - **📧 Cached Static Email Logo & Direct SMTP MIME Fix (`email_templates.py`, `email_service.py`, `emergency_alert_service.py`)**: Replaced external logo fetching with a cached optimized PNG attached as `cid:nec_logo.png`, added the self-hosted `/email_logo.png` fallback, and corrected MIME structure for attachment emails.
> - **📱 Full Signed Capacitor Android APK (`v4.7.4`, Build 117, `15.87 MB`)**: Rebuilt `frontend/dist` and signed Release APK (`minSdk 24`, `targetSdk 36`), and prioritized git-tracked Build 117 APKs in `/api/download/apk` (`main.py`).
>
> **Previous Highlights (v4.7.3 | Build 113):**
> - **⚡ 95–99 GTmetrix & Lighthouse Cold-Load Performance + Pure GPU Splash/Login Animations (`App.tsx`, `LoginPage.tsx`, `AnimatedAppSplashScreen.tsx`, `login.css`, `vite.config.ts`)**: Gated Firebase & Framer Motion out of unauthenticated `/` cold loads, isolated settings/shared UI chunks, removed render-blocking CSS requests, restored the `0% → 100%` rotating-logo splash via pure GPU CSS + `rAF`, and restored staggered login transitions with `0ms` TBT.
> - **🔒 Strict RBAC Mentee Scoping Across Live Sync, Contest Telemetry & Safe Delivery Desk (`sync.py`, `SyncStatusModal.tsx`, `LandingPage.tsx`, `EmailDeliveryTab.tsx`, `weekly_contests.py`)**: Scoped Live Synchronization Engine status, freshness telemetry, failed student lists, sync triggers, and contest notifications strictly to allocated mentees (Staff Mentors) or authorized departments (HODs), fixed single-line desktop email formatting on the Staff Mentoring Safe Delivery Desk banner, and normalized Roman year labels (`III Year`).
> - **🚨 Emergency System Fault Alerting & 1-Click Auto-Fix Console (`system_health.py`, `emergency_alert_service.py`)**: Added DB-persisted HMAC fix/snooze/mute tokens surviving server restarts, pre-repair confirmation modal, top-first resolution summary, fault-only email triggers, and mobile-native staff-only broadcast controls (active departments only, zero students).

<details>
<summary><b>Previous Highlights: Version 4.7.2 (Build 112), 4.7.1 (Build 111), 4.7.0 (Build 110) & 4.6.6 (Build 106)</b></summary>

#### Version 4.7.2 (Build 112)

- **🔐 Mobile Biometric Quick Unlock, Android Keystore & Save Password (`LoginPage.tsx`, `App.tsx`, `auth.py`, `AndroidManifest.xml`)**: Added OS Password Manager `Save Password?` prompt (`PasswordCredential` + proper form attributes + fixed `#userId` DOM autofill), secure Android Keystore credential vault (`NativeBiometric.setCredentials`), 1-tap & cold-launch Biometric / Device PIN unlock with Password fallback, browser WebAuthn Passkey login button, and DB-persisted `/auth/biometric/device-enroll` keys surviving server restarts.
- **📱 Universal Mobile Zero-Whitespace & WebView Scaling (`MainActivity.java`, `index.css`, `App.tsx`)**: Eliminated `~250px–300px` redundant bottom whitespace across all 25+ mobile views, enforced `overflow-x: clip` + `min-w-0` flex/grid bounds against narrow-screen right-edge strips (`320px–480px`), and enabled `setUseWideViewPort(true)` / `setLoadWithOverviewMode(true)` across Android OEM WebViews.
- **🛰️ Canonical Real Client/Device IP Detection (`security.py`, `auth.py`, `audit_service.py`, `admin.py`, `main.py`)**: Replaced `127.0.0.1` Nginx proxy fallbacks with `ipaddress`-validated public IP extraction across `CF-Connecting-IP`, `True-Client-IP`, `X-Forwarded-For` hops, `X-Real-IP`, `Forwarded`, and IPv4-mapped IPv6 (`::ffff:`), auto-updating active device sessions and audit logs.
- **📊 Daily Role Reports (Yesterday vs Today) & Non-Blocking Scheduler (`automatic_notification_engine.py`, `scheduler.py`, `routes/`)**: Added Yesterday-vs-Today solve increases, active solvers delta, milestones, and dept increase breakdowns across **Faculty (10:00 AM)**, **HOD (10:05 AM)**, **Principal (10:10 AM)**, and **Admin (10:15 AM)**, moved all heavy cron jobs onto `asyncio.to_thread` worker threads with `max_instances=1`, fixed DB session leaks, and eliminated all 12 hidden `NameError` & 5 endpoint `500`s across 273 GET + 181 POST routes.
- **🔎 Unclipped Search Boxes & Focus Ring Polish (`ModernSearchInput.tsx`, `index.css`, across 15+ views)**: Removed `truncate` clipping & vertical squeeze inside search boxes so typed text scrolls cleanly at 16px mobile sizing, dynamic right padding prevents spinner/clear-button overlap, and replaced invalid Tailwind v3 `focus:outline-hidden` classes with `focus:outline-none` to eliminate square focus boxes on rounded inputs.
- **📱 Signed Android Release v4.7.2 (VersionCode 112)**: Compiled with Capacitor 7 & Gradle `assembleRelease` and signed with `nandha-release-key.jks` (`minSdk 24`, `targetSdk 36`).

#### Version 4.7.1 (Build 111)
- **⚡ Pure ASGI Edge Gateway & N+1 SQL Elimination (`backend/main.py`, `idempotency.py`, `admin.py`, `hod_analytics_engine.py`, `leaderboard.py`)**: Replaced stacked `BaseHTTPMiddleware` layers with one Pure ASGI `UnifiedFastAPIGateway` serving pre-compressed RAM cache hits (`~1.5ms` live EC2 responses, `0.035–0.045ms` in-process warm hits), fixed unbounded `AdminAuditLog` scans (`staff-list` SQL `578ms -> 1.2ms`), eliminated N+1 queries (`leaderboard` `105q -> 6q`), added indexed lookups, and enabled non-blocking startup cache warm-up.
- **🔔 Live Firebase FCM Push Notifications & Android Channels (`notification_service.py`, `pushNotifications.ts`, `notifications.py`)**: Enabled production Firebase service account delivery (`leetcode-student-data`), token re-sync on launch, Android notification channels, live Contest Update & End broadcasts, absentee-name role summaries (Faculty, HOD, Principal, Admin), Friday old-vs-new delta & 100-solved surge alerts with strict RBAC isolation.
- **💬 Real-Time Messaging Double-Tick & Blue-Tick Read Receipts (`messaging_service.py`, `MessagingPage.tsx`)**: Added instant WebSocket `DELIVERED` (double-tick) & `READ` (blue-tick) receipt updates plus TTL-cached participant identity resolution.

#### Version 4.7.0 (Build 110)
- **🔍 Official Code Replay & Contest Forensics (`ContestForensicModal.tsx`, `weekly_contests.py`, `auto_code_sync_service.py`)**: Removed synthesized fallback code and synthetic submission IDs, routing unavailable submission sources directly to the student's paginated official LeetCode Contest Leaderboard & Code Replay (`?pagination=<page>&region=global_v2`) with 1-click `@username` copy.
- **🎛️ Data Issues Smart Search, Cross-Filter Fallback & Select All (`StudentDataIssuesPage.tsx`, `data_issues.py`)**: Added punctuation/space-normalized search, 4-tier scoped fallback (`fallback_used`/`fallback_scope`), unified **Select All / Deselect All** action bar, and mobile zero-overflow fixes.
- **🌐 Unified `nandha-leetcode.duckdns.org` Portal Links & Clean Report Summaries (`email_service.py`, `BulkWhatsAppModal.tsx`, `StudentWhatsAppModal.tsx`, `ReportPreview.tsx`)**: Standardized portal links across emails, bot digests, WhatsApp templates, and redirects to `https://nandha-leetcode.duckdns.org/`.
- **✨ Telegram-Style Radial Theme Switch & Signed APK v4.7.0 (`ThemeContext.tsx`)**: Added GPU `startViewTransition` circular reveal animations for Light/Dark/System/Accent switches.

#### Version 4.6.6 (Build 106)
- **👥 Next-Gen Mobile Staff Directory & Full Role Coverage (`StaffManagement.tsx`)**: Directory List / Spacious Cards switcher, full non-truncated ID/email/phone display, 1-tap Call / WhatsApp / Email / Copy Quick-Action Bottom Sheet, interactive Mentees KPI filter, and filter tabs for all 9 institutional roles.
- **♻️ Admin-Only Unified Recycle Bin & Polished Staff Detail Drawer (`RecycleBinSection.tsx`, `StaffDetailDrawer.tsx`)**: Soft-delete defaults for staff (`Deleted_Staff`) and batch student deletions with single/bulk restoration or permanent purge.

</details>

---

## Table of Contents
1. [Executive Overview](#executive-overview)
2. [The Collegiate Problem & Solution Architecture](#the-collegiate-problem--solution-architecture)
3. [Level 1 to Level 4 Verification Matrix](#level-1-to-level-4-verification-matrix)
4. [Weekly & Biweekly Contest Autopilot](#weekly--biweekly-contest-autopilot)
5. [Live Production Showcase](#live-production-showcase)
6. [Core System Modules & Platform Features](#core-system-modules--platform-features)
7. [System Architecture & Data Flow](#system-architecture--data-flow)
8. [Evidence-First Integrity Protocol](#evidence-first-integrity-protocol)
9. [Production Technology Stack](#production-technology-stack)
10. [Quick Start & Local Development](#quick-start--local-development)
11. [Testing & Build Verification](#testing--build-verification)
12. [Project Structure](#project-structure)
13. [Data Privacy, Security & Ethics](#data-privacy-security--ethics)
14. [Institutional Leadership & Engineering Credits](#institutional-leadership--engineering-credits)
15. [License & Contributing](#license--contributing)

---

## Executive Overview

**Nandha LeetCode Tracker** is an institutional competitive-programming analytics, contest forensics, and automated mentorship engine engineered for **Nandha Engineering College (Autonomous)**. 

Operating across **1,500+ active students** across 8 core engineering departments, Nandha LeetCode Tracker replaces unverified manual spreadsheets with a deterministic, tamper-evident data pipeline. It ingests public LeetCode telemetry, verifies live contest solves against official contest windows, enforces database-level immutability triggers, and delivers actionable mentorship insights to Faculty Mentors, Heads of Departments (HODs), College Leadership, and Placement Recruiters.

> [!NOTE]
> **Database Architecture & Compatibility**:  
> • **Local Development**: Defaults to **SQLite (WAL mode)** for instant, zero-config startup and rapid prototyping out of the box.  
> • **Production Deployment**: Runs on **PostgreSQL 16** where multi-worker connection pooling, row-level locks, and snapshot immutability triggers (`trg_prevent_snapshot_mutation`) are strictly enforced.

---

## The Collegiate Problem & Solution Architecture

### The Problem in Collegiate Competitive Programming
* **Cloudflare Rate-Limiting & Scraping Failures**: Uncoordinated batch scraping of hundreds of student profiles triggers Cloudflare challenge walls and IP blocks.
* **Virtual Contest Falsification**: Naive scrapers check total solved counts or contest rank without validating solve timestamps, mistakenly awarding academic credit to post-contest virtual attempts.
* **The "Zero Solves" Hazard**: When third-party APIs encounter temporary network timeouts, traditional scripts record "0 solves", demoralizing hardworking students.
* **Mentorship Blind Spots**: Faculty mentors lack proactive early-warning signals for silent student disengagement, streak drops, and contest drop-offs.
* **Cross-Department Privacy Boundaries**: Multi-department institutions require strict data isolation so faculty mentors and HODs govern their assigned cohorts securely.

### The Nandha LeetCode Tracker Architecture
```text
LeetCode Public Telemetry
        ↓
Controlled-Concurrency Ingestion (Semaphore(8) + Exponential Backoff)
        ↓
Level 4 Timestamp & API Payload Verification (Disqualifies Virtual & Post-Contest Solves)
        ↓
Canonical Persistence with PostgreSQL Immutability Triggers (trg_prevent_snapshot_mutation)
        ↓
Multi-Dimensional Analytics (360° DSA Competency Radar, Contest Trajectories & Streak Monitoring)
        ↓
Role-Based Governance Portals (Management Oversight, HOD Command Center, Faculty Action Center)
        ↓
Multi-Channel Automated Dispatch (WhatsApp Alerts, Brevo Email, 15-Sheet Excel, Signed Android APK, 4K TV Kiosk)
```

---

## Level 1 to Level 4 Verification Matrix

To eliminate ambiguity, **Nandha LeetCode Tracker** classifies every student solve through a deterministic 4-level verification hierarchy:

| Verification Level | Technical Check Name | Verification Mechanism | Institutional Guarantee |
|:---:|:---|:---|:---|
| **Level 1** | **Profile Discovery & Reachability** | Public GraphQL user profile probe | Confirms registered LeetCode handle exists and is publicly accessible. |
| **Level 2** | **Contest Attendance Verification** | `userContestRankingHistory` GraphQL query | Verifies the student officially registered and attended the scheduled contest. |
| **Level 3** | **Accepted Problem Solves Audit** | Problem slug & `Accepted` status check | Validates that submission status was `Accepted` on target problem IDs. |
| **Level 4A** | **Contest Window Timestamp Audit** | Strict boundary comparison against official contest window | Disqualifies any solve submitted outside the live contest window (Weekly: Sunday 08:00–09:30 AM IST; Biweekly: Saturday 20:00–21:30 PM IST). |
| **Level 4B** | **Live Submission ID Verification** | Payload matching with LeetCode live submission logs | Distinguishes live contest submissions from retroactive virtual contest backfilling. |
| **Level 4C** | **Snapshot Sealing & Immutability** | **SHA-256 Checksum Hashing** + Database Triggers | Contest snapshots are sealed with SHA-256 hashes. Database trigger `trg_prevent_snapshot_mutation` rejects retroactive mutations. |

> [!TIP]
> All student certificates and 25-Year Smart Passes generated by Nandha LeetCode Tracker use **HMAC-SHA256 verification tokens** and verifiable QR codes linked directly to [CertificateVerificationPage](frontend/src/pages/CertificateVerificationPage.tsx).

---

## Weekly & Biweekly Contest Autopilot

Nandha LeetCode Tracker dynamically tracks both official LeetCode contest schedules:

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                        AUTONOMOUS CONTEST TIMELINE ENGINE                              │
├────────────────────────────┬───────────────────────────────────────────────────────────┤
│ CONTEST EVENT              │ OFFICIAL WINDOW (IST)                                     │
├────────────────────────────┼───────────────────────────────────────────────────────────┤
│ LeetCode Weekly Contest    │ Every Sunday: 08:00 AM – 09:30 AM IST (90 Minutes)        │
│ LeetCode Biweekly Contest  │ Alternate Saturdays: 08:00 PM – 09:30 PM IST (90 Minutes) │
└────────────────────────────┴───────────────────────────────────────────────────────────┘
```

The contest window cutoff is not hardcoded; it is dynamically resolved from official contest start and finish timestamps retrieved via the GraphQL API, ensuring that both Weekly and Biweekly contests are audited with second-level precision.

### The 4-Phase Autopilot Lifecycle:
1. **Phase 1: Pre-Contest Warmup (T-15m)**: Clears stale cache, checks proxy pool health, and snapshots pre-contest problem counts.
2. **Phase 2: Live Window Observation (T+0m to T+90m)**: Low-overhead monitoring of live participant activity.
3. **Phase 3: Deep Forensic Ingestion (T+90m to T+135m)**: Concurrently pulls per-problem solve timestamps, extracts Q1–Q4 submission IDs, and executes Level 4A/B/C verification.
4. **Phase 4: Sealed Snapshot & Dispatch (T+135m)**: Generates department rankings, seals the week's database snapshot with SHA-256 checksums, and dispatches automated 15-Sheet Excel reports to HODs and college leadership.

---

## Live Production Showcase

<div align="center">

### 1. Executive Analytics Command Center
*Real-time student leaderboard, multi-metric KPI tracking, live sync engine, and podium recognition.*

<img src="docs/assets/screenshots/snap_01_dashboard.png" alt="Executive Analytics Dashboard" width="95%" style="border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,0.15); margin-bottom: 28px;" />

---

### 2. 360° DSA Competency & Forensic Profile
*Multi-axis Data Structures & Algorithms competency radar, contest rating progression curves, and submission heatmaps.*

<img src="docs/assets/screenshots/snap_02_radar_profile.png" alt="360 Student Forensic Profile" width="95%" style="border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,0.15); margin-bottom: 28px;" />

</div>

---

## Core System Modules & Platform Features

<table>
  <tr>
    <td width="50%" valign="top">

### 🏛️ Governance & Departmental Command
* **Management Oversight Hub**: Multi-college governance across Nandha Engineering College (NEC) and Nandha College of Technology (NCT).
* **HOD Command Center**: Departmental isolation across 8+ core engineering departments (CSE, IT, ECE, EEE, AIDS, AIML, CSE-CS, CSE-IoT), 1:20 mentee capacity balancing, risk-tier tracking, and faculty allocation.
* **Role Access Control Matrix**: Per-role page visibility and permission enforcement across 10 institutional roles with real-time WebSocket + no-cache sync.
* **Admin Staff Directory & Recycle Bin**: Full staff lifecycle management, temporary password email dispatch, session force-logout, and soft-delete restore/purge.

    </td>
    <td width="50%" valign="top">

### ⚔️ Analytics, Forensics & Placement
* **Head-to-Head Compare Arena**: Direct student-to-student and cohort-to-cohort (Department / Year / Section) benchmarking across ratings, global ranks, Easy/Medium/Hard tiers, and topic proficiencies.
* **Campus Placement & HR Candidate Finder**: Recruiter studio filtering eligible candidates by rating thresholds, global rank, Easy/Medium/Hard mastery, 12th cutoff, batch/department/section, and exporting recruitment workbooks.
* **Growth Intelligence & Time Machine**: Custom-window solve velocity deltas (`Today`, `7d`, `30d`, `All-Time`), biggest improvers leaderboard, and historical snapshot timeline explorer.
* **Contest Integrity & Code Replay**: Boundary timestamp auditing, plagiarism similarity detection, and paginated official LeetCode contest code replay.

    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">

### 🤝 Mentoring, Messaging & Reporting
* **Faculty Action Center**: 4-tier early-intervention matrix (`Critical`, `Warning`, `Attention`, `Target Achieved`) with integrated WhatsApp template nudges and automated daily/weekly briefings.
* **Real-Time Institutional Messaging**: Role-aware direct chat with instant WebSocket `DELIVERED` / `READ` receipts and Firebase FCM push notifications.
* **15-Sheet Excel & Forensic PDF Suite**: SHA-256 sealed weekly contest workbooks, management summary PDFs, `?openApproval=1` Sunday report approval links, and public QR certificate verification.
* **Accreditation Studio**: Automated quantitative evidence generation for **NAAC Criteria 2 & 5** and **NBA Continuous Internal Evaluation (CIE)**.

    </td>
    <td width="50%" valign="top">

### 🔐 Security, Telemetry & Multi-Platform
* **Biometric App Lock & WebAuthn Passkeys**: Native Android Keystore biometric unlock (Fingerprint / Face ID), browser Windows Hello / Passkeys, and Google Authenticator TOTP 2FA.
* **Live AWS EC2 Telemetry & Auto-Fix**: Real-time host storage, RAM, swap, CPU load, and OS update monitoring, paired with DB-persisted HMAC 1-click emergency repair controls.
* **Cross-Platform Clients**: React 18 Web PWA, Capacitor 7 Native Android APK (`v4.7.9`, Build 126, 60/120 Hz touch & back-navigation stack), and Electron 44 Windows Desktop app.
* **Hall of Fame 4K Kiosk Mode**: Full-screen Smart TV display mode with auto-rotating podiums and live contest countdowns for campus displays.

    </td>
  </tr>
</table>

---

## System Architecture & Data Flow

```mermaid
flowchart TD
    subgraph Ingestion ["Ingestion & Synchronization Layer"]
        LC["LeetCode Public GraphQL / REST API"]
        DYN["Controlled Concurrency Engine (Semaphore 8)"]
        RATE["Rate-Limiting & Request Pacing"]
        SCHED["APScheduler Daemons (Cron & Event)"]
        SCHED --> DYN
        DYN --> RATE
        RATE --> LC
    end

    subgraph Verification ["Forensic Verification Layer"]
        TIME["Boundary Timestamp Audit (Weekly / Biweekly)"]
        CLASS["Solver Classifier (Level 1 to Level 4)"]
        LC --> TIME
        TIME --> CLASS
    end

    subgraph Storage ["Core Persistence Layer"]
        DB[("PostgreSQL 16 / SQLite Storage")]
        TRIG["Immutability Triggers (trg_prevent_snapshot_mutation)"]
        AUDIT["Tamper-Evident Audit Trail (SHA-256 Sealing)"]
        CLASS --> DB
        DB --- TRIG
        DB --- AUDIT
    end

    subgraph Services ["Application & Business Logic"]
        API["FastAPI High-Speed Async Engine"]
        MGT["Executive Governance Service"]
        FAC["Faculty Action & Mentoring Service"]
        HOD["HOD Command Center Service"]
        REP["15-Sheet OpenPyXL Report Engine"]
        DB --> API
        API --> MGT
        API --> FAC
        API --> HOD
        API --> REP
    end

    subgraph Presentation ["Presentation & Client Delivery"]
        WEB["React 18 / Tailwind Web PWA"]
        APK["Capacitor 7 Native Android App (v4.7.9)"]
        KIOSK["4K Smart TV Kiosk Mode"]
        EXCEL["15-Sheet OpenPyXL Institutional Workbook"]
        WA["Meta WhatsApp Notification Dispatch"]
        API --> WEB
        API --> APK
        API --> KIOSK
        REP --> EXCEL
        FAC --> WA
    end
```

---

## Evidence-First Integrity Protocol

### The Golden Rule: *Never Guess Missing Data*
In institutional academic governance, an erroneous evaluation can adversely affect a student's career. External API delays, private profiles, and network anomalies are strictly classified and handled deterministically:

| Platform State | Semantic Meaning | System Handling |
|:---|:---|:---|
| `UNKNOWN` | $\neq 0$ | Data is not assumed to be zero; flagged as pending verification. |
| `PRIVATE_PROFILE` | $\neq 0$ | Flagged for mentor guidance to instruct student to toggle profile to public. |
| `FETCH_FAILED` | $\neq \text{ABSENT}$ | Isolated as transient network failure; scheduled for exponential backoff retry. |
| `UNAVAILABLE` | $\neq \text{NOT ATTENDED}$ | Awaits official contest ranking finalization from LeetCode. |

---

## Production Technology Stack

| Layer | Technologies & Tools |
|:---|:---|
| **Frontend Client** | React 18, TypeScript 5.2+, Vite 5, Tailwind CSS, Lucide Icons, Recharts, GPU CSS & Lazy Framer Motion |
| **Mobile & Desktop** | Capacitor 7 (Android Native App with 60 FPS GPU acceleration), Electron 44 (Windows Desktop) |
| **Backend Core** | FastAPI (Pure ASGI Edge Gateway), Python 3.10+ (3.12+ recommended), SQLAlchemy 2.0 ORM, APScheduler, Pydantic v2, `orjson` |
| **Database & Caching** | PostgreSQL 16 (Production) / SQLite WAL (Local Zero-Config), Pre-Gzipped Sub-Millisecond RAM Cache |
| **Cloud, Email & Real-Time** | Google Apps Script HTTPS Relay + Multi-Account Gmail SMTP Failover (500+/day), Brevo/Resend Failover, Firebase Firestore & Web Push, DuckDNS SSL |
| **Reporting & Export** | OpenPyXL (15-Sheet Collegiate Workbook), ReportLab (HMAC Verifiable PDF Engine) |
| **Infrastructure & CI/CD** | Multi-Stage Docker, Docker Compose, Nginx SSL Proxy, GitHub Actions Workflows |

> [!NOTE]
> **Source of Truth for Dependencies**:
> - Python backend dependencies are pinned in [`requirements.txt`](requirements.txt).
> - Frontend packages and Capacitor plugins are pinned in [`frontend/package.json`](frontend/package.json).

---

## Quick Start & Local Development

### 1. Prerequisites
* **Python**: 3.10 or higher
* **Node.js**: 18.x or higher & npm
* **Git**

### 2. Clone the Repository
```bash
git clone https://github.com/nanthishvaran17/Leetcodeurl-s.git
cd Leetcodeurl-s
```

### 3. Environment Configuration
Copy the provided `.env.example` template:
```bash
cp .env.example .env
```
*(By default, `DATABASE_URL=sqlite:///./data/leetcode_tracker.db` is pre-configured for instant zero-config startup).*

### 4. Backend Setup
```bash
# 1. Create and activate virtual environment
python -m venv venv
# On Windows:
venv\Scripts\activate
# On Linux / macOS:
source venv/bin/activate

# 2. Install backend dependencies
pip install -r requirements.txt

# 3. (Optional) Run Alembic migrations if connecting to PostgreSQL
alembic -c backend/alembic.ini upgrade head

# 4. Start FastAPI server
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```
API Interactive Docs will be live at: [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs).

### 5. Frontend Setup
In a new terminal:
```bash
cd frontend

# 1. Install dependencies
npm install

# 2. Start Vite development server (proxies /api to http://127.0.0.1:8000)
npm run dev
```
Open [http://localhost:5173](http://localhost:5173) in your browser.

### 6. Seeding Demonstration Data (Optional)
To populate 25+ realistic demonstration students across departments without scraping live profiles:
```bash
python -m backend.scripts.seed_demo_data
```

**Administrator Credentials**:
* **Username**: Configured in `.env` via `ADMIN_USERNAME` (defaults to `admin`).
* **Password**: Set a secure `ADMIN_PASSWORD` in `.env` before booting the platform.

### 7. Run with Docker Compose
To run the full production platform in a single command:
```bash
docker compose up --build -d
```

---

## Testing & Build Verification

### Backend Automated Test Suite
Nandha LeetCode Tracker includes comprehensive test coverage for master accuracy, contest sync, database health, and export security:
```bash
# Run database health & accuracy tests
python -m pytest backend/tests/test_master_accuracy.py -v
python -m pytest backend/tests/test_database_health.py -v

# Run full backend & RBAC/alert/biometric test suites
python -m pytest backend/tests/ tests/ -v
```

### Frontend Build & Native Android APK
```bash
cd frontend

# Run TypeScript compilation & Vite production build
npm run build

# Build signed Android Release APK (Capacitor 7)
npm run build:apk
```
The compiled signed APK is automatically placed in [releases/android/Nandha_LeetCode_Intelligence_v4.7.9_latest.apk](https://github.com/nanthishvaran17/Leetcodeurl-s/releases/latest) (plus [nandha-leetcode.apk](releases/android/nandha-leetcode.apk) and [Nandha-LeetCode-Tracker-Latest.apk](releases/android/Nandha-LeetCode-Tracker-Latest.apk) in `releases/android/`).

---

## Project Structure

```text
Leetcodeurl-s/
├── backend/
│   ├── alembic/                # Alembic database migration scripts
│   ├── models.py               # SQLAlchemy database models & relationship mappings
│   ├── database.py             # Database engine, connection pooling & SQLite fallback
│   ├── leetcode_fetcher.py     # Asynchronous LeetCode GraphQL fetcher & parser
│   ├── ranking.py              # Multi-level ranking, streak, and badge calculator
│   ├── routes/                 # FastAPI REST API route handlers
│   │   ├── students.py         # Student directory, CRUD, and profile endpoints
│   │   ├── sync.py             # Live sync triggers & WebSocket progress broadcasts
│   │   ├── command_center.py   # HOD and Executive Management endpoints
│   │   └── reports.py          # Excel and PDF report generation endpoints
│   ├── services/               # Canonical sync, forensic verification & notification engines
│   ├── scripts/                # Database seeders, historical resync & manual sync runners
│   └── tests/                  # Pytest automated test suites
├── frontend/
│   ├── src/
│   │   ├── App.tsx             # Root React application router & global providers
│   │   ├── components/         # Reusable UI components, modals, and drawers
│   │   ├── pages/              # 36 complete application portal views
│   │   ├── stores/             # Zustand state management stores
│   │   └── utils/              # Export formatters, haptics, and calculation helpers
│   ├── android/                # Capacitor Android project files & Gradle configuration
│   └── package.json            # Frontend dependencies & build scripts
├── deploy/                     # AWS / Render / Docker Compose & Apps Script email relay template
├── releases/
│   └── android/                # Production compiled & signed Android APK releases
├── tests/                      # Integration, RBAC, FCM, biometric & emergency alert pytest suites
├── docs/                       # Architectural diagrams, badges, and showcase screenshots
├── docker-compose.yml          # Multi-container Docker deployment configuration
├── Dockerfile                  # Production container build specification
├── requirements.txt            # Python backend dependencies
└── README.md                   # Primary platform documentation
```

---

## Data Privacy, Security & Ethics

* **Public Telemetry Only**: Nandha LeetCode Tracker accesses only publicly available LeetCode GraphQL endpoints. No student passwords, login credentials, or private session tokens are ever collected, processed, or stored.
* **Polite Request Pacing**: Outbound requests are governed by bounded concurrency (`asyncio.Semaphore(8)`) and exponential backoff, preventing server strain or denial-of-service on external APIs.
* **Role-Based Access Control (RBAC)**: Student contact details and parent WhatsApp notification channels are strictly accessible only to designated Faculty Mentors and HODs.
* **DPDP Act Alignment**: Designed with **Digital Personal Data Protection (DPDP) Act 2023** principles in mind: purpose specification, data minimisation, role-based access control, and tamper-evident audit logging.

---

## Institutional Leadership & Engineering Credits

### Chief Systems Architecture & Lead Engineering
* **Mr. S. Nanthish** ([@nanthishvaran17](https://github.com/nanthishvaran17))  
  *Platform Conception, Full-Stack Architecture, FastAPI Core, Level 4 Forensic Pipeline, Mobile GPU Acceleration & Release Engineering.*

### Open-Source & Engineering Contributors
* **IVision-creator** & Student Engineering Cell  
  *Feature contributions, testing verification, and UI feedback.*

### Institutional Governance & Academic Advisory
* **Nandha Engineering College (Autonomous)**, Erode, Tamil Nadu, India.
* **Dr. S. Prabhu**, Head of Department — Computer Science and Engineering (Cyber Security & Internet of Things) [CSE(CS & IoT)].
* **M. Santhosh Kumar**, Assistant Professor / CSE(CS) & Placement Coordinator.
* Continuous Internal Evaluation (CIE) Cell & Placement Mentorship Directorate.

---

## 🏛️ Institutional Governance, Community & Policies

| Policy Document | Description | Direct Link |
| :--- | :--- | :--- |
| **README** | Institutional Overview & Quick Start | [README.md](https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/README.md) |
| **Code of Conduct** | Academic & Contributor Covenant v2.1 | [CODE_OF_CONDUCT.md](https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/CODE_OF_CONDUCT.md) |
| **Contributing** | Multi-Platform Development Guide & PR Rules | [CONTRIBUTING.md](https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/CONTRIBUTING.md) |
| **Security Policy** | Zero-Trust SLAs, Disclosure & Hall of Fame | [SECURITY.md](https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/SECURITY.md) |
| **Help & Support** | Help Desk, Mentorship & Contact Channels | [SUPPORT.md](https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/SUPPORT.md) |
| **Changelog** | Production Release Notes (v4.7.9) | [CHANGELOG.md](https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/CHANGELOG.md) |
| **Citation** | Academic & Institutional Citation Metadata | [CITATION.cff](https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/CITATION.cff) |
| **License** | Open-Source Permissive License | [MIT License](https://github.com/nanthishvaran17/Leetcodeurl-s/blob/main/LICENSE) |

---

## 🔍 Frequently Asked Questions (FAQ) & Search Directory

<details>
<summary><b>1. What is Nandha LeetCode Tracker?</b></summary>

**Nandha LeetCode Tracker** is an autonomous institutional telemetry and contest tracking platform engineered for **Nandha Engineering College (Autonomous)**. It monitors 1,500+ engineering students across CSE, IT, ECE, AIDS, EEE, MECH, and Civil engineering departments, capturing real-time problem solves, Sunday contest submissions, attendance forensics, and automated accreditation records.
</details>

<details>
<summary><b>2. How does the automated Sunday Contest Tracker work?</b></summary>

Every Sunday at 08:00 AM IST, the autonomous contest engine ingests LeetCode Weekly and Biweekly contests. Telemetry is verified at Level 4 forensic depth (detecting submission timestamps, difficulty distributions, and solve persistence), preventing attendance fraud and providing instantaneous leaderboard updates across departments.
</details>

<details>
<summary><b>3. Can other autonomous engineering colleges or universities use this LeetCode Tracker?</b></summary>

Yes! The platform is licensed under the permissive **MIT License**. It features full multi-tenancy, dynamic department provisioning (HOD, Placement Coordinator, Student Coordinator, Faculty Mentors), Docker readiness, and SQLite/PostgreSQL database compatibility.
</details>

<details>
<summary><b>4. Where can I download the latest Android Mobile App (.APK) and Windows Desktop (.EXE)?</b></summary>

* **Android Native App (v4.7.9, VersionCode 126):** [Direct Repo APK](releases/android/nandha-leetcode.apk) • [GitHub Releases](https://github.com/nanthishvaran17/Leetcodeurl-s/releases/latest)
* **Windows Desktop App (v4.7.3 Setup EXE):** [Direct EXE Installer (GitHub Releases)](https://github.com/nanthishvaran17/Leetcodeurl-s/releases/download/v4.7.3/Nandha_LeetCode_Intelligence_v4.7.3_Setup.exe) • [Windows Release Notes](https://github.com/nanthishvaran17/Leetcodeurl-s/tree/main/releases/windows)
* **Live Cloud Web Interface:** [https://nandha-leetcode.duckdns.org](https://nandha-leetcode.duckdns.org)
</details>

---

<div align="center">

<sub>**Keywords & Semantic Topics for Search Engines:**  
*LeetCode Tracker • College LeetCode Tracker • Institutional Contest Intelligence • Autonomous LeetCode Leaderboard • Nandha Engineering College LeetCode • Student Coding Analytics • Level 4 Forensic Verification • Sunday Contest Autopilot • FastAPI LeetCode GraphQL • React LeetCode Dashboard • Capacitor 7 Android APK • NAAC A+ Accreditation Coding Matrix • Placement Coordinator Matrix • Mr. S. Nanthish • Leetcodeurl-s*</sub>

</div>
