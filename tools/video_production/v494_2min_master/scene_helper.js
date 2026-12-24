const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const FFMPEG = 'C:\\Users\\Nanth\\AppData\\Roaming\\Python\\Python314\\site-packages\\imageio_ffmpeg\\binaries\\ffmpeg-win-x86_64-v7.1.exe';
const MASTER_DIR = path.resolve(__dirname);
const CAP_DIR = path.join(MASTER_DIR, '..', 'v494_90s_master', 'captures');
const SEG_DIR = path.join(MASTER_DIR, 'segments');
fs.mkdirSync(SEG_DIR, { recursive: true });

function loadDataUri(filePath) {
  const candidates = [
    path.resolve(filePath),
    path.join(CAP_DIR, filePath),
    path.join(MASTER_DIR, '..', filePath),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const ext = path.extname(p).slice(1).toLowerCase();
      const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/png';
      return `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`;
    }
  }
  return '';
}

const SHARED_CURSOR_SVG = `
<svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
  <path d="M5 3L22.5 14.2L14.2 16.4L11.2 24.5L5 3Z" fill="#0F172A" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round"/>
</svg>`;

const SHARED_STAGE_CSS = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    width: 1920px;
    height: 1080px;
    background: #FFFFFF;
    font-family: 'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    overflow: hidden;
    position: relative;
    color: #0F172A;
    -webkit-font-smoothing: antialiased;
  }
  .layer {
    position: absolute;
    inset: 0;
    width: 1920px;
    height: 1080px;
    overflow: hidden;
    will-change: transform, opacity;
  }
  .shot {
    width: 1920px;
    height: 1080px;
    object-fit: cover;
    object-position: top left;
    display: block;
    user-select: none;
  }
  .mouse-cursor {
    position: absolute;
    width: 28px;
    height: 28px;
    z-index: 250;
    pointer-events: none;
    filter: drop-shadow(0 6px 12px rgba(15, 23, 42, 0.36));
    transform-origin: 5px 3px;
    margin-left: -5px;
    margin-top: -3px;
    will-change: transform, left, top, opacity;
  }
  .click-ripple {
    position: absolute;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    border: 2.5px solid #2563EB;
    background: rgba(37, 99, 235, 0.18);
    transform: translate(-50%, -50%) scale(0.2);
    opacity: 0;
    z-index: 240;
    pointer-events: none;
  }
  .caption-bar {
    position: absolute;
    bottom: 26px;
    left: 50%;
    transform: translateX(-50%) translateY(16px);
    background: rgba(255, 255, 255, 0.95);
    backdrop-filter: blur(18px);
    border: 1px solid rgba(203, 213, 225, 0.92);
    box-shadow: 0 18px 42px -12px rgba(15, 23, 42, 0.18), 0 0 0 1px rgba(255, 255, 255, 0.65) inset;
    border-radius: 999px;
    padding: 11px 28px;
    display: flex;
    align-items: center;
    gap: 14px;
    z-index: 300;
    opacity: 0;
    white-space: nowrap;
  }
  .cap-pill {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: #2563EB;
    background: #EFF6FF;
    border: 1px solid #BFDBFE;
    padding: 4px 11px;
    border-radius: 999px;
  }
  .cap-title {
    font-size: 15px;
    font-weight: 800;
    letter-spacing: -0.015em;
    color: #0F172A;
  }
  .cap-sub {
    font-size: 13px;
    font-weight: 600;
    color: #475569;
  }
  .cap-dot {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: #CBD5E1;
  }
`;

async function renderHtmlFramesToMp4(browser, { outFilename, totalFrames, html, tickFnStr, debugClickFrame }) {
  const outPath = path.join(SEG_DIR, outFilename);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await Promise.race([
    page.evaluate(() => document.fonts ? document.fonts.ready : Promise.resolve()),
    page.waitForTimeout(1500),
  ]);
  await page.waitForTimeout(120);

  const ffmpeg = spawn(FFMPEG, [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'png',
    '-r', '30',
    '-i', '-',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '16',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    outPath,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });

  let stderrBuf = '';
  ffmpeg.stderr.on('data', d => { stderrBuf += d.toString(); });

  const dbgDir = path.join(MASTER_DIR, 'click_verify');
  if (debugClickFrame !== undefined) {
    fs.mkdirSync(dbgDir, { recursive: true });
  }

  for (let f = 0; f < totalFrames; f++) {
    await page.evaluate(({ fIdx, total, fnCode }) => {
      const fn = new Function('f', 'total', fnCode);
      fn(fIdx, total);
    }, { fIdx: f, total: totalFrames, fnCode: tickFnStr });

    const buf = await page.screenshot({ type: 'png' });
    if (debugClickFrame !== undefined && f === debugClickFrame) {
      fs.writeFileSync(path.join(dbgDir, outFilename.replace('.mp4', '_click.png')), buf);
    }
    if (!ffmpeg.stdin.write(buf)) {
      await new Promise(res => ffmpeg.stdin.once('drain', res));
    }
  }
  ffmpeg.stdin.end();

  await new Promise((resolve, reject) => {
    ffmpeg.on('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg failed (${code}) for ${outFilename}:\n${stderrBuf.slice(-400)}`));
    });
  });

  await page.close();
  const mb = (fs.statSync(outPath).size / (1024 * 1024)).toFixed(2);
  console.log(`[OK] ${outFilename} (${totalFrames} frames / ${(totalFrames / 30).toFixed(2)}s, ${mb} MB)`);
  return outPath;
}

module.exports = {
  FFMPEG,
  MASTER_DIR,
  CAP_DIR,
  SEG_DIR,
  loadDataUri,
  SHARED_CURSOR_SVG,
  SHARED_STAGE_CSS,
  renderHtmlFramesToMp4,
};
