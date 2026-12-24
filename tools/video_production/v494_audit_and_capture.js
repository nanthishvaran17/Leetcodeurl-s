const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE_URL = 'https://nandha-leetcode.duckdns.org';
const OUT_DIR = path.resolve(__dirname, 'v494_90s_master');
const CAP_DIR = path.join(OUT_DIR, 'captures');
const TMP_AUTH_DIR = 'C:\\Users\\Nanth\\.gemini\\antigravity\\brain\\984f9d59-640b-4c4d-b5b4-09abb19de4fe\\scratch';
const TMP_AUTH_FILE = path.join(TMP_AUTH_DIR, 'live_auth_tmp.json');
fs.mkdirSync(CAP_DIR, { recursive: true });
fs.mkdirSync(TMP_AUTH_DIR, { recursive: true });

async function dismissModals(page) {
  for (let pass = 0; pass < 3; pass++) {
    let clicked = false;
    for (const sel of [
      'button:text-is("Skip")',
      'button:has-text("Skip Tour")',
      'button:has-text("Maybe Later")',
      'button:has-text("Not Now")',
      'button:has-text("Got it")',
    ]) {
      try {
        const btn = page.locator(sel).first();
        if (await btn.isVisible({ timeout: 250 })) {
          await btn.click();
          await page.waitForTimeout(350);
          clicked = true;
        }
      } catch (_) {}
    }
    if (!clicked) break;
  }
}

async function enforceLightMode(page) {
  await page.evaluate(() => {
    localStorage.setItem('theme', 'light');
    localStorage.setItem('nec_theme_mode', 'light');
    localStorage.setItem('theme_user_set', 'true');
    localStorage.setItem('nec_hero_theme', 'daylight');
    localStorage.setItem('nec_whats_new_seen_version', '4.9.4');
    localStorage.setItem('pwa_prompt_dismissed_at', String(Date.now()));
    localStorage.setItem('biometric_app_lock', 'false');
    document.documentElement.classList.remove('dark');
  });
}

async function waitForPageDataReady(page, routeKey, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await dismissModals(page);
    const state = await page.evaluate((key) => {
      const txt = document.body.innerText || '';
      const hasSpinner = Array.from(document.querySelectorAll('.animate-spin')).some(el => {
        const r = el.getBoundingClientRect();
        return r.width > 12 && r.height > 12;
      });
      const busyPhrases = [
        'Loading HOD Command Center...',
        'Aggregating Intervention Queue...',
        'Comparing normalized syntax & AST fingerprints',
        'Calculating verified growth metrics',
        'Scanning candidate database...',
      ];
      const stillLoading = busyPhrases.some(p => txt.includes(p));
      const rowCount = document.querySelectorAll('table tbody tr').length;
      if (key === '05_weekly_contest') {
        const zeroBadge = txt.includes('Showing 0 Students') && txt.includes('No participation records found');
        if (zeroBadge && hasSpinner) return { ready: false, reason: 'contest_spinning' };
        return { ready: rowCount > 0 || !zeroBadge, rowCount, stillLoading, hasSpinner };
      }
      if (key === '03_hod_command_center') {
        return { ready: !stillLoading && txt.length > 450, len: txt.length, stillLoading };
      }
      if (key === '04_faculty_action_center') {
        return { ready: !stillLoading && txt.length > 550, len: txt.length, stillLoading };
      }
      if (key === '06_code_similarity') {
        return { ready: !stillLoading && !hasSpinner && (txt.includes('CL-Q') || txt.includes('Repeated')), len: txt.length };
      }
      if (key === '07_growth') {
        return { ready: !stillLoading && (rowCount > 0 || txt.includes('Biggest Improvers')), len: txt.length };
      }
      if (key === '10_hr_candidate_finder') {
        return { ready: !stillLoading && !txt.includes('Searching Candidates...'), len: txt.length };
      }
      return { ready: !stillLoading && !hasSpinner, len: txt.length };
    }, routeKey);

    if (state.ready) {
      await page.waitForTimeout(700);
      await dismissModals(page);
      return state;
    }
    await page.waitForTimeout(500);
  }
  await dismissModals(page);
  return { ready: false, timedOut: true };
}

async function inspectPageHealth(page, name) {
  return await page.evaluate((pageName) => {
    const imgs = Array.from(document.querySelectorAll('img'));
    const brokenImgs = imgs.filter(i => i.complete && i.naturalWidth === 0).map(i => i.src || i.alt);
    const bodyText = (document.body.innerText || '').trim();
    const hasOverflowX = document.documentElement.scrollWidth > window.innerWidth + 6;
    const h1 = document.querySelector('h1')?.innerText?.trim() || '';
    const errorsVisible = Array.from(document.querySelectorAll('[role="alert"]'))
      .map(el => (el.innerText || '').trim())
      .filter(Boolean)
      .slice(0, 3);
    return {
      pageName,
      url: window.location.href,
      h1,
      textLen: bodyText.length,
      brokenImgs,
      hasOverflowX,
      scrollHeight: document.body.scrollHeight,
      errorsVisible,
    };
  }, name);
}

async function getRect(page, selectorList) {
  for (const sel of selectorList) {
    try {
      const loc = page.locator(sel).first();
      if (await loc.isVisible({ timeout: 500 })) {
        const box = await loc.boundingBox();
        if (box && box.width > 0 && box.height > 0 && box.height < 600) {
          return {
            selector: sel,
            x: Math.round(box.x),
            y: Math.round(box.y),
            width: Math.round(box.width),
            height: Math.round(box.height),
            cx: Math.round(box.x + box.width / 2),
            cy: Math.round(box.y + box.height / 2),
          };
        }
      }
    } catch (_) {}
  }
  return null;
}

async function obtainInteractiveAuth() {
  console.log('[LOGIN WINDOW] Opening visible Chromium at', BASE_URL);
  console.log('[LOGIN WINDOW] Please sign in inside the opened browser window...');
  const browser = await chromium.launch({
    headless: false,
    args: ['--window-size=1280,820'],
  });
  const context = await browser.newContext({
    viewport: { width: 1260, height: 760 },
    colorScheme: 'light',
  });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });

  await page.waitForFunction(
    () => Boolean(localStorage.getItem('token') || localStorage.getItem('access_token')),
    null,
    { timeout: 180000 }
  );
  await page.waitForTimeout(2500);
  const roleInfo = await page.evaluate(() => {
    try {
      const u = JSON.parse(localStorage.getItem('user') || '{}');
      return { username: u.username, role: u.role };
    } catch {
      return {};
    }
  });
  console.log('[LOGIN SUCCESS] Authenticated as:', roleInfo);
  await context.storageState({ path: TMP_AUTH_FILE });
  await browser.close();
}

async function navigateSpa(page, hash) {
  await page.evaluate((targetHash) => {
    window.location.hash = targetHash;
  }, hash);
  await page.waitForTimeout(500);
}

async function main() {
  // Phase 1: Capture clean unauthenticated 1920x1080 Login Page
  console.log('[1] Capturing clean 1920x1080 Login Screen...');
  const headlessBrowser = await chromium.launch({ headless: true });
  const anonCtx = await headlessBrowser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
  });
  const anonPage = await anonCtx.newPage();
  await anonPage.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 25000 });
  await enforceLightMode(anonPage);
  await anonPage.waitForTimeout(1800);
  const loginRects = {
    loginUser: await getRect(anonPage, ['#userId']),
    loginPass: await getRect(anonPage, ['#password']),
    loginBtn: await getRect(anonPage, ['#loginForm button[type="submit"]']),
  };
  await anonPage.screenshot({ path: path.join(CAP_DIR, '01_login.png') });
  const loginHealth = await inspectPageHealth(anonPage, '01_login');
  await anonCtx.close();
  await headlessBrowser.close();

  // Phase 2: One-time visible sign-in
  await obtainInteractiveAuth();

  // Phase 3: Headless 1920x1080 SPA audit & capture across all pages in Light Mode
  console.log('[2] Launching 1920x1080 capture browser...');
  const capBrowser = await chromium.launch({ headless: true });
  const capCtx = await capBrowser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    storageState: TMP_AUTH_FILE,
  });

  await capCtx.addInitScript(() => {
    localStorage.setItem('theme', 'light');
    localStorage.setItem('nec_theme_mode', 'light');
    localStorage.setItem('theme_user_set', 'true');
    localStorage.setItem('nec_hero_theme', 'daylight');
    localStorage.setItem('nec_whats_new_seen_version', '4.9.4');
    localStorage.setItem('pwa_prompt_dismissed_at', String(Date.now()));
    localStorage.setItem('biometric_app_lock', 'false');
  });

  const page = await capCtx.newPage();
  const auditReport = {
    pages: [loginHealth],
    rects: { ...loginRects },
    errors: { console: [], page: [] },
  };
  page.on('console', msg => {
    if (msg.type() === 'error') auditReport.errors.console.push(msg.text().slice(0, 220));
  });
  page.on('pageerror', err => {
    auditReport.errors.page.push(String(err).slice(0, 220));
  });

  // Load SPA root once
  await page.goto(`${BASE_URL}/#/dashboard`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await enforceLightMode(page);
  await page.waitForTimeout(2800);
  await dismissModals(page);

  const routes = [
    { key: '02_dashboard', hash: '#/dashboard', scrollY: 440 },
    { key: '03_hod_command_center', hash: '#/hod-command-center', scrollY: 380 },
    { key: '04_faculty_action_center', hash: '#/faculty-action-center', scrollY: 340 },
    { key: '05_weekly_contest', hash: '#/weekly-contest', scrollY: 380 },
    { key: '06_code_similarity', hash: '#/code-similarity', scrollY: 460 },
    { key: '07_growth', hash: '#/growth', scrollY: 380 },
    { key: '08_students', hash: '#/students', scrollY: 220 },
    { key: '09_compare', hash: '#/compare', scrollY: 340 },
    { key: '10_hr_candidate_finder', hash: '#/hr-candidate-finder', scrollY: 340 },
    { key: '11_reports', hash: '#/reports', scrollY: 300 },
    { key: '12_system_health', hash: '#/system-health', scrollY: 340 },
    { key: '13_public_kiosk', hash: '#/public', scrollY: 0 },
  ];

  for (const r of routes) {
    console.log(`[CAPTURE] ${r.key} -> ${r.hash}`);
    await navigateSpa(page, r.hash);
    await enforceLightMode(page);
    const readyState = await waitForPageDataReady(page, r.key, 25000);

    // Interactive pre-actions for rich captures
    if (r.key === '07_growth') {
      const btn30 = page.locator('button:has-text("Last 30 Days"), button:has-text("Last 7 Days")').first();
      if (await btn30.isVisible({ timeout: 1000 }).catch(() => false)) {
        auditReport.rects.growth30dBtn = await getRect(page, ['button:has-text("Last 30 Days")', 'button:has-text("Last 7 Days")']);
        await btn30.click();
        await page.waitForTimeout(2200);
      }
    }

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(CAP_DIR, `${r.key}_top.png`) });

    const health = await inspectPageHealth(page, r.key);
    auditReport.pages.push({ ...health, readyState });
    console.log(`   h1="${health.h1}" len=${health.textLen} overflowX=${health.hasOverflowX} ready=${readyState.ready}`);

    if (r.key === '02_dashboard') {
      auditReport.rects.dashNavMenu = await getRect(page, ['[data-tour="menu"]']);
      auditReport.rects.dashNavSearch = await getRect(page, ['[data-tour="search"]']);
      auditReport.rects.dashDeptCard = await getRect(page, ['button:has-text("Inspect Staff Matrix")', 'a:has-text("Inspect Staff Matrix")', 'text=Inspect Staff Matrix']);
    }

    if (r.key === '05_weekly_contest') {
      const analyticsTab = page.locator('button:has-text("Session Analytics & Student Roster Matrix")').first();
      if (await analyticsTab.isVisible({ timeout: 1000 }).catch(() => false)) {
        auditReport.rects.contestTab = await getRect(page, ['button:has-text("Session Analytics & Student Roster Matrix")']);
        await analyticsTab.click();
        await page.waitForTimeout(1600);
        await page.screenshot({ path: path.join(CAP_DIR, '05b_weekly_contest_analytics.png') });
        // switch back to main contest analyzer for _mid capture
        const prevBtn = page.locator('button:has-text("Previous Week Contest Analyzer")').first();
        if (await prevBtn.isVisible({ timeout: 800 }).catch(() => false)) {
          await prevBtn.click();
          await page.waitForTimeout(800);
        }
      }
    }

    if (r.key === '11_reports') {
      const genBtn = page.locator('button:has-text("Generate Preview")').first();
      if (await genBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
        auditReport.rects.reportPreviewBtn = await getRect(page, ['button:has-text("Generate Preview")']);
        await genBtn.click();
        await page.waitForTimeout(2500);
        await page.screenshot({ path: path.join(CAP_DIR, '11b_reports_preview.png') });
      }
    }

    if (r.scrollY > 0) {
      await page.evaluate((y) => window.scrollTo(0, y), r.scrollY);
      await page.waitForTimeout(450);
      await page.screenshot({ path: path.join(CAP_DIR, `${r.key}_mid.png`) });
      if (r.key === '06_code_similarity') {
        auditReport.rects.simViewCodeBtn = await getRect(page, ['button:has-text("View Code")', 'button:has-text("Inspect Code")']);
        const inspectBtn = page.locator('button:has-text("View Code"), button:has-text("Inspect Code")').first();
        if (await inspectBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
          await inspectBtn.click();
          await page.waitForTimeout(1100);
          await page.screenshot({ path: path.join(CAP_DIR, '06b_code_similarity_modal.png') });
          await page.keyboard.press('Escape');
          await page.waitForTimeout(350);
        }
      }
    }

    if (r.key === '08_students') {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(300);
      const viewBtn = page.locator('button[title="View"]').first();
      if (await viewBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        auditReport.rects.studentViewBtn = await getRect(page, ['button[title="View"]']);
        await viewBtn.click();
        await page.waitForTimeout(2400);
        await page.screenshot({ path: path.join(CAP_DIR, '08b_student_profile.png') });
        auditReport.pages.push(await inspectPageHealth(page, '08b_student_profile'));
      }
    }
  }

  fs.writeFileSync(path.join(OUT_DIR, 'audit_report.json'), JSON.stringify(auditReport, null, 2));
  await capCtx.close();
  await capBrowser.close();

  try {
    if (fs.existsSync(TMP_AUTH_FILE)) fs.unlinkSync(TMP_AUTH_FILE);
  } catch (_) {}

  console.log('[DONE] All live 1920x1080 Light Mode captures & audit saved to', OUT_DIR);
}

main().catch((err) => {
  console.error('[FATAL]', err);
  try {
    if (fs.existsSync(TMP_AUTH_FILE)) fs.unlinkSync(TMP_AUTH_FILE);
  } catch (_) {}
  process.exit(1);
});
