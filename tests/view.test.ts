// Drives the real chart view with a mouse in a headless Edge (no window opens). Obsidian itself is replaced by tests/obsidian-stub.ts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { chromium, type Browser, type Page } from 'playwright-core';

const dir = fileURLToPath(new URL('..', import.meta.url));
let browser: Browser, page: Page, html = '';

before(async () => {
  const js = await esbuild.build({
    entryPoints: [dir + 'tests/harness.ts'], bundle: true, write: false, format: 'iife',
    alias: { obsidian: dir + 'tests/obsidian-stub.ts' },
  });
  const vars = ':root{--interactive-accent:#7f6df2;--text-on-accent:#fff;--background-primary:#fff;--background-modifier-border:#ddd;--background-modifier-hover:#f2f2f2;--text-muted:#666;--font-ui-small:13px;--font-ui-smaller:12px}body{margin:0;font-family:sans-serif}#root{width:800px}';
  html = `<style>${vars}${readFileSync(dir + 'styles.css', 'utf8')}</style><div id="root"></div><script>${js.outputFiles[0].text}</script>`;
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  page = await browser.newPage({ viewport: { width: 900, height: 700 } });
});
after(() => browser?.close());

const open = async (source: string) => { await page.setContent(html); await page.evaluate(s => (window as any).start(s), source); await page.waitForSelector('#root .gantt'); };
const saved = () => page.evaluate(() => (window as any).saved as string[]);
const lastSaved = async () => (await saved()).at(-1);
// Page position of the middle of a half day on row n (0 = first row), for a chart starting 2026-11-30.
// The fake today is 2026-12-02, so 2026-11-30 is the earliest a chart may start.
async function at(row: number, dayFromStart: number, half = 0) {
  const box = (await page.locator('.gantt-lane:not(.gantt-foot):not(.gantt-section):not(.gantt-heading)').nth(row).boundingBox())!;
  return { x: box.x + (dayFromStart * 2 + half) * 20 + 10, y: box.y + 16 };
}
async function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, to.y, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 3 });
  await page.mouse.up();
}
const ONE_ROW = 'range: 2026-11-30 to 2026-12-13\nrow: Design';

test('empty block: header shows 14 days, Add row adds a blank row and focuses its name', async () => {
  await open('');
  assert.equal(await page.locator('.gantt-day').count(), 14);
  assert.equal(await page.locator('.gantt-today').count(), 1);
  assert.equal(await page.locator('.gantt-weekend').count(), 4);
  await page.click('.gantt-add');
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-13\nrow: ');
  await page.keyboard.type('Design');
  await page.keyboard.press('Enter');
  assert.equal(await lastSaved(), ONE_ROW);
});

test('drag across an empty part of a row draws a bar, snapped to half days', async () => {
  await open(ONE_ROW);
  await drag(await at(0, 2), await at(0, 4, 1)); // Dec 2 morning to Dec 4 afternoon
  assert.equal(await lastSaved(), ONE_ROW + '\n- | 2026-12-02 to 2026-12-04');
  await open(ONE_ROW);
  await drag(await at(0, 5), await at(0, 3, 1)); // right to left, Dec 5 am back to Dec 3 pm
  assert.equal(await lastSaved(), ONE_ROW + '\n- | 2026-12-03 pm to 2026-12-05 am');
});

test('a plain click on an empty row does nothing; double-click adds a one-day bar', async () => {
  await open(ONE_ROW);
  const p = await at(0, 3, 1);
  await page.mouse.click(p.x, p.y);
  assert.equal((await saved()).length, 0);
  await page.mouse.dblclick(p.x, p.y);
  assert.equal(await lastSaved(), ONE_ROW + '\n- | 2026-12-03');
});

test('drag the middle of a bar to move it (same length), drag an edge to resize', async () => {
  const src = ONE_ROW + '\n- Sketch | 2026-12-02 to 2026-12-03';
  await open(src);
  await drag(await at(0, 2, 1), await at(0, 5, 0)); // grab Dec 2 pm, drop 2.5 days later
  assert.equal(await lastSaved(), ONE_ROW + '\n- Sketch | 2026-12-04 pm to 2026-12-06 am');

  await open(src);
  const bar = (await page.locator('.gantt-bar').boundingBox())!;
  await drag({ x: bar.x + bar.width - 2, y: bar.y + 10 }, { x: bar.x + bar.width - 2 + 20, y: bar.y + 10 });
  assert.equal(await lastSaved(), ONE_ROW + '\n- Sketch | 2026-12-02 to 2026-12-04 am');

  await open(src);
  await drag({ x: bar.x + 2, y: bar.y + 10 }, { x: bar.x + 2 - 60, y: bar.y + 10 });
  assert.equal(await lastSaved(), ONE_ROW + '\n- Sketch | 2026-11-30 pm to 2026-12-03');
});

test('row "+" button adds a one-day bar on today, then after the last bar', async () => {
  await open(ONE_ROW);
  await page.click('.gantt-icon');
  assert.equal(await lastSaved(), ONE_ROW + '\n- | 2026-12-02');
  await page.click('.gantt-icon');
  assert.equal(await lastSaved(), ONE_ROW + '\n- | 2026-12-02\n- | 2026-12-03');
});

test('double-click a bar to name it', async () => {
  await open(ONE_ROW + '\n- | 2026-12-03');
  await page.dblclick('.gantt-bar');
  await page.keyboard.type('Review');
  await page.keyboard.press('Enter');
  assert.equal(await lastSaved(), ONE_ROW + '\n- Review | 2026-12-03');
  assert.equal(await page.locator('.gantt-bar-name').textContent(), 'Review');
});

test('range button: 4 weeks makes the chart wider and it scrolls sideways', async () => {
  await open(ONE_ROW);
  await page.click('.gantt-range');
  await page.evaluate(() => (window as any).lastMenu.items.find((i: any) => i.title === '4 weeks').cb());
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-27\nrow: Design');
  const [scrollW, clientW] = await page.locator('.gantt-scroll').evaluate(e => [e.scrollWidth, e.clientWidth]);
  assert.equal(scrollW, 28 * 40);
  assert.ok(clientW < scrollW);
});

test('right-click a row: move down and delete', async () => {
  await open('range: 2026-11-30 to 2026-12-13\nrow: A\nrow: B');
  await page.click('.gantt-label >> nth=0', { button: 'right' });
  await page.evaluate(() => (window as any).lastMenu.items.find((i: any) => i.title === 'Move down').cb());
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-13\nrow: B\nrow: A');
  await page.click('.gantt-label >> nth=0', { button: 'right' });
  await page.evaluate(() => (window as any).lastMenu.items.find((i: any) => i.title === 'Delete row').cb());
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-13\nrow: A');
});

test('Ctrl+Z after a drag asks for undo; inside a name box it is left to the box', async () => {
  await open(ONE_ROW);
  await drag(await at(0, 2), await at(0, 3));
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => (window as any).undos), 1);
  await page.click('.gantt-name');
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => (window as any).undos), 1);
});

test('row color: the system color picker sets the color; bars get darker 3px ends and readable names', async () => {
  await open(ONE_ROW + '\n- | 2026-12-03');
  const pick = page.locator('.gantt-color input[type=color]');
  assert.equal(await pick.count(), 1);
  const choose = (c: string) => pick.evaluate((e, c) => { (e as HTMLInputElement).value = c; e.dispatchEvent(new Event('change')); }, c);
  await choose('#d64651');
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-13\nrow: Design | #d64651\n- | 2026-12-03');
  const [bg, edge, width] = await page.locator('.gantt-bar').evaluate(e => { const s = getComputedStyle(e); return [s.backgroundColor, s.borderLeftColor, s.borderRightWidth]; });
  assert.equal(bg, 'rgb(214, 70, 81)');
  assert.equal(width, '3px');
  const nums = (c: string) => c.match(/[\d.]+/g)!.map(Number);
  const [r, g, b] = nums(edge).slice(-3).map(v => v <= 1 ? v * 255 : v); // color-mix may report srgb 0..1
  assert.ok(r < 214 && g < 70 && b < 81, `edge ${edge} should be darker than the fill`);
  assert.equal(await page.locator('.gantt-bar').evaluate(e => getComputedStyle(e).color), 'rgb(0, 0, 0)');
  await choose('#eedf4e'); // light color: black names
  assert.equal(await page.locator('.gantt-bar').evaluate(e => getComputedStyle(e).color), 'rgb(0, 0, 0)');
  await choose('#2e5297'); // dark color: white names
  assert.equal(await page.locator('.gantt-bar').evaluate(e => getComputedStyle(e).color), 'rgb(255, 255, 255)');
  assert.equal(await pick.inputValue(), '#2e5297'); // the picker opens on the row's color
});

test('a short color written by hand opens the picker on the same color', async () => {
  await open('range: 2026-11-30 to 2026-12-13\nrow: Design | #f80');
  assert.equal(await page.locator('.gantt-color input').inputValue(), '#ff8800');
});

test('month band spans exactly its days; day labels are centered in their cells', async () => {
  await open('range: 2026-11-30 to 2026-12-13');
  const months = await page.locator('.gantt-month').evaluateAll(els => els.map(e => [e.textContent, (e as HTMLElement).offsetWidth]));
  assert.deepEqual(months, [['Nov', 40], ['Dec 2026', 13 * 40]]);
  const s = await page.locator('.gantt-day').first().evaluate(e => { const c = getComputedStyle(e); return [c.justifyContent, c.alignItems]; });
  assert.deepEqual(s, ['center', 'center']);
});

test('a chart set in the past opens on two days before today, same length', async () => {
  await open('range: 2026-11-01 to 2026-11-14\nrow: A');
  assert.equal(await page.locator('.gantt-range').textContent(), 'Nov 30 – Dec 13');
  assert.equal(await page.locator('.gantt-day').first().textContent(), 'Mo 30');
});

test('drag the name column border: the column and the scroll area follow, and the width is saved', async () => {
  await open(ONE_ROW);
  const g = (await page.locator('.gantt-resize').boundingBox())!;
  await drag({ x: g.x + 3, y: g.y + 40 }, { x: g.x + 3 + 80, y: g.y + 40 });
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-13\nlabel-width: 300\nrow: Design');
  const names = (await page.locator('.gantt-names').boundingBox())!;
  const scroll = (await page.locator('.gantt-scroll').boundingBox())!;
  assert.equal(names.width, 300 + 1); // plus its 1px border
  assert.equal(Math.round(scroll.x), Math.round(names.x + names.width)); // scroll bar starts at the name column
});

test('a line runs under the Add row row, in both columns', async () => {
  await open(ONE_ROW);
  for (const sel of ['.gantt-label.gantt-foot', '.gantt-lane.gantt-foot'])
    assert.equal(await page.locator(sel).evaluate(e => getComputedStyle(e).borderBottomWidth), '1px', sel);
  const a = (await page.locator('.gantt-label.gantt-foot').boundingBox())!, b = (await page.locator('.gantt-lane.gantt-foot').boundingBox())!;
  assert.equal(a.y, b.y); // names and rows stay level
});

test('many rows and sections draw without errors', async () => {
  let src = 'range: 2026-11-30 to 2026-12-27';
  for (let s = 0; s < 4; s++) {
    src += `\nsection: Phase ${s}`;
    for (let r = 0; r < 15; r++) src += `\nrow: Task ${r}\n- a | 2026-12-0${1 + (r % 9)}\n- b | 2026-12-1${r % 9} pm to 2026-12-2${r % 7}`;
  }
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(src);
  assert.equal(await page.locator('.gantt-label.gantt-section').count(), 4);
  assert.equal(await page.locator('.gantt-bar').count(), 120);
  assert.deepEqual(errors, []);
});

// ---- changes before the first release (D32 to D35) ----
test('a month wider than the visible part keeps its name centered over the part on screen', async () => {
  await open('range: 2026-11-30 to 2027-01-10'); // December is 1240px wide, the visible part about 580px
  const check = (label: string) => page.evaluate(async label => {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); // let the chart catch up
    const s = document.querySelector('.gantt-scroll')!.getBoundingClientRect();
    const band = document.querySelectorAll('.gantt-month')[1].getBoundingClientRect();
    const n = document.querySelectorAll('.gantt-month > span')[1].getBoundingClientRect();
    const a = Math.max(band.left, s.left), b = Math.min(band.right, s.right);
    const off = Math.abs((n.left + n.right) / 2 - (a + b) / 2);
    return n.left >= s.left && n.right <= s.right && off < 1 ? '' : `${label}: name ${n.left}-${n.right}, visible part ${a}-${b}`;
  }, label);
  assert.equal(await page.locator('.gantt-month').nth(1).textContent(), 'Dec 2026');
  assert.equal(await check('at the start'), '');
  await page.locator('.gantt-scroll').evaluate(e => { e.scrollLeft = 400; });
  assert.equal(await check('mid December'), '');
  await page.locator('.gantt-scroll').evaluate(e => { e.scrollLeft = 900; });
  assert.equal(await check('late December'), '');
});

test('the arrows sit on the same line as the scroll bar; dragging the slider scrolls the dates', async () => {
  await open('range: 2026-11-30 to 2027-01-10');
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const [l, rail, r] = await Promise.all(['[aria-label="One day earlier"]', '.gantt-rail', '[aria-label="One day later"]'].map(async q => (await page.locator(q).boundingBox())!));
  const mid = (b: { y: number; height: number }) => b.y + b.height / 2;
  assert.ok(Math.abs(mid(l) - mid(rail)) < 2 && Math.abs(mid(r) - mid(rail)) < 2, 'arrows and bar on one line');
  assert.ok(l.x + l.width <= rail.x && rail.x + rail.width <= r.x, 'arrow, bar, arrow from left to right');
  const t = (await page.locator('.gantt-thumb').boundingBox())!;
  await drag({ x: t.x + 5, y: t.y + 4 }, { x: t.x + 105, y: t.y + 4 });
  assert.ok(await page.locator('.gantt-scroll').evaluate(e => e.scrollLeft) > 100);
  assert.equal(await page.locator('.gantt-scroll').evaluate(e => getComputedStyle(e, '::-webkit-scrollbar').display), 'none', 'the built-in scroll bar is hidden');
});

test('the name column is never narrower than "+ Row" and "+ Section" in full, when dragged or saved narrower', async () => {
  const fits = async () => {
    await page.waitForTimeout(50);
    const foot = (await page.locator('.gantt-label.gantt-foot').boundingBox())!;
    for (const name of ['Add row', 'Add section']) {
      const b = page.locator(`[aria-label="${name}"]`), box = (await b.boundingBox())!;
      assert.ok(box.x + box.width <= foot.x + foot.width + 0.5, `${name} ends at ${box.x + box.width}, column at ${foot.x + foot.width}`);
      const text = b.locator('span').last();
      const [sw, cw] = await text.evaluate(e => [e.scrollWidth, e.clientWidth]);
      assert.ok(sw <= cw, `${name} text cut: ${sw} > ${cw}`);
      assert.equal(await text.textContent(), name === 'Add row' ? 'Row' : 'Section');
    }
  };
  // Saved at 120: opens at the buttons' width, without rewriting the note.
  await open('range: 2026-11-30 to 2026-12-13\nlabel-width: 120\nrow: A');
  await fits();
  assert.equal((await saved()).length, 0);
  const min = (await page.locator('.gantt-names').boundingBox())!.width;
  assert.ok(min > 121, `column ${min} wider than the saved 120`);
  await page.click('[aria-label="Add section"]');
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-13\nlabel-width: 120\nrow: A\nsection: ');
  // Dragged toward 120 from the default: stops at the same width, and that is what is saved.
  await open(ONE_ROW);
  await page.waitForTimeout(50);
  const g = (await page.locator('.gantt-resize').boundingBox())!;
  await drag({ x: g.x + 3, y: g.y + 40 }, { x: g.x + 3 - 100, y: g.y + 40 });
  await fits();
  assert.equal((await page.locator('.gantt-names').boundingBox())!.width, min);
  assert.equal(await lastSaved(), `range: 2026-11-30 to 2026-12-13\nlabel-width: ${min - 1}\nrow: Design`);
});

test('Add section adds a heading at the end with its name box focused; typing a name saves it', async () => {
  await open(ONE_ROW);
  await page.click('[aria-label="Add section"]');
  assert.equal(await page.locator('[aria-label="Add section"]').textContent(), 'Section'); // no "Add" next to the plus (D38)
  assert.equal(await lastSaved(), ONE_ROW + '\nsection: ');
  assert.equal(await page.evaluate(() => document.activeElement?.closest('.gantt-section') !== null), true);
  await page.keyboard.type('Phase 1');
  await page.keyboard.press('Enter');
  assert.equal(await lastSaved(), ONE_ROW + '\nsection: Phase 1');
});

const grip = async (n: number) => { const b = (await page.locator('.gantt-grip').nth(n).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
test('dragging a row handle down one place saves the new order, once', async () => {
  await open('range: 2026-11-30 to 2026-12-13\nrow: A\nrow: B\nrow: C');
  const p = await grip(0);
  await drag(p, { x: p.x, y: p.y + 33 });
  assert.deepEqual(await saved(), ['range: 2026-11-30 to 2026-12-13\nrow: B\nrow: A\nrow: C']);
  assert.equal(await page.locator('.gantt-drop').count(), 0);
});

test('dragging a row handle past a section heading stops at the end of its section', async () => {
  await open('range: 2026-11-30 to 2026-12-13\nrow: A\nrow: B\nsection: S\nrow: C\nrow: D');
  const p = await grip(0);
  await drag(p, { x: p.x, y: p.y + 4 * 33 });
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-13\nrow: B\nrow: A\nsection: S\nrow: C\nrow: D');
  const q = await grip(3); // D, last row, dragged up over the heading
  await drag(q, { x: q.x, y: q.y - 4 * 33 });
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-13\nrow: B\nrow: A\nsection: S\nrow: D\nrow: C');
});

test('after scrolling sideways, every change keeps the view where it was (D40)', async () => {
  await open('range: 2026-11-30 to 2027-01-10\nrow: Design\n- | 2026-12-20 to 2026-12-21');
  const sc = page.locator('.gantt-scroll');
  await sc.evaluate(e => { e.scrollLeft = 600; });
  // Wait for the redraw to reach the screen, then read the position.
  const after = async (n: number) => { await page.waitForFunction(n => (window as any).saved.length === n, n); await page.waitForTimeout(50); return sc.evaluate(e => e.scrollLeft); };
  const bar = async () => (await page.locator('.gantt-bar').first().boundingBox())!;
  let b = await bar();
  await drag({ x: b.x + b.width / 2, y: b.y + 10 }, { x: b.x + b.width / 2 + 40, y: b.y + 10 }); // move one day
  assert.equal(await after(1), 600, 'after moving a bar');
  b = await bar();
  await drag({ x: b.x + b.width - 1, y: b.y + 10 }, { x: b.x + b.width + 40, y: b.y + 10 }); // right end one day later
  assert.equal(await after(2), 600, 'after resizing a bar');
  await page.locator('[aria-label="Add bar"]').click();
  assert.equal(await after(3), 600, 'after adding a bar');
  await page.locator('.gantt-bar').first().click({ button: 'right' });
  await page.evaluate(() => (window as any).lastMenu.items.find((i: any) => i.title === 'Delete bar').cb());
  assert.equal(await after(4), 600, 'after deleting a bar');
  await page.click('[aria-label="Add row"]');
  assert.equal(await after(5), 600, 'after adding a row');
});

test('right-click a bar, Set dates: typed MM/DD/YYYY dates move it; bad input saves nothing (D41)', async () => {
  await open(ONE_ROW + '\n- Pour | 2026-12-03 pm to 2026-12-04 am');
  const setDates = async () => {
    await page.locator('.gantt-bar').first().click({ button: 'right' });
    await page.evaluate(() => (window as any).lastMenu.items.find((i: any) => i.title === 'Set dates…').cb());
  };
  await setDates();
  const box = page.locator('.modal-test');
  const [a, z] = [box.locator('input').nth(0), box.locator('input').nth(1)];
  assert.deepEqual([await a.inputValue(), await z.inputValue()], ['12/03/2026', '12/04/2026']); // filled with the bar's dates
  assert.deepEqual(await box.locator('select').evaluateAll(els => els.map(e => (e as HTMLSelectElement).selectedOptions[0].text)), ['Afternoon', 'Noon']);
  const apply = () => box.locator('button', { hasText: 'Apply' }).click();
  const msg = () => box.locator('.gantt-dates-msg').textContent();
  await a.fill('13/40/2026'); await apply();
  assert.equal(await msg(), 'Type the start date as MM/DD/YYYY.');
  await a.fill('12/09/2026'); await z.fill('12/08/2026'); await apply();
  assert.equal(await msg(), 'The end must come after the start.');
  await a.fill('11/20/2026'); await z.fill('12/08/2026'); await apply();
  assert.match((await msg())!, /no earlier than 11\/30\/2026/);
  assert.equal((await saved()).length, 0);
  await a.fill('12/7/2026'); await box.locator('select').nth(0).selectOption('0'); await box.locator('select').nth(1).selectOption('0');
  await apply();
  assert.equal(await box.count(), 0);
  assert.equal(await lastSaved(), ONE_ROW + '\n- Pour | 2026-12-07 to 2026-12-08');
  // Past the chart's last day: the chart's dates widen and the view moves to the bar.
  await setDates();
  await box.locator('input').nth(0).fill('12/28/2026'); await box.locator('input').nth(1).fill('12/30/2026'); await apply();
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-30\nrow: Design\n- Pour | 2026-12-28 to 2026-12-30');
  await page.waitForTimeout(50);
  const bar = (await page.locator('.gantt-bar').boundingBox())!, sc = (await page.locator('.gantt-scroll').boundingBox())!;
  assert.ok(bar.x >= sc.x && bar.x + bar.width <= sc.x + sc.width, 'the bar is in view');
});

test('arrow buttons under the dates scroll the view by exactly one day each way', async () => {
  await open('range: 2026-11-30 to 2026-12-27\nrow: A');
  const left = () => page.locator('.gantt-scroll').evaluate(e => e.scrollLeft);
  await page.click('[aria-label="One day later"]');
  assert.equal(await left(), 40);
  await page.click('[aria-label="One day later"]');
  assert.equal(await left(), 80);
  await page.click('[aria-label="One day earlier"]');
  assert.equal(await left(), 40);
});

// ---- calendar view (src/calendar.ts): two months side by side ----
const CAL = 'range: 2026-11-30 to 2026-12-13\nview: calendar';
const viewButton = (name: string) => page.getByRole('button', { name, exact: true });
const strips = () => page.locator('.gantt-cal-month').first().locator('.gantt-cal-bar'); // in the first month
const cell = (iso: string) => page.locator('.gantt-cal-month').first().locator(`.gantt-cal-day[data-day="${iso}"]`);
const calTitle = () => page.locator('.gantt-cal-title').textContent();
const monthNames = () => texts('.gantt-cal-name');
const setDatesOn = async (strip: ReturnType<Page['locator']>, a: string, z: string) => {
  await strip.click({ button: 'right' });
  await page.evaluate(() => (window as any).lastMenu.items.find((i: any) => i.title === 'Set dates…').cb());
  const box = page.locator('.modal-test');
  await box.locator('input').nth(0).fill(a);
  await box.locator('input').nth(1).fill(z);
  await box.locator('button', { hasText: 'Apply' }).click();
};
const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

test('calendar: the switch saves "view: calendar", Ctrl+Z asks for undo, and Gantt removes the line', async () => {
  const src = ONE_ROW + '\n- Pour | 2026-12-03';
  await open(src);
  assert.deepEqual(await texts('.gantt-switch button'), ['Gantt', 'Calendar']);
  assert.equal(await viewButton('Gantt').getAttribute('aria-pressed'), 'true');
  await viewButton('Calendar').click();
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-13\nview: calendar\nrow: Design\n- Pour | 2026-12-03');
  assert.equal(await viewButton('Calendar').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.gantt-range').count(), 0, 'no date range button in the calendar');
  assert.equal(await page.locator('.gantt-names, .gantt-add').count(), 0, 'no name column or footer buttons');
  await page.waitForTimeout(50);
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => (window as any).undos), 1);
  await viewButton('Gantt').click();
  assert.equal(await lastSaved(), src);
  assert.equal(await page.locator('.gantt-range').count(), 1);
});

test('calendar: always two months side by side, in a narrow or a wide chart; "view: months" opens it too (D50)', async () => {
  await open('range: 2026-11-30 to 2026-12-13\nview: months');
  await frames();
  assert.deepEqual(await monthNames(), ['December 2026', 'January 2027']);
  assert.equal(await calTitle(), 'December 2026 – January 2027');
  const [a, b] = [(await page.locator('.gantt-cal-month').nth(0).boundingBox())!, (await page.locator('.gantt-cal-month').nth(1).boundingBox())!];
  assert.ok(Math.abs(a.y - b.y) < 1 && b.x > a.x + a.width, 'side by side');
  const c = (await page.locator('.gantt-cal-months').boundingBox())!;
  assert.ok(Math.abs((a.x + b.x + b.width) / 2 - (c.x + c.width / 2)) <= 1, 'centered');
  await page.evaluate(() => { document.getElementById('root')!.style.width = '1200px'; });
  await frames();
  assert.equal(await page.locator('.gantt-cal-month').count(), 2, 'still two in a wide chart');
  await page.evaluate(() => { document.getElementById('root')!.style.width = '400px'; });
  await frames();
  const [n0, n1] = [(await page.locator('.gantt-cal-month').nth(0).boundingBox())!, (await page.locator('.gantt-cal-month').nth(1).boundingBox())!];
  assert.ok(n1.y > n0.y + n0.height - 1, 'the second month goes underneath when two do not fit');
});

test('calendar: a month of weeks, Monday first, every day of the month, neighbors muted, today marked', async () => {
  await open(CAL);
  const dec = page.locator('.gantt-cal-month').first();
  assert.deepEqual(await dec.locator('.gantt-cal-names div').allTextContents(), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.equal(await dec.locator('.gantt-cal-week').count(), 5);
  assert.equal(await dec.locator('.gantt-cal-day:not(.is-other)').count(), 31);
  assert.deepEqual(await dec.locator('.gantt-cal-day.is-other').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.day)),
    ['2026-11-30', '2027-01-01', '2027-01-02', '2027-01-03']);
  assert.equal(await dec.locator('.gantt-cal-day').first().getAttribute('data-day'), '2026-11-30'); // a Monday
  assert.deepEqual(await dec.locator('.gantt-cal-day.is-today').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.day)), ['2026-12-02']);
  assert.equal(await dec.locator('.gantt-cal-day.is-weekend').count(), 10);
});

test('calendar: arrows step one month freely; the months stay after Set dates on a strip saves', async () => {
  await open(CAL + '\nrow: Design\n- Pour | 2027-01-05');
  await page.click('[aria-label="Previous month"]');
  await page.click('[aria-label="Previous month"]');
  assert.deepEqual(await monthNames(), ['October 2026', 'November 2026']); // earlier than two days before today is fine here
  for (let i = 0; i < 3; i++) await page.click('[aria-label="Next month"]');
  assert.deepEqual(await monthNames(), ['January 2027', 'February 2027']);
  assert.ok(await page.evaluate(() => document.activeElement?.classList.contains('gantt')), 'the chart keeps the focus, so Ctrl+Z still works');
  await setDatesOn(strips().first(), '01/06/2027', '01/07/2027');
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2027-01-07\nview: calendar\nrow: Design\n- Pour | 2027-01-06 to 2027-01-07');
  assert.deepEqual(await monthNames(), ['January 2027', 'February 2027'], 'still on the same months after the redraw');
  assert.equal(await strips().count(), 1);
});

test('calendar: a bar across a week boundary is two strips, each named; a bar with no name shows the row name', async () => {
  await open(CAL + '\nrow: Design\n- | 2026-12-05 to 2026-12-08');
  assert.deepEqual(await strips().allTextContents(), ['Design', 'Design']);
  assert.equal(await strips().first().getAttribute('title'), 'Design\n2026-12-05 to 2026-12-08');
  const [a, b] = [(await strips().nth(0).boundingBox())!, (await strips().nth(1).boundingBox())!];
  assert.ok(b.y > a.y + 30, 'second strip in the next week');
});

test('calendar: an afternoon start and a noon end start and end halfway into their days', async () => {
  await open(CAL + '\nrow: Design\n- Pour | 2026-12-03 pm to 2026-12-04 am');
  const s = (await strips().boundingBox())!, d3 = (await cell('2026-12-03').boundingBox())!, d4 = (await cell('2026-12-04').boundingBox())!;
  assert.ok(Math.abs(s.x - (d3.x + d3.width / 2)) <= 1, `left ${s.x} vs ${d3.x + d3.width / 2}`);
  assert.ok(Math.abs(s.x + s.width - (d4.x + d4.width / 2)) <= 1, `right ${s.x + s.width} vs ${d4.x + d4.width / 2}`);
});

test('calendar: Gantt scale; in each week the rows with a bar stack in chart order, and weeks share one height', async () => {
  await open(CAL + '\nrow: A\n- | 2026-12-01 to 2026-12-09\nrow: Far\n- | 2027-03-01\nrow: B\n- | 2026-12-03 to 2026-12-04\nrow: C\n- | 2026-12-08');
  const t = await strips().evaluateAll(els => els.map(e => [e.textContent, (e as HTMLElement).offsetTop, e.getBoundingClientRect().height])) as [string, number, number][];
  const by = (n: string) => t.filter(x => x[0] === n);
  assert.equal(by('Far').length, 0);
  assert.deepEqual(by('A').map(x => x[1]), [24, 24], 'A on the first level in both weeks');
  assert.deepEqual(by('B').map(x => x[1]), [57], 'B one Gantt row (33px) lower');
  assert.deepEqual(by('C').map(x => x[1]), [57], 'C under A in a week without B');
  assert.equal(t[0][2], 20, 'strip as tall as a Gantt bar');
  assert.equal((await cell('2026-12-03').boundingBox())!.width, 40, 'a day as wide as a Gantt day');
  const heights = await page.locator('.gantt-cal-month').first().locator('.gantt-cal-week').evaluateAll(els => els.map(e => (e as HTMLElement).clientHeight));
  assert.ok(heights.every(x => x === heights[0]) && heights[0] >= 18 + 2 * 33, `weeks share the busiest week's height: ${heights}`);
});

test('calendar: the part of a strip over the neighboring month\'s days is faded; the month\'s own part is not (D51)', async () => {
  await open(CAL + '\nrow: Cure\n- Cure | 2026-12-29 to 2027-01-06');
  const months = page.locator('.gantt-cal-month');
  // December's last week runs Dec 28 to Jan 3: full color Dec 29 to 31, faded Jan 1 to 3, the name on the full part.
  const dec = await months.nth(0).locator('.gantt-cal-bar').evaluateAll(els => els.map(e => [(e as HTMLElement).style.left, (e as HTMLElement).style.width, e.classList.contains('is-other'), e.textContent, getComputedStyle(e).opacity]));
  assert.deepEqual(dec, [['40px', '120px', false, 'Cure', '1'], ['160px', '120px', true, '', '0.35']]);
  // January's first week is the same days: faded Dec 29 to 31, full color Jan 1 to 3; its second week is all January.
  const jan = await months.nth(1).locator('.gantt-cal-bar').evaluateAll(els => els.map(e => [(e as HTMLElement).style.left, e.classList.contains('is-other'), e.textContent]));
  assert.deepEqual(jan, [['40px', true, ''], ['160px', false, 'Cure'], ['0px', false, 'Cure']]);
  // A bar wholly over neighboring days is faded and keeps its name.
  await open(CAL + '\nrow: Prep\n- Prep | 2026-11-30');
  assert.deepEqual(await strips().evaluateAll(els => els.map(e => [e.classList.contains('is-other'), e.textContent])), [[true, 'Prep']]);
});

// ---- combined tab (src/combined.ts) over a fake vault ----
const R = 'range: 2026-11-30 to 2026-12-13';
const fence = (body: string) => '```gantt\n' + body + '\n```';
const TWO = `# A\n${fence(`${R}\nrow: First\n- One | 2026-12-02`)}\nmiddle\n${fence(`${R}\nsection: S\nrow: Second\n- Two | 2026-12-02 to 2026-12-03`)}\nend`;
const MANY = {
  'Beta.md': fence(`${R}\nrow: Loose\nsection: Phase 1\nrow: Dig\n- | 2026-12-01\nsection: Phase 2\nrow: Pour\nrow: Cure`),
  'Alpha.md': TWO,
  'Notes/plain.md': 'no chart here',
};
const tab = async (notes: Record<string, string>, store: string | null = null) => {
  await page.setContent(html);
  await page.evaluate(([n, s]) => (window as any).openTab(n, s), [notes, store] as const);
};
const texts = (sel: string) => page.locator(sel).allTextContents();
const rowNames = () => texts('.gantt-label:not(.gantt-section):not(.gantt-heading) .gantt-text');
const notes = () => page.evaluate(() => (window as any).notes as Record<string, string>);
const settleTab = () => page.waitForTimeout(50);
// Open the Filter drop-down and unfold every line of its tree.
async function openFilter() {
  if (!await page.locator('.gantt-filter-pop').count()) await page.click('.gantt-filter-button');
  const closed = page.locator('.gantt-filter-tree .gantt-fold[aria-expanded="false"]');
  while (await closed.count()) await closed.first().click();
}
const treeNames = () => texts('.gantt-filter-name');
const box = (name: string, n = 0) => page.locator('.gantt-filter', { has: page.locator('.gantt-filter-name', { hasText: new RegExp(`^${name}$`) }) }).nth(n).locator('input');
const filterButton = () => page.locator('.gantt-filter-button').textContent();

test('tab: a vault with no charts says so', async () => {
  await tab({ 'a.md': 'just text', 'b.md': '```js\nx\n```' });
  assert.equal(await page.locator('.gantt-empty').textContent(), 'No Gantt charts found in this vault.');
  assert.equal(await page.locator('.gantt-bar').count(), 0);
});

test('tab: one chart shows its heading, rows read-only, and its bars', async () => {
  await tab({ 'Plan.md': `text\n${fence(`${R}\nrow: Design\n- Sketch | 2026-12-01\nrow: Build`)}` });
  assert.deepEqual(await texts('.gantt-note'), ['Plan']);
  assert.deepEqual(await rowNames(), ['Design', 'Build']);
  assert.equal(await page.locator('.gantt-combined input.gantt-name').count(), 0);
  assert.equal(await page.locator('.gantt-bar').count(), 1);
  await openFilter();
  assert.deepEqual(await treeNames(), ['Plan', 'No section', 'Design', 'Build']);
  await page.keyboard.press('Escape');
  await page.click('.gantt-note');
  assert.deepEqual(await page.evaluate(() => (window as any).opened), ['Plan.md']);
});

test('tab: many notes, several charts and sections, in note order', async () => {
  await tab(MANY);
  assert.deepEqual(await texts('.gantt-note'), ['Alpha', 'Alpha (2)', 'Beta']);
  await openFilter();
  assert.deepEqual(await treeNames(), ['Alpha', 'No section', 'First', 'Alpha (2)', 'S', 'Second', 'Beta', 'No section', 'Loose', 'Phase 1', 'Dig', 'Phase 2', 'Pour', 'Cure']);
  assert.deepEqual(await rowNames(), ['First', 'Second', 'Loose', 'Dig', 'Pour', 'Cure']);
  assert.deepEqual(await texts('.gantt-section .gantt-text'), ['S', 'Phase 1', 'Phase 2']);
});

test('tab: unticking a section and a chart hides their rows, and the choice survives a reload', async () => {
  await tab(MANY);
  await openFilter();
  await box('Phase 1').uncheck();
  assert.deepEqual(await rowNames(), ['First', 'Second', 'Loose', 'Pour', 'Cure']);
  await box('Alpha').uncheck();
  assert.deepEqual(await rowNames(), ['Second', 'Loose', 'Pour', 'Cure']);
  assert.deepEqual(await texts('.gantt-note'), ['Alpha (2)', 'Beta']);
  const store = await page.evaluate(() => (window as any).store);
  await tab(MANY, store); // Obsidian restarted: the tab reads the plugin's saved data
  assert.deepEqual(await rowNames(), ['Second', 'Loose', 'Pour', 'Cure']);
  await openFilter();
  assert.equal(await box('Phase 1').isChecked(), false);
  await box('Alpha').check();
  assert.deepEqual(await rowNames(), ['First', 'Second', 'Loose', 'Pour', 'Cure']);
});

test('tab: dragging a bar of the second chart in a note writes that block only; Ctrl+Z puts it back', async () => {
  await tab({ 'A.md': TWO, 'B.md': fence(`${R}\nrow: Other`) });
  await drag(await at(1, 2, 1), await at(1, 5, 0)); // lane 1 is "Second"
  await settleTab();
  assert.equal((await notes())['A.md'], TWO.replace('- Two | 2026-12-02 to 2026-12-03', '- Two | 2026-12-04 pm to 2026-12-06 am'));
  assert.equal((await notes())['B.md'], fence(`${R}\nrow: Other`));
  assert.equal(await page.locator('.gantt-bar').nth(1).evaluate(e => (e as HTMLElement).style.left), (4 * 2 + 1) * 20 + 'px');
  await page.keyboard.press('Control+z');
  await settleTab();
  assert.equal((await notes())['A.md'], TWO);
});

test('tab: after scrolling sideways, moving a bar keeps the view where it was (D40)', async () => {
  await tab({ 'A.md': fence(`${R}\nrow: First\n- One | 2026-12-10 to 2026-12-11`) });
  await page.click('.gantt-range');
  await page.evaluate(() => (window as any).lastMenu.items.find((i: any) => i.title === '4 weeks').cb());
  await settleTab();
  const sc = page.locator('.gantt-scroll');
  await sc.evaluate(e => { e.scrollLeft = 200; });
  const b = (await page.locator('.gantt-bar').first().boundingBox())!;
  await drag({ x: b.x + b.width / 2, y: b.y + 10 }, { x: b.x + b.width / 2 + 40, y: b.y + 10 });
  await settleTab();
  assert.match((await notes())['A.md'], /2026-12-11 to 2026-12-12/);
  assert.equal(await sc.evaluate(e => e.scrollLeft), 200);
});

test('tab: Set dates on a bar writes its note and widens the tab dates to show it (D41)', async () => {
  await tab({ 'A.md': fence(`${R}\nrow: First\n- One | 2026-12-02`) });
  await page.locator('.gantt-bar').first().click({ button: 'right' });
  await page.evaluate(() => (window as any).lastMenu.items.find((i: any) => i.title === 'Set dates…').cb());
  const box = page.locator('.modal-test');
  await box.locator('input').nth(0).fill('12/20/2026');
  await box.locator('input').nth(1).fill('12/21/2026');
  await box.locator('button', { hasText: 'Apply' }).click();
  await settleTab();
  assert.equal((await notes())['A.md'], fence(`${R}\nrow: First\n- One | 2026-12-20 to 2026-12-21`));
  const bar = (await page.locator('.gantt-bar').boundingBox())!, sc = (await page.locator('.gantt-scroll').boundingBox())!;
  assert.ok(bar.x >= sc.x && bar.x + bar.width <= sc.x + sc.width, 'the bar is in view');
});

test('tab: a renamed note and a deleted note update the list', async () => {
  await tab(MANY);
  await page.evaluate(() => (window as any).renameNote('Beta.md', 'Gamma.md'));
  await page.waitForTimeout(1200); // the tab reads the vault again at most once a second
  assert.deepEqual(await texts('.gantt-note'), ['Alpha', 'Alpha (2)', 'Gamma']);
  await page.evaluate(() => (window as any).deleteNote('Alpha.md'));
  await page.waitForTimeout(1200);
  assert.deepEqual(await texts('.gantt-note'), ['Gamma']);
});

test('tab: two sections with the same name have their own checkboxes', async () => {
  await tab({ 'P.md': fence(`${R}\nsection: Testing\nrow: Unit\nsection: Build\nrow: Pour\nsection: Testing\nrow: Load`) });
  await openFilter();
  assert.deepEqual(await treeNames(), ['P', 'Testing', 'Unit', 'Build', 'Pour', 'Testing', 'Load']);
  await page.locator('.gantt-filter-section input').nth(2).uncheck();
  assert.deepEqual(await rowNames(), ['Unit', 'Pour']);
  assert.equal(await page.locator('.gantt-filter-section input').nth(0).isChecked(), true);
});

test('tab: a note change while a bar name box is open does not lose the typed name', async () => {
  await tab({ 'A.md': TWO, 'B.md': fence(`${R}\nrow: Other`) });
  await page.locator('.gantt-bar').nth(0).dblclick();
  await page.keyboard.type('Renamed');
  await page.evaluate(() => (window as any).editNote('B.md', '```gantt\nrange: 2026-11-30 to 2026-12-13\nrow: Changed\n```'));
  await page.waitForTimeout(1200);
  assert.equal(await page.locator('.gantt-bar-input').inputValue(), 'Renamed');
  await page.keyboard.press('Enter');
  await settleTab();
  assert.match((await notes())['A.md'], /- Renamed \| 2026-12-02/);
  await page.waitForTimeout(1200); // the held redraw runs once the box is closed
  assert.ok((await rowNames()).includes('Changed'));
});

test('tab: a refused undo is dropped, so the next Ctrl+Z undoes the change before it', async () => {
  await tab({ 'A.md': TWO });
  await drag(await at(0, 2, 1), await at(0, 4, 1)); // "One" moves two days
  await settleTab();
  await drag(await at(1, 2, 1), await at(1, 5, 0)); // then "Two"
  await settleTab();
  await page.evaluate(() => { const w = window as any; w.notes['A.md'] = w.notes['A.md'].replace('row: Second', 'row: Second by hand'); });
  await page.keyboard.press('Control+z'); // "Two" can no longer be undone: refused
  await settleTab();
  assert.equal((await page.evaluate(() => (window as any).notices)).length, 1);
  await page.keyboard.press('Control+z');
  await settleTab();
  assert.match((await notes())['A.md'], /- One \| 2026-12-02\n/);
});

// ---- stage 3: Filter drop-down, saved filter sets, fold arrow ----
const states = () => page.locator('.gantt-filter').evaluateAll(ls => ls.map(l => {
  const b = l.querySelector('input') as HTMLInputElement;
  return l.querySelector('.gantt-filter-name')!.textContent + (b.indeterminate ? ' ~' : b.checked ? ' on' : ' off');
}));

test('filter: the button counts the notes shown, and the drop-down lists notes folded with counts', async () => {
  await tab(MANY);
  assert.equal(await filterButton(), 'Filter (2 of 2 notes)'); // Alpha has two charts, still one note
  await page.click('.gantt-filter-button');
  assert.deepEqual(await treeNames(), ['Alpha', 'Alpha (2)', 'Beta']);
  assert.deepEqual(await texts('.gantt-filter-count'), ['1 of 1 sections', '1 of 1 sections', '3 of 3 sections']);
  await box('Alpha').uncheck();
  assert.equal(await filterButton(), 'Filter (2 of 2 notes)'); // its second chart is still shown
  await box('Alpha [(]2[)]').uncheck();
  assert.equal(await filterButton(), 'Filter (1 of 2 notes)');
});

test('filter: search narrows to matching names, case ignored, and unfolds them', async () => {
  await tab(MANY);
  await page.click('.gantt-filter-button');
  await page.fill('.gantt-filter-search', 'POUR');
  assert.deepEqual(await treeNames(), ['Beta', 'Phase 2', 'Pour']);
  await page.fill('.gantt-filter-search', 'phase');
  assert.deepEqual(await treeNames(), ['Beta', 'Phase 1', 'Phase 2']); // matching sections listed, still folded
  await page.fill('.gantt-filter-search', '');
  assert.deepEqual(await treeNames(), ['Alpha', 'Alpha (2)', 'Beta']);
});

test('filter: unticking a note hides all its rows, and nothing shows the mixed state', async () => {
  await tab(MANY);
  await openFilter();
  await box('Beta').uncheck();
  assert.deepEqual(await rowNames(), ['First', 'Second']);
  assert.deepEqual(await texts('.gantt-note'), ['Alpha', 'Alpha (2)']);
  const s = await states();
  assert.ok(!s.some(x => x.endsWith('~')), s.join());
  assert.deepEqual(s.slice(6), ['Beta off', 'No section off', 'Loose off', 'Phase 1 off', 'Dig off', 'Phase 2 off', 'Pour off', 'Cure off']);
});

test('filter: unticking one activity shows the mixed state on its section and note, and survives a reload', async () => {
  await tab(MANY);
  await openFilter();
  await box('Pour').uncheck();
  assert.deepEqual(await rowNames(), ['First', 'Second', 'Loose', 'Dig', 'Cure']);
  assert.deepEqual(await texts('.gantt-section .gantt-text'), ['S', 'Phase 1', 'Phase 2']);
  assert.deepEqual((await states()).slice(6), ['Beta ~', 'No section on', 'Loose on', 'Phase 1 on', 'Dig on', 'Phase 2 ~', 'Pour off', 'Cure on']);
  assert.equal(await page.locator('.gantt-filter', { has: page.locator('.gantt-filter-name', { hasText: /^Phase 2$/ }) }).locator('.gantt-filter-count').textContent(), '1 of 2 activities');
  await tab(MANY, await page.evaluate(() => (window as any).store));
  assert.deepEqual(await rowNames(), ['First', 'Second', 'Loose', 'Dig', 'Cure']);
  await openFilter();
  await box('Phase 2').check(); // ticking the mixed section shows all of it again
  assert.deepEqual(await rowNames(), ['First', 'Second', 'Loose', 'Dig', 'Pour', 'Cure']);
});

test('filter: two rows with the same name in one section have their own checkboxes', async () => {
  await tab({ 'P.md': fence(`${R}\nsection: S\nrow: Pour\nrow: Pour\nrow: Cure`) });
  await openFilter();
  await box('Pour', 1).uncheck();
  assert.equal(await page.locator('.gantt-label .gantt-text', { hasText: /^Pour$/ }).count(), 1);
  assert.equal(await box('Pour', 0).isChecked(), true);
});

test('filter: Hide all and Show all', async () => {
  await tab(MANY);
  await openFilter();
  await page.click('text=Hide all');
  assert.deepEqual(await rowNames(), []);
  assert.equal(await filterButton(), 'Filter (0 of 2 notes)');
  await page.click('text=Show all');
  assert.deepEqual(await rowNames(), ['First', 'Second', 'Loose', 'Dig', 'Pour', 'Cure']);
  assert.equal(await filterButton(), 'Filter (2 of 2 notes)');
});

test('filter: the drop-down closes on a click elsewhere and on Escape', async () => {
  await tab(MANY);
  await page.click('.gantt-filter-button');
  await page.click('.gantt-filter-search');
  assert.equal(await page.locator('.gantt-filter-pop').count(), 1);
  await page.mouse.click(860, 650); // outside the tab
  assert.equal(await page.locator('.gantt-filter-pop').count(), 0);
  await page.click('.gantt-filter-button');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.gantt-filter-pop').count(), 0);
});

test('filter sets: save, apply after other changes, survive a reload, rename and delete', async () => {
  await tab(MANY);
  await openFilter();
  await box('Alpha').uncheck();
  await page.click('.gantt-set-add');
  await page.fill('.gantt-set-name', 'No Alpha');
  await page.keyboard.press('Enter');
  assert.deepEqual(await texts('.gantt-set'), ['No Alpha']);
  await openFilter();
  await page.click('text=Show all');
  await box('Cure').uncheck();
  await page.click('.gantt-set');
  assert.deepEqual(await rowNames(), ['Second', 'Loose', 'Dig', 'Pour', 'Cure']);
  await tab(MANY, await page.evaluate(() => (window as any).store));
  await page.click('.gantt-filter-button');
  await page.click('text=Show all');
  await page.click('.gantt-set');
  assert.deepEqual(await rowNames(), ['Second', 'Loose', 'Dig', 'Pour', 'Cure']);
  await page.click('.gantt-set', { button: 'right' });
  await page.evaluate(() => (window as any).lastMenu.items.find((i: any) => i.title === 'Rename').cb());
  await page.fill('.gantt-set-name', 'Beta only');
  await page.keyboard.press('Enter');
  assert.deepEqual(await texts('.gantt-set'), ['Beta only']);
  await page.click('.gantt-set', { button: 'right' });
  await page.evaluate(() => (window as any).lastMenu.items.find((i: any) => i.title === 'Delete').cb());
  assert.deepEqual(await texts('.gantt-set'), []);
  assert.deepEqual(JSON.parse(await page.evaluate(() => (window as any).store)).sets, []);
});

test('fold arrow: hides a note\'s rows without changing the filter, and is remembered', async () => {
  await tab(MANY);
  await page.locator('.gantt-heading .gantt-fold').nth(2).click(); // Beta
  assert.deepEqual(await rowNames(), ['First', 'Second']);
  assert.deepEqual(await texts('.gantt-note'), ['Alpha', 'Alpha (2)', 'Beta']);
  assert.equal(await filterButton(), 'Filter (2 of 2 notes)');
  await tab(MANY, await page.evaluate(() => (window as any).store));
  assert.deepEqual(await rowNames(), ['First', 'Second']);
  await page.locator('.gantt-heading .gantt-fold').nth(2).click();
  assert.deepEqual(await rowNames(), ['First', 'Second', 'Loose', 'Dig', 'Pour', 'Cure']);
});

test('filter: 25 notes draw without errors, and the drop-down list scrolls', async () => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const many: Record<string, string> = {};
  for (let i = 1; i <= 25; i++) many[`Note ${String(i).padStart(2, '0')}.md`] = fence(`${R}\nrow: Loose\nsection: Phase\nrow: Dig\n- | 2026-12-01\nrow: Pour`);
  await tab(many);
  await page.click('.gantt-filter-button');
  assert.equal(await filterButton(), 'Filter (25 of 25 notes)');
  assert.equal(await page.locator('.gantt-note').count(), 25);
  assert.equal(await page.locator('.gantt-filter').count(), 25);
  const list = page.locator('.gantt-filter-tree');
  assert.ok(await list.evaluate(e => e.scrollHeight > e.clientHeight && e.clientHeight <= 320));
  await openFilter();
  assert.equal(await page.locator('.gantt-filter').count(), 25 * 6);
  assert.deepEqual(errors, []);
});

// ---- stage 3 corrections ----
test('filter: a press on the timeline while the drop-down is open closes it and draws the bar on the right days', async () => {
  await tab(MANY);
  await page.click('.gantt-filter-button');
  await drag(await at(0, 10), await at(0, 11, 1)); // row "First", clear of the drop-down
  await settleTab();
  assert.equal(await page.locator('.gantt-filter-pop').count(), 0);
  assert.match((await notes())['Alpha.md'], /row: First\n- One \| 2026-12-02\n- \| 2026-12-10 to 2026-12-11\n/);
});

test('filter: in a popout window the drop-down still closes on a click elsewhere and on Escape', async () => {
  await tab(MANY);
  await page.evaluate(() => new Promise(r => { const f = document.createElement('iframe'); f.style.cssText = 'width:880px;height:600px'; f.onload = r; document.body.append(f); }));
  await page.evaluate(() => { const w = window as any; document.querySelector('iframe')!.contentDocument!.body.append(w.view.contentEl); w.view.draw(); });
  const frame = page.frameLocator('iframe'), pop = frame.locator('.gantt-filter-pop');
  await frame.locator('.gantt-filter-button').click();
  assert.equal(await pop.count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(await pop.count(), 0);
  await frame.locator('.gantt-filter-button').click();
  await frame.locator('.gantt-note').first().click();
  assert.equal(await pop.count(), 0);
});

test('filter: with a search typed, Hide all and Show all switch only what the search shows', async () => {
  await tab(MANY);
  await page.click('.gantt-filter-button');
  await page.fill('.gantt-filter-search', 'pour');
  await page.click('text=Hide all');
  assert.deepEqual(await rowNames(), ['First', 'Second', 'Loose', 'Dig', 'Cure']);
  await page.fill('.gantt-filter-search', 'alpha');
  await page.click('text=Hide all');
  assert.deepEqual(await rowNames(), ['Loose', 'Dig', 'Cure']);
  await page.fill('.gantt-filter-search', 'pour');
  await page.click('text=Show all');
  assert.deepEqual(await rowNames(), ['Loose', 'Dig', 'Pour', 'Cure']);
});

test('filter: ticking a box keeps saved keys of lines no longer in the chart', async () => {
  const stale = JSON.stringify(['Beta.md', 0, 'Phase 2', 0, 'Gone', 0]);
  await tab(MANY, JSON.stringify({ hidden: [stale], folded: [], sets: [] }));
  await openFilter();
  await box('Cure').uncheck();
  const hidden = JSON.parse(await page.evaluate(() => (window as any).store)).hidden;
  assert.deepEqual(hidden, [stale, JSON.stringify(['Beta.md', 0, 'Phase 2', 0, 'Cure', 0])]);
});

test('tab calendar: the switch is saved in plugin data, filters apply, and Set dates writes the note', async () => {
  await tab(MANY);
  await viewButton('Calendar').click();
  assert.equal(JSON.parse(await page.evaluate(() => (window as any).store)).view, 'calendar');
  assert.equal(await page.locator('.gantt-cal-month').count(), 2);
  assert.deepEqual(await strips().allTextContents(), ['One', 'Two', 'Dig']);
  const store = await page.evaluate(() => (window as any).store);
  await tab(MANY, store); // reopened: still the calendar
  assert.equal(await page.locator('.gantt-cal').count(), 1);
  assert.equal(await page.locator('.gantt-filter-bar').count(), 1);
  await openFilter();
  await box('Phase 1').uncheck();
  await page.keyboard.press('Escape');
  assert.deepEqual(await strips().allTextContents(), ['One', 'Two']);
  await setDatesOn(strips().first(), '12/20/2026', '12/21/2026');
  await settleTab();
  assert.equal((await notes())['Alpha.md'], TWO.replace('- One | 2026-12-02', '- One | 2026-12-20 to 2026-12-21'));
  assert.deepEqual(await strips().allTextContents(), ['Two', 'One', 'One'], 'One now crosses a Sunday');
  await viewButton('Gantt').click();
  assert.equal(JSON.parse(await page.evaluate(() => (window as any).store)).view, 'gantt');
  assert.equal(await page.locator('.gantt-cal').count(), 0);
});

test('tab: the dates and the months fill the tab\'s width, and follow it when it is resized (D52)', async () => {
  await tab(MANY);
  await page.evaluate(() => { document.getElementById('root')!.style.width = '1200px'; (window as any).view.onResize(); });
  // Name column 160px, then 40px a day: 1200 - 160 - 3 leaves room for 25 whole days, past the chosen 14;
  // four weeks more are drawn beyond that so the view can always be moved (D53).
  assert.equal(await page.locator('.gantt-day').count(), 25 + 28);
  assert.equal(await page.locator('.gantt-range').textContent(), 'Nov 30 – Dec 13', 'the chosen dates are unchanged');
  await page.evaluate(() => { document.getElementById('root')!.style.width = '700px'; (window as any).view.onResize(); });
  assert.equal(await page.locator('.gantt-day').count(), 14 + 28, 'never fewer than the chosen dates');
  await viewButton('Calendar').click();
  await page.evaluate(() => { document.getElementById('root')!.style.width = '1300px'; (window as any).view.onResize(); });
  // Each month 282px plus 24px between: four fit in 1300px.
  assert.deepEqual(await monthNames(), ['December 2026', 'January 2027', 'February 2027', 'March 2027']);
  assert.equal(await calTitle(), 'December 2026 – March 2027');
  await page.click('[aria-label="Next month"]');
  assert.deepEqual(await monthNames(), ['January 2027', 'February 2027', 'March 2027', 'April 2027'], 'the arrow moves one month');
  await page.click('[aria-label="Previous month"]');
  assert.equal((await monthNames())[0], 'December 2026');
  await page.evaluate(() => { document.getElementById('root')!.style.width = '500px'; (window as any).view.onResize(); });
  assert.equal(await page.locator('.gantt-cal-month').count(), 2, 'never fewer than two');
});

test('tab: in a wide tab the arrows and the scroll bar move the dates, and more days come at the right end (D53)', async () => {
  await tab({ 'A.md': fence(`${R}\nrow: First\n- One | 2026-12-02\n- Late | 2027-02-20`) });
  await page.evaluate(() => { document.getElementById('root')!.style.width = '1200px'; (window as any).view.onResize(); });
  const sc = page.locator('.gantt-scroll'), left = () => sc.evaluate(e => e.scrollLeft);
  assert.equal(await page.locator('.gantt-nav.is-idle').count(), 0, 'the scroll bar shows');
  await page.click('[aria-label="One day later"]');
  assert.equal(await left(), 40, 'the right arrow moves one day');
  await page.click('[aria-label="One day earlier"]');
  assert.equal(await left(), 0, 'the left arrow moves back to the first day');
  const t = (await page.locator('.gantt-thumb').boundingBox())!;
  await drag({ x: t.x + 5, y: t.y + 4 }, { x: t.x + 105, y: t.y + 4 });
  assert.ok(await left() > 100, 'dragging the slider moves the dates');
  // A bar far past the chosen dates is drawn and can be scrolled to.
  assert.equal(await page.locator('.gantt-bar').count(), 2);
  const days0 = await page.locator('.gantt-day').count();
  await sc.evaluate(e => { e.scrollLeft = e.scrollWidth; });
  await page.waitForTimeout(50);
  assert.equal(await page.locator('.gantt-day').count(), days0 + 28, 'four more weeks at the right end');
  assert.ok(await left() > 0, 'the view stays where it was');
});

test('in a note, the chart keeps its chosen dates and two months whatever the width (D52)', async () => {
  await page.setContent(html.replace('#root{width:800px}', '#root{width:1300px}'));
  await page.evaluate(s => (window as any).start(s), ONE_ROW);
  await page.waitForSelector('#root .gantt');
  assert.equal(await page.locator('.gantt-day').count(), 14);
  await viewButton('Calendar').click();
  assert.equal(await page.locator('.gantt-cal-month').count(), 2);
});

test('tab calendar: a choice saved by an earlier version, "months" or calendar: true, opens the calendar', async () => {
  for (const old of [{ view: 'months' }, { calendar: true }]) {
    await tab(MANY, JSON.stringify({ hidden: [], folded: [], sets: [], ...old }));
    assert.equal(await page.locator('.gantt-cal-month').count(), 2);
  }
});
