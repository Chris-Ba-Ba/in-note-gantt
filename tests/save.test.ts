// Checks how src/main.ts writes chart text back into a note, using a fake Obsidian (a note held in memory).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const dir = fileURLToPath(new URL('..', import.meta.url));
const fake = `
export class TFile {}
export class TAbstractFile {}
export class ItemView {}
export class MarkdownView {}
export class Menu {}
export class Modal {}
export function setIcon() {}
export class Notice { constructor(m) { globalThis.notices.push(m); } }
export class Plugin {
  constructor() {
    const file = new TFile();
    this.app = {
      workspace: globalThis.workspace ?? { getLeavesOfType: () => [], onLayoutReady: () => {} },
      vault: {
        on: (name, fn) => { globalThis.on[name] = fn; },
        getAbstractFileByPath: () => file,
        process: async (_f, fn) => { await null; globalThis.note = fn(globalThis.note); },
      },
    };
  }
  registerMarkdownCodeBlockProcessor(_lang, fn) { globalThis.processor = fn; }
  addCommand() {}
  registerView() {}
  addRibbonIcon() {}
  registerEvent() {}
  async loadData() { return globalThis.stored; }
  async saveData(d) { globalThis.stored = d; }
}`;
const out = await esbuild.build({
  entryPoints: [dir + 'src/main.ts'], bundle: true, write: false, format: 'esm',
  plugins: [{ name: 'fakes', setup(b) {
    b.onResolve({ filter: /^obsidian$/ }, () => ({ path: 'obsidian', namespace: 'fake' }));
    b.onResolve({ filter: /view\.ts$/ }, () => ({ path: 'view', namespace: 'fake' }));
    b.onLoad({ filter: /^obsidian$/, namespace: 'fake' }, () => ({ contents: fake }));
    b.onLoad({ filter: /^view$/, namespace: 'fake' }, () => ({ contents: 'export function renderChart(el, src, host) { globalThis.host = host; } export function drawTimeline() {} export function h() {}' }));
  } }],
});
const G = globalThis as any;
const Plugin = (await import('data:text/javascript,' + encodeURIComponent(out.outputFiles[0].text))).default;

// Draw every gantt block in the note the way Obsidian would; returns the host of chart number `n`.
function draw(n = 0) {
  const lines = G.note.split('\n');
  const starts = lines.flatMap((l: string, i: number) => l.startsWith('```gantt') ? [i] : []);
  const s = starts[n], e = lines.indexOf('```', s + 1);
  G.processor(lines.slice(s + 1, e).join('\n') + '\n', {}, { sourcePath: 'a.md', getSectionInfo: () => ({ lineStart: s, lineEnd: e }) });
  return G.host;
}
const settle = () => new Promise(r => setTimeout(r, 10));
async function setup(note: string) {
  G.note = note; G.notices = []; G.on = {}; G.workspace = undefined;
  G.plugin = new Plugin();
  await G.plugin.onload();
}
const R = 'range: 2026-11-30 to 2026-12-13';

test('two edits before the chart redraws are both saved (type a row name, then press "+")', async () => {
  await setup(`text\n\`\`\`gantt\n${R}\nrow: \n\`\`\`\nafter`);
  const host = draw();
  host.save(`${R}\nrow: Design`);
  host.save(`${R}\nrow: Design\n- | 2026-12-03`);
  await settle();
  assert.equal(G.note, `text\n\`\`\`gantt\n${R}\nrow: Design\n- | 2026-12-03\n\`\`\`\nafter`);
  assert.deepEqual(G.notices, []);
});

test('an empty block gets its first row; undo puts it back to empty', async () => {
  await setup('```gantt\n```');
  const host = draw();
  host.save(`${R}\nrow: `);
  await settle();
  assert.equal(G.note, `\`\`\`gantt\n${R}\nrow: \n\`\`\``);
  draw().undo();
  await settle();
  assert.equal(G.note, '```gantt\n```');
});

test('Windows line endings in the note are kept', async () => {
  await setup(`\`\`\`gantt\r\n${R}\r\n\`\`\`\r\n`);
  G.note = G.note.replace(/\r/g, ''); // draw() reads lines without \r, like Obsidian
  const lines = G.note;
  G.note = lines.replace(/\n/g, '\r\n');
  const s = 0, e = 2;
  G.processor(`${R}\n`, {}, { sourcePath: 'a.md', getSectionInfo: () => ({ lineStart: s, lineEnd: e }) });
  G.host.save(`${R}\nrow: A`);
  await settle();
  assert.equal(G.note, `\`\`\`gantt\r\n${R}\r\nrow: A\r\n\`\`\`\r\n`);
});

test('if the block was changed by hand meanwhile, nothing is overwritten', async () => {
  await setup(`\`\`\`gantt\n${R}\n\`\`\``);
  const host = draw();
  G.note = `\`\`\`gantt\n${R}\nrow: typed by hand\n\`\`\``;
  host.save(`${R}\nrow: A`);
  await settle();
  assert.equal(G.note, `\`\`\`gantt\n${R}\nrow: typed by hand\n\`\`\``);
  assert.equal(G.notices.length, 1);
});

test('undo never writes an old chart into a new chart at the same line', async () => {
  await setup(`\`\`\`gantt\n${R}\nrow: B\n\`\`\``);
  draw().save(`${R}\nrow: B2`);
  await settle();
  G.note = `\`\`\`gantt\n${R}\nrow: New chart\n\`\`\``; // chart replaced by hand
  draw().undo();
  await settle();
  assert.equal(G.note, `\`\`\`gantt\n${R}\nrow: New chart\n\`\`\``);
});

test('a chart inside a callout is left alone, with a message', async () => {
  await setup(`> [!note]\n> \`\`\`gantt\n> ${R}\n> \`\`\``);
  G.processor(`${R}\n`, {}, { sourcePath: 'a.md', getSectionInfo: () => ({ lineStart: 1, lineEnd: 3 }) });
  G.host.save(`${R}\nrow: A`);
  await settle();
  assert.equal(G.note, `> [!note]\n> \`\`\`gantt\n> ${R}\n> \`\`\``);
  assert.match(G.notices[0], /callouts/);
});

test('a note with Windows line endings and one Unix line above the chart: the edit lands in the block, endings kept', async () => {
  await setup(`a\nb\r\n\`\`\`gantt\r\n${R}\r\n\`\`\`\r\nafter`);
  G.processor(`${R}\n`, {}, { sourcePath: 'a.md', getSectionInfo: () => ({ lineStart: 2, lineEnd: 4 }) });
  G.host.save(`${R}\nrow: A`);
  await settle();
  assert.equal(G.note, `a\nb\r\n\`\`\`gantt\r\n${R}\r\nrow: A\r\n\`\`\`\r\nafter`);
});

test('renaming a note while the combined tab is closed moves its saved filters, activity filters, folds and filter sets', async () => {
  const k = (...a: unknown[]) => JSON.stringify(a);
  const row = (p: string) => k(p, 0, null, 0, 'Dig', 1);
  G.stored = { hidden: [k('Beta.md', 0), k('Beta.md', 1, 'Testing', 1), row('Beta.md'), k('Other.md', 0)],
    folded: [k('Beta.md', 1)], sets: [{ name: 'Set', hidden: [row('Beta.md'), k('Other.md', 0)] }] };
  await setup('');
  G.on.rename({ path: 'Gamma.md' }, 'Beta.md');
  await settle();
  assert.deepEqual(G.stored.hidden, [k('Gamma.md', 0), k('Gamma.md', 1, 'Testing', 1), row('Gamma.md'), k('Other.md', 0)]);
  assert.deepEqual(G.stored.folded, [k('Gamma.md', 1)]);
  assert.deepEqual(G.stored.sets[0].hidden, [row('Gamma.md'), k('Other.md', 0)]);
  G.stored = undefined;
});

test('the combined chart opens as a tab in the main area, and an old side panel tab is closed', async () => {
  const left = {}, main = {}, calls: string[] = [];
  const leaf = (root: object, name: string) => ({ getRoot: () => root, detach() { calls.push('close ' + name); }, async setViewState() { calls.push('show ' + name); } });
  let leaves = [leaf(left, 'old side tab')];
  G.note = ''; G.notices = []; G.on = {};
  G.workspace = {
    leftSplit: left, rightSplit: {}, rootSplit: main,
    getLeavesOfType: () => leaves,
    onLayoutReady: (fn: () => void) => fn(),
    getLeaf: (where: string) => { calls.push('new ' + where); leaves = [leaf(main, 'main tab')]; return leaves[0]; },
    revealLeaf: () => calls.push('reveal'),
  };
  G.plugin = new Plugin();
  await G.plugin.onload();
  assert.deepEqual(calls, ['close old side tab']);
  leaves = [];
  await G.plugin.openCombined();
  assert.deepEqual(calls, ['close old side tab', 'new tab', 'show main tab', 'reveal']);
  await G.plugin.openCombined(); // a second click goes back to the same tab
  assert.deepEqual(calls.slice(4), ['reveal']);
});
