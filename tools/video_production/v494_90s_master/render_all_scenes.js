const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const {
  loadDataUri,
  SHARED_CURSOR_SVG,
  SHARED_STAGE_CSS,
  renderHtmlFramesToMp4,
} = require('./scene_helper');

const LOGO_URI = loadDataUri('brand_assets/nec_25_years_logo.png') || loadDataUri('brand_assets/round_logo.png');

const SHOTS = {
  login: loadDataUri('01_login.png'),
  dashTop: loadDataUri('02_dashboard_top.png'),
  dashMid: loadDataUri('02_dashboard_mid.png'),
  hodTop: loadDataUri('03_hod_command_center_top.png'),
  facTop: loadDataUri('04_faculty_action_center_top.png'),
  contestTop: loadDataUri('05_weekly_contest_top.png'),
  contestMid: loadDataUri('05_weekly_contest_mid.png'),
  simTop: loadDataUri('06_code_similarity_top.png'),
  simModal: loadDataUri('06b_code_similarity_modal.png'),
  growthTop: loadDataUri('07_growth_top.png'),
  growthMid: loadDataUri('07_growth_mid.png'),
  studentsTop: loadDataUri('08_students_top.png'),
  studentProf: loadDataUri('08b_student_profile.png'),
  compareTop: loadDataUri('09_compare_top.png'),
  compareMid: loadDataUri('09_compare_mid.png'),
  hrTop: loadDataUri('10_hr_candidate_finder_top.png'),
  repTop: loadDataUri('11_reports_top.png'),
  repPrev: loadDataUri('11b_reports_preview.png'),
  sysTop: loadDataUri('12_system_health_top.png'),
  kioskTop: loadDataUri('13_public_kiosk_top.png'),
};

function buildIntroHtml() {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800;900&display=swap">
  <style>${SHARED_STAGE_CSS}
    body { display:flex; align-items:center; justify-content:center; background:#FFFFFF; }
    .glow { position:absolute; width:1300px; height:760px; background:radial-gradient(circle, rgba(37,99,235,0.06) 0%, rgba(241,245,249,0.5) 45%, rgba(255,255,255,0) 72%); pointer-events:none; }
    .line { position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); height:1.5px; width:0; background:linear-gradient(90deg,transparent,#CBD5E1 25%,#3B82F6 50%,#CBD5E1 75%,transparent); opacity:0; }
    .hero { position:relative; z-index:10; display:flex; flex-direction:column; align-items:center; text-align:center; opacity:0; transform:scale(0.95); }
    .logo-ring { width:132px; height:132px; border-radius:50%; background:#FFF; box-shadow:0 20px 44px -10px rgba(15,23,42,0.12), 0 0 0 1px #E2E8F0; display:flex; align-items:center; justify-content:center; margin-bottom:26px; }
    .logo-ring img { width:112px; height:112px; object-fit:contain; border-radius:50%; }
    .pill { font-size:12px; font-weight:800; letter-spacing:0.12em; text-transform:uppercase; color:#2563EB; background:#EFF6FF; border:1px solid #BFDBFE; padding:6px 16px; border-radius:999px; margin-bottom:18px; }
    .title { font-size:52px; font-weight:900; letter-spacing:-0.035em; color:#0F172A; margin-bottom:12px; }
    .sub { font-size:21px; font-weight:600; color:#475569; letter-spacing:-0.01em; margin-bottom:22px; }
    .meta { display:flex; gap:14px; font-size:13px; font-weight:700; color:#64748B; }
    .meta span { background:#F8FAFC; border:1px solid #E2E8F0; padding:6px 14px; border-radius:999px; }
  </style></head><body>
    <div class="glow"></div>
    <div class="line" id="line"></div>
    <div class="hero" id="hero">
      <div class="logo-ring"><img src="${LOGO_URI}"/></div>
      <div class="pill">NANDHA ENGINEERING COLLEGE (AUTONOMOUS) • v4.9.4</div>
      <div class="title">Nandha LeetCode Intelligence</div>
      <div class="sub">Full-Stack Competitive Programming Telemetry, Contest Forensics &amp; Mentoring Platform</div>
      <div class="meta">
        <span>563+ Engineers Tracked</span>
        <span>Level 4 Contest Verification</span>
        <span>AST Code Similarity</span>
        <span>Web • Android APK • Windows</span>
      </div>
    </div>
  </body></html>`;
}

const INTRO_TICK = `
  const ease = t => t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2,3)/2;
  const line = document.getElementById('line');
  const hero = document.getElementById('hero');
  const p = f / total;
  if (p < 0.25) {
    const k = ease(p / 0.25);
    line.style.width = (k * 1240) + 'px';
    line.style.opacity = String(0.85 * (1 - k * 0.4));
  } else {
    line.style.opacity = String(Math.max(0, 0.5 - (p - 0.25) * 2));
  }
  const enterK = Math.min(1, Math.max(0, (p - 0.08) / 0.28));
  const exitK = p > 0.86 ? (p - 0.86) / 0.14 : 0;
  hero.style.opacity = String(ease(enterK) * (1 - ease(exitK)));
  hero.style.transform = 'scale(' + (0.95 + 0.05 * ease(enterK)) + ')';
`;

function buildLoginHtml() {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800;900&display=swap">
  <style>${SHARED_STAGE_CSS}
    .field-overlay {
      position:absolute; left:1182px; width:476px; height:48px;
      background:#FFFFFF; border:2px solid #2563EB; border-radius:11px;
      box-shadow:0 0 0 4px rgba(37,99,235,0.14);
      display:flex; align-items:center; padding:0 16px 0 44px;
      font-size:15px; font-weight:600; color:#0F172A; opacity:0; z-index:120;
    }
    #userField { top:437px; }
    #passField { top:535px; letter-spacing:0.18em; font-size:18px; }
    .btn-ring { position:absolute; left:1178px; top:664px; width:484px; height:56px; border-radius:14px; border:2.5px solid #38BDF8; box-shadow:0 0 0 5px rgba(37,99,235,0.22); opacity:0; z-index:130; pointer-events:none; }
  </style></head><body>
    <div class="layer" id="stage"><img class="shot" src="${SHOTS.login}"/></div>
    <div class="field-overlay" id="userField"><span id="userTxt"></span></div>
    <div class="field-overlay" id="passField"><span id="passTxt"></span></div>
    <div class="btn-ring" id="btnRing"></div>
    <div class="click-ripple" id="ripple"></div>
    <div class="mouse-cursor" id="cursor">${SHARED_CURSOR_SVG}</div>
    <div class="caption-bar" id="capBar">
      <span class="cap-pill">01 / AUTHENTICATION</span>
      <span class="cap-title">Zero-Trust Portal Access</span>
      <span class="cap-dot"></span>
      <span class="cap-sub">Password • Email OTP • FIDO2 WebAuthn Passkeys</span>
    </div>
  </body></html>`;
}

const LOGIN_TICK = `
  const ease = t => t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2,3)/2;
  const lerp = (a,b,t) => a + (b-a)*t;
  const p = f / total;
  const cur = document.getElementById('cursor');
  const uF = document.getElementById('userField');
  const uT = document.getElementById('userTxt');
  const pF = document.getElementById('passField');
  const pT = document.getElementById('passTxt');
  const bRing = document.getElementById('btnRing');
  const rip = document.getElementById('ripple');
  const stage = document.getElementById('stage');
  const cap = document.getElementById('capBar');

  const fadeIn = ease(Math.min(1, p / 0.10));
  const fadeOut = p > 0.90 ? ease((p - 0.90) / 0.10) : 0;
  document.body.style.opacity = String(fadeIn * (1 - fadeOut));
  cap.style.opacity = String(fadeIn * (1 - fadeOut));
  cap.style.transform = 'translateX(-50%) translateY(' + lerp(16, 0, fadeIn) + 'px)';

  const fullUser = 'nanthishvaran17';
  const fullPass = '••••••••••••••';

  let cx = 960, cy = 320;
  let rOp = 0, rScale = 0.2, rx = 0, ry = 0;

  if (p < 0.20) {
    const k = ease(p / 0.20);
    cx = lerp(960, 1420, k); cy = lerp(320, 461, k);
  } else if (p < 0.44) {
    cx = 1420; cy = 461;
    uF.style.opacity = '1';
    const tp = Math.min(1, (p - 0.22) / 0.18);
    uT.textContent = fullUser.slice(0, Math.round(tp * fullUser.length));
    if (p < 0.27) {
      const rk = (p - 0.20) / 0.07;
      rx = 1420; ry = 461; rOp = 1 - rk; rScale = 0.3 + rk * 1.1;
    }
  } else if (p < 0.56) {
    uF.style.opacity = '1'; uT.textContent = fullUser;
    const k = ease((p - 0.44) / 0.12);
    cx = 1420; cy = lerp(461, 559, k);
  } else if (p < 0.76) {
    uF.style.opacity = '1'; uT.textContent = fullUser;
    pF.style.opacity = '1';
    cx = 1420; cy = 559;
    const tp = Math.min(1, (p - 0.58) / 0.15);
    pT.textContent = fullPass.slice(0, Math.round(tp * fullPass.length));
    if (p < 0.63) {
      const rk = (p - 0.56) / 0.07;
      rx = 1420; ry = 559; rOp = 1 - rk; rScale = 0.3 + rk * 1.1;
    }
  } else if (p < 0.86) {
    uF.style.opacity = '1'; uT.textContent = fullUser;
    pF.style.opacity = '1'; pT.textContent = fullPass;
    const k = ease((p - 0.76) / 0.10);
    cx = 1420; cy = lerp(559, 692, k);
    bRing.style.opacity = String(k);
  } else {
    uF.style.opacity = '1'; uT.textContent = fullUser;
    pF.style.opacity = '1'; pT.textContent = fullPass;
    cx = 1420; cy = 692;
    bRing.style.opacity = '1';
    const rk = Math.min(1, (p - 0.86) / 0.10);
    rx = 1420; ry = 692; rOp = 1 - rk; rScale = 0.35 + rk * 1.35;
    stage.style.transform = 'scale(' + (1 + rk * 0.025) + ')';
  }

  cur.style.left = cx + 'px';
  cur.style.top = cy + 'px';
  rip.style.left = rx + 'px'; rip.style.top = ry + 'px';
  rip.style.opacity = String(rOp);
  rip.style.transform = 'translate(-50%,-50%) scale(' + rScale + ')';
`;

/**
 * Reusable Interactive Page Scene Builder:
 * Supports primary screenshot -> smooth mouse glide -> focus outline + click ripple -> secondary screen reveal + zoom/pan!
 */
function buildInteractiveSceneHtml({ pill, title, subtitle, shotA, shotB, focusRect }) {
  const fHtml = focusRect
    ? `<div class="focus-ring" id="focusRing" style="left:${focusRect.x - 4}px;top:${focusRect.y - 4}px;width:${focusRect.width + 8}px;height:${focusRect.height + 8}px;"></div>`
    : `<div class="focus-ring" id="focusRing" style="display:none;"></div>`;
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800;900&display=swap">
  <style>${SHARED_STAGE_CSS}</style></head><body>
    <div class="layer" id="layerA"><img class="shot" src="${shotA}"/></div>
    <div class="layer" id="layerB" style="opacity:0;transform:scale(1.015);"><img class="shot" src="${shotB || shotA}"/></div>
    ${fHtml}
    <div class="click-ripple" id="ripple"></div>
    <div class="mouse-cursor" id="cursor">${SHARED_CURSOR_SVG}</div>
    <div class="caption-bar" id="capBar">
      <span class="cap-pill">${pill}</span>
      <span class="cap-title">${title}</span>
      <span class="cap-dot"></span>
      <span class="cap-sub">${subtitle}</span>
    </div>
  </body></html>`;
}

function makeInteractiveTick({ startX, startY, targetX, targetY, clickAt = 0.48, swapAt = 0.52, panB = false }) {
  return `
    const ease = t => t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2,3)/2;
    const lerp = (a,b,t) => a + (b-a)*t;
    const p = f / total;
    const lA = document.getElementById('layerA');
    const lB = document.getElementById('layerB');
    const cur = document.getElementById('cursor');
    const ring = document.getElementById('focusRing');
    const rip = document.getElementById('ripple');
    const cap = document.getElementById('capBar');

    const fadeIn = ease(Math.min(1, p / 0.10));
    const fadeOut = p > 0.90 ? ease((p - 0.90) / 0.10) : 0;
    document.body.style.opacity = String(fadeIn * (1 - fadeOut));
    cap.style.opacity = String(fadeIn * (1 - fadeOut));
    cap.style.transform = 'translateX(-50%) translateY(' + lerp(16, 0, fadeIn) + 'px)';

    // Subtle living motion on Layer A before click
    lA.style.transform = 'scale(' + (1 + Math.min(p, ${swapAt}) * 0.025) + ')';

    const moveEnd = ${clickAt};
    const moveStart = 0.12;
    let cx = ${startX}, cy = ${startY};
    if (p > moveStart && p <= moveEnd) {
      const mk = ease((p - moveStart) / (moveEnd - moveStart));
      cx = lerp(${startX}, ${targetX}, mk);
      cy = lerp(${startY}, ${targetY}, mk);
    } else if (p > moveEnd) {
      cx = ${targetX};
      cy = ${targetY};
    }

    // Hover highlight ring shortly before click
    if (ring && ring.style.display !== 'none') {
      if (p > moveEnd - 0.10 && p < ${swapAt} + 0.05) {
        const hk = Math.min(1, (p - (moveEnd - 0.10)) / 0.08);
        ring.style.opacity = String(hk * (p > ${swapAt} ? 1 - (p - ${swapAt}) / 0.05 : 1));
      } else {
        ring.style.opacity = '0';
      }
    }

    // Click press & ripple right at clickAt
    if (p >= ${clickAt} && p < ${clickAt} + 0.12) {
      const rk = (p - ${clickAt}) / 0.12;
      rip.style.left = '${targetX}px';
      rip.style.top = '${targetY}px';
      rip.style.opacity = String(1 - rk);
      rip.style.transform = 'translate(-50%,-50%) scale(' + (0.25 + rk * 1.4) + ')';
      cur.style.transform = 'scale(' + (rk < 0.35 ? 0.84 : 1) + ')';
    } else {
      rip.style.opacity = '0';
      cur.style.transform = 'scale(1)';
    }

    // Reveal secondary screen smoothly after click
    if (p >= ${swapAt}) {
      const sk = ease(Math.min(1, (p - ${swapAt}) / 0.10));
      lB.style.opacity = String(sk);
      const afterP = (p - ${swapAt}) / (1 - ${swapAt});
      lB.style.transform = ${panB}
        ? 'scale(' + (1.02 - 0.015 * afterP) + ') translateY(' + lerp(0, -14, afterP) + 'px)'
        : 'scale(' + (1.015 - 0.015 * sk + afterP * 0.012) + ')';
      if (p > ${swapAt} + 0.16) {
        cur.style.opacity = String(Math.max(0, 1 - (p - (${swapAt} + 0.16)) / 0.10));
      }
    } else {
      lB.style.opacity = '0';
      cur.style.opacity = '1';
    }

    cur.style.left = cx + 'px';
    cur.style.top = cy + 'px';
  `;
}

function buildFinaleHtml() {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800;900&display=swap">
  <style>${SHARED_STAGE_CSS}
    body { display:flex; align-items:center; justify-content:center; background:#FFFFFF; }
    .bg-glow { position:absolute; width:1700px; height:960px; background:radial-gradient(circle, rgba(248,250,252,1) 0%, rgba(241,245,249,0.5) 60%, #FFFFFF 100%); }
    .card { position:absolute; border-radius:16px; overflow:hidden; background:#FFF; box-shadow:0 32px 64px -16px rgba(15,23,42,0.16), 0 0 0 1px rgba(226,232,240,0.85); }
    .card img { width:100%; height:100%; object-fit:cover; display:block; }
    #c1 { width:720px; height:405px; z-index:10; }
    #c2 { width:720px; height:405px; z-index:11; }
    #c3 { width:720px; height:405px; z-index:12; }
    #c4 { width:720px; height:405px; z-index:13; }
    .monolith {
      position:relative; z-index:50; text-align:center; padding:42px 66px; border-radius:28px;
      background:rgba(255,255,255,0.96); backdrop-filter:blur(22px);
      box-shadow:0 28px 65px -12px rgba(15,23,42,0.18), 0 0 0 1px rgba(226,232,240,0.95);
      display:flex; flex-direction:column; align-items:center; opacity:0; transform:scale(0.92);
    }
    .m-logo { width:92px; height:92px; border-radius:50%; object-fit:contain; margin-bottom:18px; box-shadow:0 8px 20px rgba(15,23,42,0.1); }
    .m-title { font-size:40px; font-weight:900; letter-spacing:-0.03em; color:#0F172A; margin-bottom:8px; }
    .m-sub { font-size:18px; font-weight:700; color:#2563EB; margin-bottom:18px; }
    .m-url { font-size:15px; font-weight:700; color:#334155; background:#F8FAFC; border:1px solid #CBD5E1; padding:9px 22px; border-radius:999px; }
  </style></head><body>
    <div class="bg-glow"></div>
    <div class="card" id="c1"><img src="${SHOTS.dashTop}"/></div>
    <div class="card" id="c2"><img src="${SHOTS.simTop}"/></div>
    <div class="card" id="c3"><img src="${SHOTS.studentProf}"/></div>
    <div class="card" id="c4"><img src="${SHOTS.kioskTop}"/></div>
    <div class="monolith" id="mono">
      <img class="m-logo" src="${LOGO_URI}"/>
      <div class="m-title">Built for Clarity. Powered by Real Data.</div>
      <div class="m-sub">Nandha LeetCode Intelligence v4.9.4 — Nandha Engineering College (Autonomous)</div>
      <div class="m-url">https://nandha-leetcode.duckdns.org</div>
    </div>
  </body></html>`;
}

const FINALE_TICK = `
  const ease = t => t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2,3)/2;
  const lerp = (a,b,t) => a + (b-a)*t;
  const p = f / total;
  const fadeIn = ease(Math.min(1, p / 0.12));
  const cards = [
    { el: document.getElementById('c1'), sx: -660, sy: -360, ex: -480, ey: -240 },
    { el: document.getElementById('c2'), sx: 660,  sy: -360, ex: 480,  ey: -240 },
    { el: document.getElementById('c3'), sx: -660, sy: 360,  ex: -480, ey: 240  },
    { el: document.getElementById('c4'), sx: 660,  sy: 360,  ex: 480,  ey: 240  },
  ];
  const k = ease(Math.min(1, p / 0.72));
  for (const c of cards) {
    c.el.style.opacity = String(fadeIn * 0.85);
    c.el.style.transform = 'translate(' + lerp(c.sx, c.ex, k) + 'px,' + lerp(c.sy, c.ey, k) + 'px) scale(' + lerp(0.95, 0.84, k) + ')';
  }
  const mk = ease(Math.min(1, Math.max(0, (p - 0.14) / 0.35)));
  const mono = document.getElementById('mono');
  mono.style.opacity = String(mk);
  mono.style.transform = 'scale(' + lerp(0.92, 1.0, mk) + ')';
`;

async function main() {
  const audit = JSON.parse(fs.readFileSync(path.join(__dirname, 'audit_report.json'), 'utf-8'));
  const R = audit.rects || {};

  const browser = await chromium.launch({ headless: true });

  const specs = [
    {
      outFilename: 'scene_01_intro.mp4',
      totalFrames: 135, // 4.5s
      html: buildIntroHtml(),
      tickFnStr: INTRO_TICK,
    },
    {
      outFilename: 'scene_02_login.mp4',
      totalFrames: 195, // 6.5s
      html: buildLoginHtml(),
      tickFnStr: LOGIN_TICK,
    },
    {
      outFilename: 'scene_03_dashboard.mp4',
      totalFrames: 255, // 8.5s
      html: buildInteractiveSceneHtml({
        pill: '02 / EXECUTIVE DASHBOARD',
        title: '563 Engineers • 3 Departments • Live Telemetry',
        subtitle: 'Real-time active status & HOD matrix drilldown',
        shotA: SHOTS.dashTop,
        shotB: SHOTS.dashMid,
        focusRect: R.dashDeptCard || { x: 67, y: 659, width: 434, height: 299 },
      }),
      tickFnStr: makeInteractiveTick({
        startX: 1120, startY: 310,
        targetX: (R.dashDeptCard && R.dashDeptCard.cx) || 284,
        targetY: (R.dashDeptCard && R.dashDeptCard.cy) || 808,
        clickAt: 0.44, swapAt: 0.49, panB: true,
      }),
    },
    {
      outFilename: 'scene_04_governance.mp4',
      totalFrames: 225, // 7.5s
      html: buildInteractiveSceneHtml({
        pill: '03 / MENTORSHIP GOVERNANCE',
        title: 'HOD Command Center & Faculty Action Hub',
        subtitle: '1:20 mentee allocation & early-intervention priority queue',
        shotA: SHOTS.hodTop,
        shotB: SHOTS.facTop,
        focusRect: { x: 1620, y: 140, width: 145, height: 42 },
      }),
      tickFnStr: makeInteractiveTick({
        startX: 620, startY: 500,
        targetX: 1692, targetY: 161,
        clickAt: 0.45, swapAt: 0.50, panB: false,
      }),
    },
    {
      outFilename: 'scene_05_contests.mp4',
      totalFrames: 240, // 8.0s
      html: buildInteractiveSceneHtml({
        pill: '04 / CONTEST FORENSICS',
        title: 'Weekly Contest 533 Live Analyzer',
        subtitle: 'Q1–Q4 verification • 249 live solvers • Submission timing audit',
        shotA: SHOTS.contestTop,
        shotB: SHOTS.contestMid,
        focusRect: R.contestTab || { x: 963, y: 252, width: 917, height: 41 },
      }),
      tickFnStr: makeInteractiveTick({
        startX: 480, startY: 420,
        targetX: 1200, targetY: 273,
        clickAt: 0.42, swapAt: 0.48, panB: true,
      }),
    },
    {
      outFilename: 'scene_06_code_similarity.mp4',
      totalFrames: 300, // 10.0s
      html: buildInteractiveSceneHtml({
        pill: '05 / AST CODE SIMILARITY AUDIT',
        title: 'Exact-Copy & Renamed-Clone Detection',
        subtitle: '362 solutions scanned • 31 repeated clusters • Side-by-side comparison',
        shotA: SHOTS.simTop,
        shotB: SHOTS.simModal,
        focusRect: R.simViewCodeBtn || { x: 1562, y: 196, width: 121, height: 31 },
      }),
      tickFnStr: makeInteractiveTick({
        startX: 820, startY: 360,
        targetX: (R.simViewCodeBtn && R.simViewCodeBtn.cx) || 1622,
        targetY: (R.simViewCodeBtn && R.simViewCodeBtn.cy) || 211,
        clickAt: 0.40, swapAt: 0.46, panB: false,
      }),
    },
    {
      outFilename: 'scene_07_growth.mp4',
      totalFrames: 225, // 7.5s
      html: buildInteractiveSceneHtml({
        pill: '06 / GROWTH INTELLIGENCE',
        title: 'Solve Velocity & Time Machine',
        subtitle: 'Difficulty deltas across Today, 7-Day, 30-Day & All-Time cohorts',
        shotA: SHOTS.growthTop,
        shotB: SHOTS.growthMid,
        focusRect: R.growth30dBtn || { x: 238, y: 292, width: 108, height: 38 },
      }),
      tickFnStr: makeInteractiveTick({
        startX: 820, startY: 420,
        targetX: (R.growth30dBtn && R.growth30dBtn.cx) || 292,
        targetY: (R.growth30dBtn && R.growth30dBtn.cy) || 311,
        clickAt: 0.42, swapAt: 0.48, panB: true,
      }),
    },
    {
      outFilename: 'scene_08_student_profile.mp4',
      totalFrames: 270, // 9.0s
      html: buildInteractiveSceneHtml({
        pill: '07 / 360° STUDENT INTELLIGENCE',
        title: 'Master Directory & Algorithmic DSA Radar',
        subtitle: 'College #1 • 2,346 Global Rating • Official Contest History',
        shotA: SHOTS.studentsTop,
        shotB: SHOTS.studentProf,
        focusRect: R.studentViewBtn || { x: 1728, y: 460, width: 29, height: 29 },
      }),
      tickFnStr: makeInteractiveTick({
        startX: 600, startY: 474,
        targetX: (R.studentViewBtn && R.studentViewBtn.cx) || 1742,
        targetY: (R.studentViewBtn && R.studentViewBtn.cy) || 474,
        clickAt: 0.38, swapAt: 0.44, panB: false,
      }),
    },
    {
      outFilename: 'scene_09_compare_placement.mp4',
      totalFrames: 225, // 7.5s
      html: buildInteractiveSceneHtml({
        pill: '08 / BENCHMARK & PLACEMENT STUDIO',
        title: 'Student Versus Arena & HR Hiring Portal',
        subtitle: 'Head-to-head comparison & 563-candidate placement eligibility filters',
        shotA: SHOTS.compareTop,
        shotB: SHOTS.hrTop,
        focusRect: { x: 1510, y: 150, width: 320, height: 46 },
      }),
      tickFnStr: makeInteractiveTick({
        startX: 960, startY: 500,
        targetX: 1650, targetY: 173,
        clickAt: 0.45, swapAt: 0.50, panB: false,
      }),
    },
    {
      outFilename: 'scene_10_reports.mp4',
      totalFrames: 225, // 7.5s
      html: buildInteractiveSceneHtml({
        pill: '09 / REPORTING & EVIDENCE',
        title: 'Universal Reports & One-Click Previews',
        subtitle: '15-sheet Excel workbooks & HMAC-verified PDF summaries',
        shotA: SHOTS.repTop,
        shotB: SHOTS.repPrev,
        focusRect: R.reportPreviewBtn || { x: 1690, y: 626, width: 172, height: 41 },
      }),
      tickFnStr: makeInteractiveTick({
        startX: 960, startY: 460,
        targetX: (R.reportPreviewBtn && R.reportPreviewBtn.cx) || 1775,
        targetY: (R.reportPreviewBtn && R.reportPreviewBtn.cy) || 647,
        clickAt: 0.40, swapAt: 0.46, panB: false,
      }),
    },
    {
      outFilename: 'scene_11_ops_kiosk.mp4',
      totalFrames: 210, // 7.0s
      html: buildInteractiveSceneHtml({
        pill: '10 / OPERATIONS & 4K KIOSK',
        title: 'Live System Operations & Campus Leaderboard',
        subtitle: '71,958+ institutional solves • Gold / Silver / Bronze podium',
        shotA: SHOTS.sysTop,
        shotB: SHOTS.kioskTop,
        focusRect: R.sysExpandBtn || { x: 1700, y: 356, width: 165, height: 40 },
      }),
      tickFnStr: makeInteractiveTick({
        startX: 1120, startY: 376,
        targetX: (R.sysExpandBtn && R.sysExpandBtn.cx) || 1783,
        targetY: (R.sysExpandBtn && R.sysExpandBtn.cy) || 376,
        clickAt: 0.42, swapAt: 0.48, panB: false,
      }),
    },
    {
      outFilename: 'scene_12_finale.mp4',
      totalFrames: 195, // 6.5s
      html: buildFinaleHtml(),
      tickFnStr: FINALE_TICK,
    },
  ];

  for (const sc of specs) {
    await renderHtmlFramesToMp4(browser, sc);
  }

  await browser.close();
  console.log('[ALL 12 SCENES RENDERED]');
}

main().catch(err => {
  console.error('[RENDER ERROR]', err);
  process.exit(1);
});
