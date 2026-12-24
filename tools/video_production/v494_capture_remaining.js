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
        if (await btn.isVisible({ timeout: 200 })) {
          await btn.click();
          await page.waitForTimeout(300);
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

async function waitForData(page, checkFn, timeoutMs = 28000) {
  await page.waitForTimeout(1500);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await dismissModals(page);
    const ok = await page.evaluate(checkFn);
    if (ok) {
      await page.waitForTimeout(900);
      await dismissModals(page);
      return true;
    }
    await page.waitForTimeout(550);
  }
  await dismissModals(page);
  return false;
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
  await page.waitForTimeout(2200);
  await context.storageState({ path: TMP_AUTH_FILE });
  await browser.close();
}

async function main() {
  await obtainInteractiveAuth();

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    storageState: TMP_AUTH_FILE,
  });

  await context.addInitScript(() => {
    localStorage.setItem('theme', 'light');
    localStorage.setItem('nec_theme_mode', 'light');
    localStorage.setItem('theme_user_set', 'true');
    localStorage.setItem('nec_hero_theme', 'daylight');
    localStorage.setItem('nec_whats_new_seen_version', '4.9.4');
    localStorage.setItem('pwa_prompt_dismissed_at', String(Date.now()));
    localStorage.setItem('biometric_app_lock', 'false');
  });

  const page = await context.newPage();
  await page.goto(`${BASE_URL}/#/dashboard`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await enforceLightMode(page);
  await page.waitForTimeout(2200);
  await dismissModals(page);

  const extraRects = {};

  // 1. Weekly Contest 533 (wait for Discovering & Analyzing to finish AND rows to render)
  console.log('[FIX-CAP 05] Weekly Contest 533...');
  await page.evaluate(() => { window.location.hash = '#/weekly-contest'; });
  await enforceLightMode(page);
  const ok05 = await waitForData(page, () => {
    const txt = document.body.innerText || '';
    if (txt.includes('Discovering & Analyzing')) return false;
    return document.querySelectorAll('table tbody tr').length >= 3;
  }, 30000);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(CAP_DIR, '05_weekly_contest_top.png') });
  await page.evaluate(() => window.scrollTo(0, 420));
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(CAP_DIR, '05_weekly_contest_mid.png') });
  console.log('   05_weekly_contest ready =', ok05);

  // 2. Growth Intelligence (click Last 30 Days & wait until Calculating finishes AND rows appear)
  console.log('[FIX-CAP 07] Growth Intelligence (Last 30 Days)...');
  await page.evaluate(() => { window.location.hash = '#/growth'; });
  await enforceLightMode(page);
  await page.waitForTimeout(1500);
  const btn30 = page.locator('button:text-is("Last 30 Days")').first();
  if (await btn30.isVisible({ timeout: 2000 }).catch(() => false)) {
    extraRects.growth30dBtn = await getRect(page, ['button:text-is("Last 30 Days")']);
    await btn30.click();
  }
  const ok07 = await waitForData(page, () => {
    const txt = document.body.innerText || '';
    if (txt.includes('Calculating verified growth metrics')) return false;
    return document.querySelectorAll('table tbody tr').length >= 3 || txt.includes('All Time');
  }, 30000);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(CAP_DIR, '07_growth_top.png') });
  await page.evaluate(() => window.scrollTo(0, 380));
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(CAP_DIR, '07_growth_mid.png') });
  console.log('   07_growth ready =', ok07);

  // 3. Placement & Hiring Portal (wait until Scanning candidate database finishes AND rows appear)
  console.log('[FIX-CAP 10] HR Candidate Finder...');
  await page.evaluate(() => { window.location.hash = '#/hr-candidate-finder'; });
  await enforceLightMode(page);
  const ok10 = await waitForData(page, () => {
    const txt = document.body.innerText || '';
    if (txt.includes('Scanning candidate database') || txt.includes('Searching Candidates...')) return false;
    return document.querySelectorAll('table tbody tr').length >= 3;
  }, 30000);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(CAP_DIR, '10_hr_candidate_finder_top.png') });
  await page.evaluate(() => window.scrollTo(0, 380));
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(CAP_DIR, '10_hr_candidate_finder_mid.png') });
  console.log('   10_hr_candidate_finder ready =', ok10);

  // 4. Reports & Preview Modal (wait until preview table / modal renders cleanly)
  console.log('[FIX-CAP 11] Reports & Generate Preview...');
  await page.evaluate(() => { window.location.hash = '#/reports'; });
  await enforceLightMode(page);
  await page.waitForTimeout(1800);
  await dismissModals(page);
  const genBtn = page.locator('button:has-text("Generate Preview")').first();
  if (await genBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
    extraRects.reportPreviewBtn = await getRect(page, ['button:has-text("Generate Preview")']);
    await genBtn.click();
    const ok11 = await waitForData(page, () => {
      const txt = document.body.innerText || '';
      if (txt.includes('Opening Preview...')) return false;
      return document.querySelectorAll('table tbody tr').length >= 3 || txt.includes('Download Official Excel');
    }, 30000);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(CAP_DIR, '11b_reports_preview.png') });
    console.log('   11b_reports_preview ready =', ok11);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }

  // 5. System Health (expand nodes cleanly + wait for telemetry)
  console.log('[FIX-CAP 12] Operations & System Health...');
  await page.evaluate(() => { window.location.hash = '#/system-health'; });
  await enforceLightMode(page);
  await page.waitForTimeout(2500);
  const expandNodesBtn = page.locator('button:has-text("Expand Nodes")').first();
  if (await expandNodesBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
    extraRects.sysExpandBtn = await getRect(page, ['button:has-text("Expand Nodes")']);
    await expandNodesBtn.click();
    await page.waitForTimeout(1200);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(CAP_DIR, '12_system_health_top.png') });

  // 6. Public Auditorium Kiosk Leaderboard (wait for 563 Students + Gold/Silver/Bronze podium)
  console.log('[FIX-CAP 13] Public Kiosk Leaderboard...');
  await page.evaluate(() => { window.location.hash = '#/public'; });
  await enforceLightMode(page);
  const ok13 = await waitForData(page, () => {
    const txt = document.body.innerText || '';
    return txt.includes('INSTITUTION TOP 3 RANKERS') && txt.includes('BHARATH K');
  }, 25000);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(CAP_DIR, '13_public_kiosk_top.png') });
  console.log('   13_public_kiosk ready =', ok13);

  // Merge extraRects into existing audit_report.json
  const auditPath = path.join(OUT_DIR, 'audit_report.json');
  if (fs.existsSync(auditPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(auditPath, 'utf-8'));
      existing.rects = { ...(existing.rects || {}), ...extraRects };
      fs.writeFileSync(auditPath, JSON.stringify(existing, null, 2));
    } catch (_) {}
  }

  await context.close();
  await browser.close();
  try {
    if (fs.existsSync(TMP_AUTH_FILE)) fs.unlinkSync(TMP_AUTH_FILE);
  } catch (_) {}
  console.log('[DONE] Pass 2 complete!');
}

main().catch((err) => {
  console.error('[FATAL]', err);
  try {
    if (fs.existsSync(TMP_AUTH_FILE)) fs.unlinkSync(TMP_AUTH_FILE);
  } catch (_) {}
  process.exit(1);
});
