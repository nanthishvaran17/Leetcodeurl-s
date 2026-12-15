# 💻 Nandha LeetCode Tracker — Windows Desktop Release Packages

This directory contains the production-ready compiled Windows Desktop (.EXE) installers for the **Nandha LeetCode Tracker** platform.

## 🏆 Developed by Nanthish & Team
**Nandha Engineering College (Autonomous)**  
*Accredited by NAAC with 'A+' Grade • Approved by AICTE • Affiliated to Anna University*

---

## 📦 Active Releases

- **Latest Production Release:** [`Nandha_LeetCode_Intelligence_v4.7.3_Setup.exe`](https://github.com/nanthishvaran17/Leetcodeurl-s/releases/download/v4.7.3/Nandha_LeetCode_Intelligence_v4.7.3_Setup.exe) (GitHub Releases — Windows 64-bit NSIS Installer)
- **Universal Aliases (GitHub Releases / Local Mirror):**
  - `Nandha_LeetCode_Intelligence_Latest_Setup.exe`
  - `nandha-leetcode-setup.exe`

## 🚀 Key Features in v4.7.3 Desktop
- **95–99 Cold-Load Performance & Pure GPU `0% → 100%` Splash:** Pure GPU CSS launch splash and staggered login transitions with `0ms` main-thread blocking.
- **Strict RBAC Mentee Scoping:** Live Synchronization Engine, contest telemetry, and Safe Delivery Desk banners strictly scope to allocated mentees (Staff) or authorized departments (HOD).
- **Emergency Fault Auto-Fix & Staff Broadcast:** DB-persisted HMAC repair actions and staff-only active-department broadcasts.
- **Electron 44 + Chromium Engine:** High-FPS hardware-accelerated desktop window with zoom shortcuts (`Ctrl +/-/0`), fullscreen (`F11`), and offline retry card.
- **FastAPI Pure ASGI + Pre-Gzipped Cache:** Sub-millisecond cached API responses for instant multi-portal switching (HOD Command Center, Placement Finder, Faculty Action Center, Student Master).

## 🛠️ How To Build
From the `frontend/` directory:
```bash
npm run build:exe
```
This automatically compiles the web bundle with Vite, packages the Electron runtime with NSIS, digitally validates the uninstaller binaries, and mirrors the release outputs to both `releases/windows/` and `frontend/public/` for instant web downloads.
