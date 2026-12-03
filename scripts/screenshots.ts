// Makes the README pictures in images/ from the real chart code, in a headless Edge (no window opens).
// Run: node scripts/screenshots.ts
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { chromium } from 'playwright-core';

const dir = fileURLToPath(new URL('..', import.meta.url));
const js = await esbuild.build({
  entryPoints: [dir + 'tests/harness.ts'], bundle: true, write: false, format: 'iife',
  alias: { obsidian: dir + 'scripts/screenshot-stub.ts' },
});
// Obsidian's default light colors, which the plugin's styles draw from.
const vars = ':root{--interactive-accent:#7f6df2;--text-on-accent:#fff;--text-normal:#222;--background-primary:#fff;--background-secondary:#f6f6f6;--background-modifier-border:#ddd;--background-modifier-hover:#f2f2f2;--text-muted:#666;--text-faint:#999;--font-ui-small:13px;--font-ui-smaller:12px;--font-semibold:600}body{margin:0;padding:16px;font-family:system-ui,sans-serif;background:#fff}#root{width:860px}button{font:inherit;color:var(--text-normal);background:#fff;border:1px solid #ddd;border-radius:4px;padding:2px 8px}button:not(:has(> :not(svg))){border:none;background:none;padding:0;color:var(--text-muted)}';
const html = `<style>${vars}${readFileSync(dir + 'styles.css', 'utf8')}</style><div id="root"></div><script>${js.outputFiles[0].text}</script>`;

const kitchen = `range: 2026-11-30 to 2026-12-20
section: Planning
row: Design | #4a9eff
- Sketch | 2026-12-01 to 2026-12-03
- Review | 2026-12-04
row: Permits | #e5c07b
- Apply | 2026-12-02 to 2026-12-09
section: Work
row: Demolition | #e06c75
- | 2026-12-10 to 2026-12-11
row: Cabinets | #00a596
- Order | 2026-12-07 pm to 2026-12-08
- Fit | 2026-12-14 to 2026-12-18`;
const garden = `range: 2026-11-30 to 2026-12-20
section: Spring beds
row: Soil | #c678dd
- Test | 2026-12-03
- Compost | 2026-12-08 to 2026-12-10
row: Seeds | #98c379
- Order | 2026-12-05 to 2026-12-06 am`;

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 2 });
const shot = (name: string) => page.locator('#root').screenshot({ path: `${dir}images/${name}.png` });

await page.setContent(html);
await page.evaluate(s => (window as any).start(s), kitchen);
await shot('chart-in-note');
await page.getByRole('button', { name: 'Calendar' }).click();
await page.waitForTimeout(200);
await shot('calendar');

// The combined chart fills its tab, so it is shown in a wider tab.
await page.setViewportSize({ width: 1300, height: 700 });
await page.setContent(html.replace('#root{width:860px}', '#root{width:1260px}'));
await page.evaluate(n => (window as any).openTab(n), { 'Projects/Kitchen.md': '```gantt\n' + kitchen + '\n```\n', 'Projects/Garden.md': '```gantt\n' + garden + '\n```\n' });
await shot('combined-tab');
await page.locator('.gantt-filter-button').click();
await page.setViewportSize({ width: 1300, height: 800 });
await shot('combined-filter');
await page.locator('.gantt-filter-button').click();
await page.getByRole('button', { name: 'Calendar' }).click();
await page.waitForTimeout(200);
await shot('combined-calendar');
await browser.close();
