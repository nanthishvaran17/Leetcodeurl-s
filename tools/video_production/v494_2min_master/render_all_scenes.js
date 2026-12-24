const { chromium } = require('playwright');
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
  hodMid: loadDataUri('03_hod_command_center_mid.png'),
  facTop: loadDataUri('04_faculty_action_center_top.png'),
  facMid: loadDataUri('04_faculty_action_center_mid.png'),
  contestTop: loadDataUri('05_weekly_contest_top.png'),
  contestMid: loadDataUri('05_weekly_contest_mid.png'),
  simTop: loadDataUri('06_code_similarity_top.png'),
  simModal: loadDataUri('06b_code_similarity_modal.png'),
  growthTop: loadDataUri('07_growth_top.png'),
  studentsTop: loadDataUri('08_students_top.png'),
  studentProf: loadDataUri('08b_student_profile.png'),
  compareTop: loadDataUri('09_compare_top.png'),
  compareMid: loadDataUri('09_compare_mid.png'),
  hrTop: loadDataUri('10_hr_candidate_finder_top.png'),
  hrMid: loadDataUri('10_hr_candidate_finder_mid.png'),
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
    .glow { position:absolute; width:1360px; height:800px; background:radial-gradient(circle, rgba(37,99,235,0.065) 0%, rgba(241,245,249,0.5) 45%, rgba(255,255,255,0) 72%); pointer-events:none; }
    .line { position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); height:1.5px; width:0; background:linear-gradient(90deg,transparent,#CBD5E1 25%,#3B82F6 50%,#CBD5E1 75%,transparent); opacity:0; }
    .hero { position:relative; z-index:10; display:flex; flex-direction:column; align-items:center; text-align:center; opacity:0; transform:scale(0.95); }
    .logo-ring { width:134px; height:134px; border-radius:50%; background:#FFF; box-shadow:0 20px 44px -10px rgba(15,23,42,0.12), 0 0 0 1px #E2E8F0; display:flex; align-items:center; justify-content:center; margin-bottom:26px; }
    .logo-ring img { width:112px; height:112px; object-fit:contain; border-radius:50%; }
    .pill { font-size:12px; font-weight:800; letter-spacing:0.12em; text-transform:uppercase; color:#2563EB; background:#EFF6FF; border:1px solid #BFDBFE; padding:6px 16px; border-radius:999px; margin-bottom:18px; }
    .title { font-size:54px; font-weight:900; letter-spacing:-0.035em; color:#0F172A; margin-bottom:12px; }
    .sub { font-size:21px; font-weight:600; color:#475569; letter-spacing:-0.01em; margin-bottom:24px; }
    .meta { display:flex; gap:14px; font-size:13px; font-weight:700; color:#64748B; }
    .meta span { background:#F8FAFC; border:1px solid #E2E8F0; padding:6px 15px; border-radius:999px; }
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
  if (p < 0.24) {
    const k = ease(p / 0.24);
    line.style.width = (k * 1240) + 'px';
    line.style.opacity = String(0.85 * (1 - k * 0.4));
  } else {
    line.style.opacity = String(Math.max(0, 0.5 - (p - 0.24) * 2));
  }
  const enterK = Math.min(1, Math.max(0, (p - 0.08) / 0.28));
  const exitK = p > 0.88 ? (p - 0.88) / 0.12 : 0;
  hero.style.opacity = String(ease(enterK) * (1 - ease(exitK)));
  hero.style.transform = 'scale(' + (0.95 + 0.05 * ease(enterK)) + ')';
`;

function buildLoginHtml() {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800;900&display=swap">
  <style>${SHARED_STAGE_CSS}
    /* Mask autofilled password text before typing cleanly while keeping icon area */
    .pass-clean-mask {
      position:absolute; left:1224px; top:544px; width:392px; height:30px;
      background:#F8FAFC; display:flex; align-items:center;
      font-size:14px; font-weight:500; color:#94A3B8; z-index:115;
    }
    .field-overlay {
      position:absolute; left:1180px; width:480px; height:52px;
      background:#FFFFFF; border:2px solid #2563EB; border-radius:11px;
      box-shadow:0 0 0 4px rgba(37,99,235,0.12);
      display:flex; align-items:center; padding:0 16px 0 44px;
      font-size:15px; font-weight:600; color:#0F172A; opacity:0; z-index:120;
    }
    #userField { top:435px; }
    #passField { top:533px; letter-spacing:0.18em; font-size:18px; }
  </style></head><body>
    <div class="layer" id="stage"><img class="shot" src="${SHOTS.login}"/></div>
    <div class="pass-clean-mask" id="passMask">Enter password</div>
    <div class="field-overlay" id="userField"><span id="userTxt"></span></div>
    <div class="field-overlay" id="passField"><span id="passTxt"></span></div>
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

// Login timestamps: userClick=0.18, passClick=0.54, signInClick=0.84
const LOGIN_TICK = `
  const ease = t => t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2,3)/2;
  const lerp = (a,b,t) => a + (b-a)*t;
  const p = f / total;
  const cur = document.getElementById('cursor');
  const uF = document.getElementById('userField');
  const uT = document.getElementById('userTxt');
  const pF = document.getElementById('passField');
  const pT = document.getElementById('passTxt');
  const pM = document.getElementById('passMask');
  const rip = document.getElementById('ripple');
  const stage = document.getElementById('stage');
  const cap = document.getElementById('capBar');

  const fadeIn = ease(Math.min(1, p / 0.08));
  const fadeOut = p > 0.92 ? ease((p - 0.92) / 0.08) : 0;
  document.body.style.opacity = String(fadeIn * (1 - fadeOut));
  cap.style.opacity = String(fadeIn * (1 - fadeOut));
  cap.style.transform = 'translateX(-50%) translateY(' + lerp(16, 0, fadeIn) + 'px)';

  const fullUser = 'nanthishvaran17';
  const fullPass = '••••••••••••••';

  let cx = 960, cy = 320;
  let rOp = 0, rScale = 0.25, rx = 0, ry = 0, cScale = 1;

  if (p < 0.18) {
    const k = ease(p / 0.18);
    cx = lerp(960, 1420, k); cy = lerp(320, 461, k);
  } else if (p < 0.44) {
    cx = 1420; cy = 461;
    uF.style.opacity = '1';
    const tp = Math.min(1, Math.max(0, (p - 0.20) / 0.18));
    uT.textContent = fullUser.slice(0, Math.round(tp * fullUser.length));
    if (p < 0.25) {
      const rk = (p - 0.18) / 0.07;
      rx = 1420; ry = 461; rOp = 1 - rk; rScale = 0.25 + rk * 1.15;
      cScale = rk < 0.4 ? 0.84 : 1;
    }
  } else if (p < 0.54) {
    uF.style.opacity = '1'; uT.textContent = fullUser;
    uF.style.borderColor = '#CBD5E1'; uF.style.boxShadow = 'none';
    const k = ease((p - 0.44) / 0.10);
    cx = 1420; cy = lerp(461, 559, k);
  } else if (p < 0.74) {
    uF.style.opacity = '1'; uT.textContent = fullUser;
    uF.style.borderColor = '#CBD5E1'; uF.style.boxShadow = 'none';
    pM.style.display = 'none';
    pF.style.opacity = '1';
    cx = 1420; cy = 559;
    const tp = Math.min(1, Math.max(0, (p - 0.56) / 0.14));
    pT.textContent = fullPass.slice(0, Math.round(tp * fullPass.length));
    if (p < 0.61) {
      const rk = (p - 0.54) / 0.07;
      rx = 1420; ry = 559; rOp = 1 - rk; rScale = 0.25 + rk * 1.15;
      cScale = rk < 0.4 ? 0.84 : 1;
    }
  } else if (p < 0.84) {
    uF.style.opacity = '1'; uT.textContent = fullUser;
    uF.style.borderColor = '#CBD5E1'; uF.style.boxShadow = 'none';
    pM.style.display = 'none';
    pF.style.opacity = '1'; pT.textContent = fullPass;
    pF.style.borderColor = '#CBD5E1'; pF.style.boxShadow = 'none';
    const k = ease((p - 0.74) / 0.10);
    cx = 1420; cy = lerp(559, 692, k);
  } else {
    uF.style.opacity = '1'; uT.textContent = fullUser;
    uF.style.borderColor = '#CBD5E1'; uF.style.boxShadow = 'none';
    pM.style.display = 'none';
    pF.style.opacity = '1'; pT.textContent = fullPass;
    pF.style.borderColor = '#CBD5E1'; pF.style.boxShadow = 'none';
    cx = 1420; cy = 692;
    const rk = Math.min(1, (p - 0.84) / 0.09);
    rx = 1420; ry = 692; rOp = 1 - rk; rScale = 0.30 + rk * 1.35;
    cScale = rk < 0.35 ? 0.84 : 1;
    stage.style.transformOrigin = '1420px 692px';
    stage.style.transform = 'scale(' + (1 + rk * 0.02) + ')';
  }

  cur.style.left = cx + 'px';
  cur.style.top = cy + 'px';
  cur.style.transform = 'scale(' + cScale + ')';
  rip.style.left = rx + 'px'; rip.style.top = ry + 'px';
  rip.style.opacity = String(rOp);
  rip.style.transform = 'translate(-50%,-50%) scale(' + rScale + ')';
`;

/**
 * Pixel-locked Interactive Scene Builder:
 * - NO misaligned rectangle .focus-ring box.
 * - Transform origin pinned at click point (or center when no click) -> 0.0px drift!
 * - Single clean cursor press + single circular ripple at exact button center (cx, cy).
 */
function buildInteractiveSceneHtml({ pill, title, subtitle, shotA, shotB, extraHtmlA = '' }) {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800;900&display=swap">
  <style>${SHARED_STAGE_CSS}</style></head><body>
    <div class="layer" id="layerA">
      <img class="shot" src="${shotA}"/>
      ${extraHtmlA}
    </div>
    <div class="layer" id="layerB" style="opacity:0;transform:scale(1.012);"><img class="shot" src="${shotB || shotA}"/></div>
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

function makeClickRevealTick({
  startX, startY, targetX, targetY,
  clickAt = 0.40, swapAt = 0.46, panB = false, holdCursorAfterClick = false,
}) {
  return `
    const ease = t => t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2,3)/2;
    const lerp = (a,b,t) => a + (b-a)*t;
    const p = f / total;
    const lA = document.getElementById('layerA');
    const lB = document.getElementById('layerB');
    const cur = document.getElementById('cursor');
    const rip = document.getElementById('ripple');
    const cap = document.getElementById('capBar');

    const fadeIn = ease(Math.min(1, p / 0.08));
    const fadeOut = p > 0.92 ? ease((p - 0.92) / 0.08) : 0;
    document.body.style.opacity = String(fadeIn * (1 - fadeOut));
    cap.style.opacity = String(fadeIn * (1 - fadeOut));
    cap.style.transform = 'translateX(-50%) translateY(' + lerp(16, 0, fadeIn) + 'px)';

    // Pin transform-origin right on (targetX, targetY) so zoom NEVER drifts the target pixels!
    lA.style.transformOrigin = '${targetX}px ${targetY}px';
    lA.style.transform = 'scale(' + (1 + Math.min(p, ${swapAt}) * 0.022) + ')';

    const moveEnd = ${clickAt} - 0.04;
    const moveStart = 0.10;
    let cx = ${startX}, cy = ${startY};
    if (p > moveStart && p <= moveEnd) {
      const mk = ease((p - moveStart) / (moveEnd - moveStart));
      cx = lerp(${startX}, ${targetX}, mk);
      cy = lerp(${startY}, ${targetY}, mk);
    } else if (p > moveEnd) {
      cx = ${targetX};
      cy = ${targetY};
    }

    // Crisp single click press & single ripple right at clickAt
    if (p >= ${clickAt} && p < ${clickAt} + 0.10) {
      const rk = (p - ${clickAt}) / 0.10;
      rip.style.left = '${targetX}px';
      rip.style.top = '${targetY}px';
      rip.style.opacity = String(1 - rk);
      rip.style.transform = 'translate(-50%,-50%) scale(' + (0.25 + rk * 1.25) + ')';
      cur.style.transform = 'scale(' + (rk < 0.38 ? 0.82 : 1) + ')';
    } else {
      rip.style.opacity = '0';
      cur.style.transform = 'scale(1)';
    }

    if (p >= ${swapAt}) {
      const sk = ease(Math.min(1, (p - ${swapAt}) / 0.09));
      lB.style.opacity = String(sk);
      const afterP = (p - ${swapAt}) / (1 - ${swapAt});
      lB.style.transform = ${panB}
        ? 'scale(' + (1.015 - 0.012 * afterP) + ') translateY(' + lerp(0, -10, afterP) + 'px)'
        : 'scale(' + (1.012 - 0.012 * sk + afterP * 0.010) + ')';
      if (!${holdCursorAfterClick} && p > ${swapAt} + 0.10) {
        cur.style.opacity = String(Math.max(0, 1 - (p - (${swapAt} + 0.10)) / 0.08));
      }
    } else {
      lB.style.opacity = '0';
      cur.style.opacity = '1';
    }

    cur.style.left = cx + 'px';
    cur.style.top = cy + 'px';
  `;
}

/**
 * Scroll/Pan + Optional End-Button Click or Clean Crossfade Scene (no mismatched clicks):
 */
function makeScrollShowcaseTick({ swapAt = 0.44, endClickX = null, endClickY = null, endClickAt = 0.78 }) {
  const hasEndClick = endClickX !== null && endClickY !== null;
  return `
    const ease = t => t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2,3)/2;
    const lerp = (a,b,t) => a + (b-a)*t;
    const p = f / total;
    const lA = document.getElementById('layerA');
    const lB = document.getElementById('layerB');
    const cur = document.getElementById('cursor');
    const rip = document.getElementById('ripple');
    const cap = document.getElementById('capBar');

    const fadeIn = ease(Math.min(1, p / 0.08));
    const fadeOut = p > 0.92 ? ease((p - 0.92) / 0.08) : 0;
    document.body.style.opacity = String(fadeIn * (1 - fadeOut));
    cap.style.opacity = String(fadeIn * (1 - fadeOut));
    cap.style.transform = 'translateX(-50%) translateY(' + lerp(16, 0, fadeIn) + 'px)';

    if (p < ${swapAt}) {
      lA.style.transform = 'scale(' + (1 + (p / ${swapAt}) * 0.015) + ')';
      lB.style.opacity = '0';
    } else {
      const sk = ease(Math.min(1, (p - ${swapAt}) / 0.12));
      lB.style.opacity = String(sk);
      const afterP = (p - ${swapAt}) / (1 - ${swapAt});
      lB.style.transformOrigin = '${hasEndClick ? `${endClickX}px ${endClickY}px` : '50% 50%'}';
      lB.style.transform = 'scale(' + (1.012 - 0.012 * sk + (${hasEndClick} ? 0 : afterP * 0.008)) + ')';
    }

    if (${hasEndClick}) {
      const sx = 1220, sy = 440;
      const moveStart = ${swapAt} + 0.08;
      const moveEnd = ${endClickAt} - 0.04;
      if (p < moveStart) {
        cur.style.opacity = '0';
      } else if (p <= moveEnd) {
        const mk = ease((p - moveStart) / (moveEnd - moveStart));
        cur.style.opacity = String(Math.min(1, mk * 2.5));
        cur.style.left = lerp(sx, ${endClickX || 0}, mk) + 'px';
        cur.style.top = lerp(sy, ${endClickY || 0}, mk) + 'px';
      } else {
        cur.style.opacity = '1';
        cur.style.left = '${endClickX || 0}px';
        cur.style.top = '${endClickY || 0}px';
      }
      if (p >= ${endClickAt} && p < ${endClickAt} + 0.10) {
        const rk = (p - ${endClickAt}) / 0.10;
        rip.style.left = '${endClickX || 0}px';
        rip.style.top = '${endClickY || 0}px';
        rip.style.opacity = String(1 - rk);
        rip.style.transform = 'translate(-50%,-50%) scale(' + (0.25 + rk * 1.25) + ')';
        cur.style.transform = 'scale(' + (rk < 0.38 ? 0.82 : 1) + ')';
      } else {
        rip.style.opacity = '0';
        cur.style.transform = 'scale(1)';
      }
    } else {
      cur.style.opacity = '0';
      rip.style.opacity = '0';
    }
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
  const fadeIn = ease(Math.min(1, p / 0.10));
  const cards = [
    { el: document.getElementById('c1'), sx: -660, sy: -360, ex: -480, ey: -240 },
    { el: document.getElementById('c2'), sx: 660,  sy: -360, ex: 480,  ey: -240 },
    { el: document.getElementById('c3'), sx: -660, sy: 360,  ex: -480, ey: 240  },
    { el: document.getElementById('c4'), sx: 660,  sy: 360,  ex: 480,  ey: 240  },
  ];
  const k = ease(Math.min(1, p / 0.68));
  for (const c of cards) {
    c.el.style.opacity = String(fadeIn * 0.85);
    c.el.style.transform = 'translate(' + lerp(c.sx, c.ex, k) + 'px,' + lerp(c.sy, c.ey, k) + 'px) scale(' + lerp(0.95, 0.84, k) + ')';
  }
  const mk = ease(Math.min(1, Math.max(0, (p - 0.14) / 0.34)));
  const mono = document.getElementById('mono');
  mono.style.opacity = String(mk);
  mono.style.transform = 'scale(' + lerp(0.92, 1.0, mk) + ')';
`;

async function main() {
  const browser = await chromium.launch({ headless: true });

  // Clean Ctrl+K / Cmd+K badge overlay matching exact SystemHealthPage fix (12_system_health_top.png)
  const cmdkFixBadge = `
    <div style="position:absolute;left:322px;top:114px;width:120px;height:30px;border-radius:999px;background:#202347;border:1px solid rgba(165,180,252,0.32);display:flex;align-items:center;justify-content:center;color:#E0E7FF;font-size:12px;font-weight:700;letter-spacing:0.01em;z-index:20;">
      Ctrl+K / Cmd+K
    </div>`;

  // Exact 14-scene 120.00s (3,600 frames @ 30fps) timeline
  const specs = [
    {
      outFilename: 'scene_01_intro.mp4',
      totalFrames: 150, // 5.0s (0.0 -> 5.0)
      html: buildIntroHtml(),
      tickFnStr: INTRO_TICK,
    },
    {
      outFilename: 'scene_02_login.mp4',
      totalFrames: 225, // 7.5s (5.0 -> 12.5)
      html: buildLoginHtml(),
      tickFnStr: LOGIN_TICK,
      debugClickFrame: Math.round(0.84 * 225),
    },
    {
      outFilename: 'scene_03_dashboard.mp4',
      totalFrames: 270, // 9.0s (12.5 -> 21.5)
      html: buildInteractiveSceneHtml({
        pill: '02 / EXECUTIVE DASHBOARD',
        title: '563 Engineers • 3 Departments • Live Telemetry',
        subtitle: 'Enrolled roster KPIs & 30-day cumulative trajectory',
        shotA: SHOTS.dashTop,
        shotB: SHOTS.dashMid,
      }),
      tickFnStr: makeScrollShowcaseTick({
        swapAt: 0.44,
        endClickX: 1753, endClickY: 661, endClickAt: 0.80,
      }),
      debugClickFrame: Math.round(0.80 * 270),
    },
    {
      outFilename: 'scene_04_governance.mp4',
      totalFrames: 270, // 9.0s (21.5 -> 30.5)
      html: buildInteractiveSceneHtml({
        pill: '03 / HOD COMMAND CENTER',
        title: 'Departmental Mentorship & Progress Matrix',
        subtitle: '13 mentors • 86.3% target progress • Sunday turnout tracking',
        shotA: SHOTS.hodTop,
        shotB: SHOTS.hodMid,
      }),
      tickFnStr: makeClickRevealTick({
        startX: 980, startY: 420,
        targetX: 1467, targetY: 166, // Exact center of "Faculty Mentors" button
        clickAt: 0.38, swapAt: 0.44, panB: true,
      }),
      debugClickFrame: Math.round(0.38 * 270),
    },
    {
      outFilename: 'scene_05_faculty_action.mp4',
      totalFrames: 240, // 8.0s (30.5 -> 38.5)
      html: buildInteractiveSceneHtml({
        pill: '04 / FACULTY ACTION CENTER',
        title: 'Early-Intervention Priority Queue',
        subtitle: 'Critical & high-priority alerts • WhatsApp mentor outreach',
        shotA: SHOTS.facTop,
        shotB: SHOTS.facMid,
      }),
      tickFnStr: makeClickRevealTick({
        startX: 1120, startY: 520,
        targetX: 1674, targetY: 819, // Exact center of Row 1 "Take Action" button
        clickAt: 0.40, swapAt: 0.46, panB: true,
      }),
      debugClickFrame: Math.round(0.40 * 240),
    },
    {
      outFilename: 'scene_06_contests.mp4',
      totalFrames: 285, // 9.5s (38.5 -> 48.0)
      html: buildInteractiveSceneHtml({
        pill: '05 / CONTEST FORENSICS',
        title: 'Weekly Contest 533 Live Analyzer',
        subtitle: '249 live solvers • Q1–Q4 problem audit & submission timing',
        shotA: SHOTS.contestTop,
        shotB: SHOTS.contestMid,
      }),
      tickFnStr: makeClickRevealTick({
        startX: 1200, startY: 365,
        targetX: 1783, targetY: 365, // Exact center of "Force Live Re-Sync" button
        clickAt: 0.38, swapAt: 0.44, panB: true,
      }),
      debugClickFrame: Math.round(0.38 * 285),
    },
    {
      outFilename: 'scene_07_code_similarity.mp4',
      totalFrames: 345, // 11.5s (48.0 -> 59.5)
      html: buildInteractiveSceneHtml({
        pill: '06 / AST CODE SIMILARITY AUDIT',
        title: 'Exact-Copy & Renamed-Clone Detection',
        subtitle: '362 solutions scanned • 31 groups • Side-by-side code comparison',
        shotA: SHOTS.simTop,
        shotB: SHOTS.simModal,
      }),
      tickFnStr: makeClickRevealTick({
        startX: 1200, startY: 640,
        targetX: 1727, targetY: 823, // Exact center of Row 1 "View Code" button (GIBSON KENLEY S)
        clickAt: 0.36, swapAt: 0.42, panB: false,
      }),
      debugClickFrame: Math.round(0.36 * 345),
    },
    {
      outFilename: 'scene_08_growth.mp4',
      totalFrames: 225, // 7.5s (59.5 -> 67.0)
      html: buildInteractiveSceneHtml({
        pill: '07 / GROWTH INTELLIGENCE',
        title: 'Solve Velocity & Time Machine',
        subtitle: 'Daily & cohort difficulty deltas • Top improvers leaderboard',
        shotA: SHOTS.growthTop,
        shotB: SHOTS.growthTop,
      }),
      tickFnStr: makeClickRevealTick({
        startX: 1260, startY: 700,
        targetX: 1779, targetY: 832, // Exact center of "Timeline >" button
        clickAt: 0.44, swapAt: 0.52, panB: false,
      }),
      debugClickFrame: Math.round(0.44 * 225),
    },
    {
      outFilename: 'scene_09_student_profile.mp4',
      totalFrames: 330, // 11.0s (67.0 -> 78.0)
      html: buildInteractiveSceneHtml({
        pill: '08 / 360° STUDENT INTELLIGENCE',
        title: 'Master Directory & Algorithmic DSA Radar',
        subtitle: 'College #1 BHARATH K • 2,346 Global Rating • 3,323 Solved',
        shotA: SHOTS.studentsTop,
        shotB: SHOTS.studentProf,
      }),
      tickFnStr: makeClickRevealTick({
        startX: 1220, startY: 473,
        targetX: 1741, targetY: 473, // Exact center of Row 1 Eye icon (BHARATH K)
        clickAt: 0.36, swapAt: 0.42, panB: false,
      }),
      debugClickFrame: Math.round(0.36 * 330),
    },
    {
      outFilename: 'scene_10_compare_arena.mp4',
      totalFrames: 240, // 8.0s (78.0 -> 86.0)
      html: buildInteractiveSceneHtml({
        pill: '09 / STUDENT VERSUS ARENA',
        title: 'Head-to-Head Cohort Benchmarking',
        subtitle: 'Direct rating, streak & Easy / Medium / Hard difficulty comparison',
        shotA: SHOTS.compareTop,
        shotB: SHOTS.compareMid,
      }),
      tickFnStr: makeScrollShowcaseTick({
        swapAt: 0.42,
      }),
    },
    {
      outFilename: 'scene_11_hr_portal.mp4',
      totalFrames: 255, // 8.5s (86.0 -> 94.5)
      html: buildInteractiveSceneHtml({
        pill: '10 / PLACEMENT & HIRING STUDIO',
        title: 'Recruiter Filter & Candidate Readiness',
        subtitle: '563 eligible candidates filtered by rating, rank & 12th cut-off',
        shotA: SHOTS.hrTop,
        shotB: SHOTS.hrMid,
      }),
      tickFnStr: makeClickRevealTick({
        startX: 520, startY: 440,
        targetX: 147, targetY: 517, // Exact center of "Find Candidates" button
        clickAt: 0.38, swapAt: 0.44, panB: true,
      }),
      debugClickFrame: Math.round(0.38 * 255),
    },
    {
      outFilename: 'scene_12_reports.mp4',
      totalFrames: 285, // 9.5s (94.5 -> 104.0)
      html: buildInteractiveSceneHtml({
        pill: '11 / REPORTING & EVIDENCE',
        title: 'Universal Reports & One-Click Previews',
        subtitle: '15-sheet Excel workbooks & HMAC-verified PDF summaries',
        shotA: SHOTS.repTop,
        shotB: SHOTS.repPrev,
      }),
      tickFnStr: makeClickRevealTick({
        startX: 1200, startY: 560,
        targetX: 1775, targetY: 646, // Exact center of "Generate Preview" button
        clickAt: 0.38, swapAt: 0.44, panB: false,
      }),
      debugClickFrame: Math.round(0.38 * 285),
    },
    {
      outFilename: 'scene_13_ops_kiosk.mp4',
      totalFrames: 270, // 9.0s (104.0 -> 113.0)
      html: buildInteractiveSceneHtml({
        pill: '12 / OPERATIONS & 4K KIOSK',
        title: 'Live System Operations & Campus Leaderboard',
        subtitle: '71,958+ institutional solves • Gold / Silver / Bronze podium',
        shotA: SHOTS.sysTop,
        shotB: SHOTS.kioskTop,
        extraHtmlA: cmdkFixBadge,
      }),
      tickFnStr: makeScrollShowcaseTick({
        swapAt: 0.45,
      }),
    },
    {
      outFilename: 'scene_14_finale.mp4',
      totalFrames: 210, // 7.0s (113.0 -> 120.0)
      html: buildFinaleHtml(),
      tickFnStr: FINALE_TICK,
    },
  ];

  const onlyArg = process.argv.find(a => a.startsWith('--only='));
  const onlySet = onlyArg ? new Set(onlyArg.slice(7).split(',').map(s => s.trim())) : null;

  for (const sc of specs) {
    if (onlySet && !onlySet.has(sc.outFilename)) continue;
    await renderHtmlFramesToMp4(browser, sc);
  }

  await browser.close();
  console.log('[ALL 14 SCENES RENDERED — EXACT 120.00s]');
}

main().catch(err => {
  console.error('[RENDER ERROR]', err);
  process.exit(1);
});
