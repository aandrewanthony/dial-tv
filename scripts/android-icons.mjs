// Renders build/icon.svg into the Android launcher icons and the Android TV / Fire TV banner (320x180).
// Uses Playwright's Chromium (already a dev dependency), like make-icons.mjs. Run: node scripts/android-icons.mjs
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const svg = fs.readFileSync('build/icon.svg', 'utf8');
const res = 'android/app/src/main/res';
const browser = await chromium.launch();
const page = await browser.newPage();

async function shot(html, width, height, transparent) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<html><body style="margin:0;background:${transparent ? 'transparent' : '#0c0f15'}">${html}</body></html>`);
  return page.screenshot({ omitBackground: transparent, clip: { x: 0, y: 0, width, height } });
}

const icon = (size) => svg.replace('<svg ', `<svg width="${size}" height="${size}" style="display:block" `);

const densities = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
for (const [d, size] of Object.entries(densities)) {
  const dir = path.join(res, `mipmap-${d}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ic_launcher.png'), await shot(icon(size), size, size, true));
}

// Banner: the dial mark on the left, the wordmark on the right (system fonts only, no network).
function banner(w, h) {
  const s = h / 180;
  const mark = svg
    .replace('<svg ', `<svg width="${Math.round(76 * s)}" height="${Math.round(76 * s)}" style="display:block" `)
    .replace('viewBox="0 0 1024 1024"', 'viewBox="250 250 524 524"')
    .replace(/<rect width="1024"[^>]*\/>/, '')
    .replace(/<rect x="40"[^>]*\/>/, '');
  return `<div style="width:${w}px;height:${h}px;display:flex;align-items:center;justify-content:center;gap:${16 * s}px;box-sizing:border-box;
    background:linear-gradient(135deg,#141925,#080a0f);font-family:'Segoe UI',Arial,Helvetica,sans-serif;color:#f4f5f7">
    ${mark}
    <div style="font-weight:900;font-size:${44 * s}px;letter-spacing:${2 * s}px;line-height:1">DIAL<span style="color:#ff4d4d">TV</span></div>
  </div>`;
}
for (const [d, scale] of Object.entries({ xhdpi: 1, xxhdpi: 2 })) {
  const dir = path.join(res, `drawable-${d}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'banner.png'), await shot(banner(320 * scale, 180 * scale), 320 * scale, 180 * scale, false));
}

await browser.close();
console.log('android icons: mipmap-*/ic_launcher.png, drawable-xhdpi|xxhdpi/banner.png');
