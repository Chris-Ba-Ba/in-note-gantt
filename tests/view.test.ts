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

const open = async (source: string) => { await page.setContent(html); await page.evaluate(s => (window as any).start(s), source); };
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

test('row color: pick from the list of seventeen; bars take the color with darker 3px ends', async () => {
  await open(ONE_ROW + '\n- | 2026-12-03');
  await page.click('.gantt-color');
  assert.equal(await page.locator('.gantt-swatch').count(), 17); // sixteen colors plus the theme color
  await page.click('[aria-label="Crimson"]');
  assert.equal(await page.locator('.gantt-palette').count(), 0);
  assert.equal(await lastSaved(), 'range: 2026-11-30 to 2026-12-13\nrow: Design | #d64651\n- | 2026-12-03');
  const [bg, edge, width] = await page.locator('.gantt-bar').evaluate(e => { const s = getComputedStyle(e); return [s.backgroundColor, s.borderLeftColor, s.borderRightWidth]; });
  assert.equal(bg, 'rgb(214, 70, 81)');
  assert.equal(width, '3px');
  const nums = (c: string) => c.match(/[\d.]+/g)!.map(Number);
  const [r, g, b] = nums(edge).slice(-3).map(v => v <= 1 ? v * 255 : v); // color-mix may report srgb 0..1
  assert.ok(r < 214 && g < 70 && b < 81, `edge ${edge} should be darker than the fill`);
  // Bar names stay readable: dark text on the lightest color, white on the darkest, theme color last in the list.
  assert.equal(await page.locator('.gantt-bar').evaluate(e => getComputedStyle(e).color), 'rgb(0, 0, 0)');
  await page.click('.gantt-color');
  assert.equal(await page.locator('.gantt-swatch').last().getAttribute('aria-label'), 'Theme color');
  await page.click('[aria-label="Lemon"]');
  assert.equal(await page.locator('.gantt-bar').evaluate(e => getComputedStyle(e).color), 'rgb(0, 0, 0)');
  await page.click('.gantt-color');
  await page.click('[aria-label="Navy"]');
  assert.equal(await page.locator('.gantt-bar').evaluate(e => getComputedStyle(e).color), 'rgb(255, 255, 255)');
  await page.click('.gantt-color'); // a click elsewhere closes the list without saving
  await page.mouse.click(5, 5);
  assert.equal(await page.locator('.gantt-palette').count(), 0);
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
