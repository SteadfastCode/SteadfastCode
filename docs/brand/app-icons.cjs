// Renders the PNG icons that are made from the logo: the iPhone home-screen icon
// (public/apple-touch-icon.png) and the Android admin app's launcher icons and launch screens
// (app/android/app/src/main/res). Browsers and phones want PNGs here, so these can't be the SVG.
//
// Each icon is the logo from public/logo.svg laid on the site's dark background. The sizes below
// are what was shipped before Daniel redrew the logo in Inkscape (2026-12-07), so only the drawing
// changes when this is re-run.
//
// Run from the repo root, after docs/brand/from-inkscape.py (which now writes into public/ itself): node docs/brand/app-icons.cjs
// Needs Playwright with its Chromium (in a cloud session, require('playwright') works as it is).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const NAVY = '#0b151f';
const LAUNCHER_BACKGROUND = '#0b0f17';   // the adaptive icon's background layer, slightly darker than the site
const root = path.resolve(__dirname, '..', '..');
const logo = fs.readFileSync(path.join(root, 'public', 'logo.svg'), 'utf8');
const LOGO_ASPECT = 428 / 724;

function page(size, { background, radius, logoWidth, logoTop }) {
  const width = size[0];
  const height = size[1];
  const drawn = Math.round(width * logoWidth * 10) / 10;
  const drawnHeight = Math.round(drawn * LOGO_ASPECT * 10) / 10;
  const left = Math.round(((width - drawn) / 2) * 10) / 10;
  const top = logoTop === undefined ? Math.round(((height - drawnHeight) / 2) * 10) / 10 : logoTop;
  return `<html><body style="margin:0;background:transparent">
<div style="width:${width}px;height:${height}px;background:${background};border-radius:${radius};position:relative;overflow:hidden">
<div style="position:absolute;left:${left}px;top:${top}px;width:${drawn}px;height:${drawnHeight}px">${logo.replace('<svg ', '<svg style="width:100%;height:100%;display:block" ')}</div>
</div></body></html>`;
}

const density = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

(async () => {
  const browser = await chromium.launch();
  const jobs = [];

  // The iPhone icon: square, no rounding (iOS rounds it), logo 97.8% wide as before.
  jobs.push({ out: 'public/apple-touch-icon.png', size: [180, 180], spec: { background: NAVY, radius: '0', logoWidth: 0.978 } });

  for (const [name, scale] of Object.entries(density)) {
    const legacy = 48 * scale;
    const adaptive = 108 * scale;
    const land = [Math.round(480 * scale), Math.round(320 * scale)];
    const port = [Math.round(320 * scale), Math.round(480 * scale)];
    const res = `app/android/app/src/main/res`;
    // Legacy launcher: the logo at the width it had (78%) on a navy square with rounded corners.
    jobs.push({ out: `${res}/mipmap-${name}/ic_launcher.png`, size: [legacy, legacy], spec: { background: NAVY, radius: '15.4%', logoWidth: 0.78 } });
    // Round launcher: the same on a circle, logo 70% wide as before.
    jobs.push({ out: `${res}/mipmap-${name}/ic_launcher_round.png`, size: [legacy, legacy], spec: { background: NAVY, radius: '50%', logoWidth: 0.70 } });
    // Adaptive foreground: transparent 108dp layer, logo 56% wide (inside the 66dp safe circle).
    jobs.push({ out: `${res}/mipmap-${name}/ic_launcher_foreground.png`, size: [adaptive, adaptive], spec: { background: 'transparent', radius: '0', logoWidth: 0.5625 } });
    // Launch screens: logo at its old placement (port: 243px of 320dp wide at top 144.2dp; land:
    // 243px of 480dp at top 86dp).
    jobs.push({ out: `${res}/drawable-port-${name}/splash.png`, size: port, spec: { background: NAVY, radius: '0', logoWidth: 243 / 320, logoTop: 144.2 * scale } });
    jobs.push({ out: `${res}/drawable-land-${name}/splash.png`, size: land, spec: { background: NAVY, radius: '0', logoWidth: 243 / 480, logoTop: 86 * scale } });
  }
  jobs.push({ out: 'app/android/app/src/main/res/drawable/splash.png', size: [480, 320], spec: { background: NAVY, radius: '0', logoWidth: 243 / 480, logoTop: 86 } });

  for (const job of jobs) {
    const p = await browser.newPage({ viewport: { width: job.size[0], height: job.size[1] }, deviceScaleFactor: 1 });
    await p.setContent(page(job.size, job.spec));
    await p.screenshot({ path: path.join(root, job.out), omitBackground: true });
    await p.close();
  }
  await browser.close();
  console.log(`wrote ${jobs.length} icons`);
})();
