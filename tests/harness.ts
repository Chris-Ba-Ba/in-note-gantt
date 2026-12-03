import { renderChart } from '../src/view.ts';
const w = window as any;
w.start = (source: string) => {
  const root = document.getElementById('root')!;
  w.saved = [];
  w.undos = 0;
  const state = { scroll: 0, focus: false, focusItem: -1 };
  // Like Obsidian: each redraw goes into a new element that is off screen while it is drawn.
  const draw = (src: string) => {
    const el = document.createElement('div');
    renderChart(el, src, {
      app: {} as any, state,
      save: (t: string) => { w.saved.push(t); draw(t); }, // Obsidian redraws the chart from the new text
      undo: () => { w.undos++; },
    }, new Date(2026, 11, 2, 10, 0));
    root.replaceChildren(el); // put on screen only after drawing, as Obsidian does
  };
  draw(source);
};

// The combined tab over a fake vault held in window.notes; plugin data kept as a JSON string in window.store.
import { CombinedView, loadFilters } from '../src/combined.ts';
import { TFile } from './obsidian-stub.ts';
w.openTab = async (notes: Record<string, string>, store: string | null = null) => {
  Object.assign(w, { notes, store, notices: [], opened: [] });
  const handlers: Record<string, ((...a: any[]) => void)[]> = {};
  const fire = (name: string, ...a: any[]) => handlers[name]?.forEach(fn => fn(...a));
  const file = (path: string) => Object.assign(new TFile(), { path, basename: path.split('/').pop()!.replace(/\.md$/, '') });
  const vault = {
    getMarkdownFiles: () => Object.keys(w.notes).map(file),
    cachedRead: async (f: TFile) => w.notes[f.path],
    getAbstractFileByPath: (p: string) => p in w.notes ? file(p) : null,
    process: async (f: TFile, fn: (t: string) => string) => { await null; w.notes[f.path] = fn(w.notes[f.path]); fire('modify', file(f.path)); },
    on: (name: string, fn: (...a: any[]) => void) => (handlers[name] ??= []).push(fn),
  };
  w.renameNote = (a: string, b: string) => { w.notes[b] = w.notes[a]; delete w.notes[a]; fire('rename', file(b), a); };
  w.editNote = (a: string, text: string) => { w.notes[a] = text; fire('modify', file(a)); };
  w.deleteNote = (a: string) => { delete w.notes[a]; fire('delete', file(a)); };
  const app = { vault, workspace: { getLeavesOfType: () => [], openLinkText: (p: string) => w.opened.push(p) } };
  const plugin = { data: await loadFilters({ loadData: async () => w.store && JSON.parse(w.store) } as any), saveData: async (d: unknown) => { w.store = JSON.stringify(d); } };
  const view = w.view = new CombinedView({ app } as any, plugin as any, () => new Date(2026, 11, 2, 10, 0));
  document.getElementById('root')!.replaceChildren(view.contentEl);
  await view.onOpen();
};
