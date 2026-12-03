// Main-area tab that shows the bars of every gantt chart in the vault on one timeline, with a Filter drop-down
// (note > section > activity), saved filter sets, and a fold arrow per note heading.
import { ItemView, Menu, Modal, Notice, TAbstractFile, TFile, setIcon, type App, type Plugin, type WorkspaceLeaf } from 'obsidian';
import { blocks, parse, serialize, setWeeks, today, PAST_DAYS, type Chart, type Range, type ViewKind } from './model.ts';
import { drawTimeline, h, type Group, type ViewState } from './view.ts';
import { blockAt, openEditor, run, writeBlock } from './write.ts';

export const VIEW_TYPE = 'gantt-combined';
interface Entry { path: string; index: number; name: string; source: string; chart: Chart }
export interface FilterSet { name: string; hidden: string[] }
// hidden: keys of unticked charts, sections and activities; folded: keys of charts folded in the timeline;
// view: Gantt or the two-month calendar; calendar: true, or view: 'months', is how earlier versions saved it.
export interface Data { hidden: string[]; folded: string[]; sets: FilterSet[]; range?: Range; view?: ViewKind | 'months'; calendar?: boolean }
interface Owner { data: Data; saveData(d: Data): Promise<void> } // the plugin, which loads and keeps the data
type Step = { path: string; index: number; before: string; after: string };
// One line of the filter tree. item: the chart item it draws (section heading or row), -1 for none.
interface Line { label: string; key: string; kids: Line[]; item: number }

// Filter keys: [note path, block number in the note], then for a section its name (null for the rows above the
// first section) and how many sections of that name come before it, then for an activity its row name and how many
// rows of that name come before it in the section. Saved keys from stage 2 (charts, sections) keep their meaning.
const key = (...parts: unknown[]) => JSON.stringify(parts);

export const loadFilters = async (p: Plugin): Promise<Data> => Object.assign({ hidden: [], folded: [], sets: [] }, (await p.loadData()) as Partial<Data> | null);

// A note moved from `old` to `path`: its saved filters, folds and filter sets move with it. True if any did.
export function renameFilters(data: Data, old: string, path: string) {
  let moved = false;
  const move = (keys: string[]) => keys.map(k => {
    const a = JSON.parse(k) as unknown[];
    if (a[0] !== old) return k;
    moved = true;
    return JSON.stringify([path, ...a.slice(1)]);
  });
  data.hidden = move(data.hidden);
  data.folded = move(data.folded);
  for (const s of data.sets) s.hidden = move(s.hidden);
  return moved;
}

function tree(e: Entry): Line {
  const chart: Line = { label: e.name, key: key(e.path, e.index), kids: [], item: -1 };
  const secs: { name: string | null; node: Line; rows: string[] }[] = [];
  e.chart.items.forEach((it, i) => {
    if (it.kind === 'section' || !secs.length) { // rows above the first section go under "No section"
      const name = it.kind === 'section' ? it.name : null;
      const node = { label: name === null ? 'No section' : name || 'Untitled section', kids: [], item: it.kind === 'section' ? i : -1,
        key: key(e.path, e.index, name, secs.filter(s => s.name === name).length) };
      secs.push({ name, node, rows: [] });
      chart.kids.push(node);
    }
    if (it.kind !== 'row') return;
    const s = secs.at(-1)!;
    s.node.kids.push({ label: it.name || 'Untitled activity', kids: [], item: i,
      key: key(e.path, e.index, s.name, secs.filter(x => x.name === s.name).length - 1, it.name, s.rows.filter(r => r === it.name).length) });
    s.rows.push(it.name);
  });
  return chart;
}

// The lines with nothing inside them under `n`, each with whether it is shown (neither it nor a line above it unticked).
const leaves = (n: Line, hidden: Set<string>, off = false): [Line, boolean][] => {
  off ||= hidden.has(n.key);
  return n.kids.length ? n.kids.flatMap(k => leaves(k, hidden, off)) : [[n, !off]];
};
const shown = (n: Line, hidden: Set<string>, off = false) => leaves(n, hidden, off).some(l => l[1]);

// Tick or untick `target` inside `chart`, then write the chart's keys again as few as possible:
// a fully unticked line by its own key, a mixed one by the keys inside it.
function setShown(chart: Line, target: Line, on: boolean, hidden: string[]) {
  const set = new Set(hidden), want = new Map(leaves(chart, set));
  for (const [l] of leaves(target, set)) want.set(l, on);
  const keys = (n: Line): string[] => {
    const v = leaves(n, new Set()).map(([l]) => want.get(l));
    return v.every(Boolean) ? [] : v.some(Boolean) ? n.kids.flatMap(keys) : [n.key];
  };
  const all = (n: Line): string[] => [n.key, ...n.kids.flatMap(all)];
  const current = new Set(all(chart)); // keys of lines no longer in the chart are kept as they are
  return [...hidden.filter(k => !current.has(k)), ...keys(chart)];
}

export class CombinedView extends ItemView {
  range: Range = { from: 0, to: 0 };
  entries: Entry[] = [];
  trees: Line[] = [];
  history: Step[] = [];
  state: ViewState = { scroll: 0, focus: false, focusItem: -1 };
  timer = 0;
  filterOpen = false; // the Filter drop-down, with its search text, unfolded lines and scroll, kept across redraws
  query = '';
  unfolded = new Set<string>();
  treeScroll = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: Owner, private now = () => new Date()) { super(leaf); }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return 'Combined Gantt chart'; }
  getIcon() { return 'calendar-range'; }
  get data() { return this.plugin.data; }

  // The drop-down closes on a click outside the filter bar, or Escape.
  outside = (e: Event) => {
    if (this.filterOpen && !this.contentEl.querySelector('.gantt-filter-bar')?.contains(e.target as Node)) this.closeFilter();
  };
  escape = (e: KeyboardEvent) => { if (this.filterOpen && e.key === 'Escape') this.closeFilter(); };
  doc?: Document; // the window the drop-down is open in (the tab may sit in a popout window)
  listen(doc?: Document) {
    this.doc?.removeEventListener('pointerdown', this.outside, true);
    this.doc?.removeEventListener('keydown', this.escape);
    this.doc = doc;
    doc?.addEventListener('pointerdown', this.outside, true);
    doc?.addEventListener('keydown', this.escape);
  }
  // Takes the drop-down away without redrawing, so a press that closed it goes on to work on the timeline.
  closeFilter() {
    this.filterOpen = false;
    this.listen();
    this.contentEl.querySelector('.gantt-filter-pop')?.remove();
    this.contentEl.querySelector('.gantt-filter-button')?.classList.remove('is-active');
  }

  async onOpen() {
    const first = today(this.now()) - PAST_DAYS;
    if (this.data.range) {
      const { from, to } = this.data.range; // never more than two days back, keeping the length
      this.range = { from: Math.max(from, first), to: to + Math.max(0, first - from) };
    } else setWeeks(this.range, 2, first + PAST_DAYS);

    const later = (f: TAbstractFile) => { if (f instanceof TFile && f.extension === 'md') this.schedule(); };
    this.registerEvent(this.app.vault.on('modify', later));
    this.registerEvent(this.app.vault.on('create', later));
    this.registerEvent(this.app.vault.on('delete', later));
    this.registerEvent(this.app.vault.on('rename', later)); // saved filters are moved by the plugin (main.ts)
    await this.refresh();
  }

  async onClose() {
    window.clearTimeout(this.timer);
    this.listen();
  }

  // Read the vault again at most once a second, so typing in a note does not slow Obsidian down.
  schedule() {
    if (!this.timer) this.timer = window.setTimeout(() => { this.timer = 0; void this.refresh(); }, 1000);
  }

  // ponytail: reads every note on each change; read only the changed note if big vaults feel slow.
  async refresh() {
    if (this.state.busy) return this.schedule(); // a drag or bar name box is open: redraw once it ends
    const t = today(this.now()), entries: Entry[] = [];
    const files = this.app.vault.getMarkdownFiles().sort((a, b) => a.path.localeCompare(b.path));
    for (const f of files) {
      const text = openEditor(this.app, f.path)?.getValue() ?? await this.app.vault.cachedRead(f);
      blocks(text).forEach((source, index) =>
        entries.push({ path: f.path, index, source, chart: parse(source, t), name: f.basename + (index ? ` (${index + 1})` : '') }));
    }
    this.entries = entries;
    this.draw();
  }

  changed() { void this.plugin.saveData(this.data); this.draw(); }

  // Obsidian calls this when the tab changes size: draw again so the dates or months fill the new width (D52).
  private width = 0;
  onResize() {
    if (this.contentEl.clientWidth === this.width) return;
    this.width = this.contentEl.clientWidth;
    if (this.state.busy) return this.schedule();
    this.draw();
  }

  draw() {
    const root = this.contentEl;
    root.replaceChildren();
    root.classList.add('gantt-combined');
    if (!this.entries.length) return h('div', 'gantt-empty', root, 'No Gantt charts found in this vault.');
    const hidden = new Set(this.data.hidden), folded = new Set(this.data.folded);
    this.trees = this.entries.map(tree);

    const bar = h('div', 'gantt-filter-bar', root);
    const btn = h('button', 'gantt-filter-button' + (this.filterOpen ? ' is-active' : ''), bar);
    setIcon(h('span', 'gantt-range-icon', btn), 'filter');
    const notes = new Set(this.entries.map(e => e.path)); // a note counts as shown if any of its charts is
    const on = new Set(this.entries.filter((e, i) => shown(this.trees[i], hidden)).map(e => e.path));
    h('span', '', btn, `Filter (${on.size} of ${notes.size} notes)`);
    btn.onclick = () => { this.filterOpen = !this.filterOpen; this.draw(); };
    this.data.sets.forEach((s, i) => {
      const chip = h('button', 'gantt-set', bar, s.name);
      chip.onclick = () => { this.data.hidden = [...s.hidden]; this.changed(); };
      chip.oncontextmenu = e => {
        e.preventDefault();
        new Menu()
          .addItem(x => x.setTitle('Rename').setIcon('pencil').onClick(() =>
            new NameModal(this.app, 'Rename filter set', s.name, n => { s.name = n; this.changed(); }).open()))
          .addItem(x => x.setTitle('Delete').setIcon('trash').onClick(() => { this.data.sets.splice(i, 1); this.changed(); }))
          .showAtMouseEvent(e);
      };
    });
    const add = h('button', 'gantt-set-add', bar, 'Save current filter as…');
    add.onclick = () => new NameModal(this.app, 'Save current filter as…', '', n => {
      this.data.sets.push({ name: n, hidden: [...this.data.hidden] });
      this.changed();
    }).open();
    if (this.filterOpen) this.dropdown(bar);
    else this.listen();

    const groups: Group[] = [];
    this.entries.forEach((e, i) => {
      const t = this.trees[i];
      if (!shown(t, hidden)) return;
      const off = new Set<number>();
      for (const s of t.kids) {
        if (!shown(s, hidden) && s.item >= 0) off.add(s.item);
        for (const [l, on] of leaves(s, hidden)) if (!on && l.item >= 0) off.add(l.item);
      }
      groups.push({
        chart: e.chart, heading: e.name, hidden: off, folded: folded.has(t.key),
        fold: () => { this.data.folded = folded.has(t.key) ? this.data.folded.filter(k => k !== t.key) : [...this.data.folded, t.key]; this.changed(); },
        open: () => void this.app.workspace.openLinkText(e.path, '', false),
        save: () => this.save(e),
      });
    });
    drawTimeline(h('div', '', root), {
      app: this.app, state: this.state, undo: () => this.undo(),
      range: this.range, setRange: () => { this.data.range = { ...this.range }; void this.plugin.saveData(this.data); this.draw(); },
      labelWidth: 160, editRows: false, groups, fill: true,
      view: this.data.view ? (this.data.view === 'gantt' ? 'gantt' : 'calendar') : this.data.calendar ? 'calendar' : 'gantt',
      setView: v => { this.data.view = v; delete this.data.calendar; this.state.focus = true; this.changed(); },
    }, this.now());
  }

  dropdown(bar: HTMLElement) {
    this.listen(bar.ownerDocument);
    const pop = h('div', 'gantt-filter-pop', bar);
    const search = h('input', 'gantt-filter-search', pop);
    search.type = 'search';
    search.placeholder = 'Search notes, sections, activities';
    search.value = this.query;
    const actions = h('div', 'gantt-filter-actions', pop);
    const list = h('div', 'gantt-filter-tree', pop);
    search.oninput = () => { this.query = search.value; this.tree(list); };
    // With a search typed, Show all and Hide all switch only the lines it matches; otherwise everything.
    const all = (on: boolean) => {
      const q = this.query.trim().toLowerCase();
      if (!q) this.data.hidden = on ? [] : this.trees.map(t => t.key);
      const visit = (chart: Line, n: Line): void => n.label.toLowerCase().includes(q)
        ? void (this.data.hidden = setShown(chart, n, on, this.data.hidden))
        : n.kids.forEach(k => visit(chart, k));
      if (q) this.trees.forEach(t => visit(t, t));
      this.changed();
    };
    h('button', '', actions, 'Show all').onclick = () => all(true);
    h('button', '', actions, 'Hide all').onclick = () => all(false);
    this.tree(list);
    list.scrollTop = this.treeScroll;
    list.onscroll = () => { this.treeScroll = list.scrollTop; };
    if (!pop.ownerDocument.activeElement || pop.ownerDocument.activeElement === pop.ownerDocument.body) search.focus();
  }

  tree(list: HTMLElement) {
    list.replaceChildren();
    const q = this.query.trim().toLowerCase(), hidden = new Set(this.data.hidden);
    const has = (n: Line) => n.label.toLowerCase().includes(q);
    const hit = (n: Line): boolean => has(n) || n.kids.some(hit);
    const CLS = ['', ' gantt-filter-section', ' gantt-filter-row'];
    // under: a line above matched the search, so everything inside it stays listed. off: a line above is unticked.
    const line = (chart: Line, n: Line, depth: number, under: boolean, off: boolean) => {
      if (q && !under && !hit(n)) return;
      const ls = leaves(n, hidden, off), on = ls.filter(l => l[1]).length;
      const open = n.kids.length > 0 && (q && n.kids.some(hit) || this.unfolded.has(n.key));
      const row = h('div', 'gantt-filter' + CLS[depth], list);
      row.style.paddingLeft = depth * 16 + 'px';
      const arrow = h('span', n.kids.length ? 'gantt-fold clickable-icon' : 'gantt-fold-space', row);
      if (n.kids.length) {
        arrow.setAttribute('aria-expanded', String(open));
        setIcon(arrow, open ? 'chevron-down' : 'chevron-right');
        arrow.onclick = () => { this.unfolded.has(n.key) ? this.unfolded.delete(n.key) : this.unfolded.add(n.key); this.tree(list); };
      }
      const lab = h('label', '', row);
      const box = h('input', '', lab);
      box.type = 'checkbox';
      box.checked = on === ls.length;
      box.indeterminate = on > 0 && on < ls.length;
      box.onchange = () => { this.data.hidden = setShown(chart, n, box.checked, this.data.hidden); this.changed(); };
      h('span', 'gantt-filter-name', lab, n.label);
      if (n.kids.length) h('span', 'gantt-filter-count', row, `${n.kids.filter(k => shown(k, hidden, off || hidden.has(n.key))).length} of ${n.kids.length} ${depth ? 'activities' : 'sections'}`);
      if (open) n.kids.forEach(k => line(chart, k, depth + 1, under || has(n), off || hidden.has(n.key)));
    };
    this.trees.forEach(t => line(t, t, 0, !q, false));
  }

  // A bar changed in the tab: draw it now, then write the chart into its note.
  save(e: Entry) {
    const next = serialize(e.chart);
    this.state.focus = true;
    this.draw();
    run(async () => {
      const before = e.source;
      if (next === before) return;
      if (await writeBlock(this.app, e.path, blockAt(e.index), before, next)) {
        e.source = next;
        this.history.push({ path: e.path, index: e.index, before, after: next }) > 100 && this.history.shift();
      } else await this.refresh(); // not written: show the note as it is
    });
  }

  undo() {
    run(async () => {
      const step = this.history.at(-1);
      if (!step) return new Notice('Nothing to undo in the combined chart.');
      await writeBlock(this.app, step.path, blockAt(step.index), step.after, step.before);
      this.history.pop(); // a refused undo is dropped too, so the next Ctrl+Z goes on to the change before it
      this.state.focus = true;
      await this.refresh();
    });
  }
}

// Asks for a filter set's name.
class NameModal extends Modal {
  constructor(app: App, private title: string, private value: string, private done: (name: string) => void) { super(app); }
  onOpen() {
    this.titleEl.textContent = this.title;
    const inp = h('input', 'gantt-set-name', this.contentEl);
    inp.type = 'text';
    inp.value = this.value;
    inp.placeholder = 'Name';
    const ok = () => { const v = inp.value.trim(); if (!v) return; this.close(); this.done(v); };
    inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
    h('button', 'mod-cta', this.contentEl, 'Save').onclick = ok;
    inp.focus();
  }
}
