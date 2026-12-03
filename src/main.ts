import { Notice, Plugin } from 'obsidian';
import { renderChart, type ViewState } from './view.ts';
import { run, writeBlock } from './write.ts';
import { CombinedView, VIEW_TYPE, loadFilters, renameFilters, type Data } from './combined.ts';

type Step = { before: string; after: string };

export default class GanttPlugin extends Plugin {
  // Kept per chart (note path + line), because Obsidian draws a fresh chart after every save.
  history = new Map<string, Step[]>();
  states = new Map<string, ViewState>();
  data!: Data; // the combined tab's filters and date range

  async onload() {
    this.data = await loadFilters(this);
    // Saved filters follow a renamed note, whether or not the combined tab is open.
    this.registerEvent(this.app.vault.on('rename', (f, old) => { if (renameFilters(this.data, old, f.path)) void this.saveData(this.data); }));
    this.registerMarkdownCodeBlockProcessor('gantt', (src, el, ctx) => {
      let source = src.replace(/\n+$/, ''); // the block text as it is now; updated after each save
      const key = `${ctx.sourcePath}:${ctx.getSectionInfo(el)?.lineStart ?? ''}`;
      if (!this.states.has(key)) this.states.set(key, { scroll: 0, focus: false, focusItem: -1 });
      if (!this.history.has(key)) this.history.set(key, []);
      const history = this.history.get(key)!;
      const write = async (next: string) => {
        if (!await writeBlock(this.app, ctx.sourcePath, () => ctx.getSectionInfo(el)?.lineStart ?? -1, source, next)) return false;
        source = next;
        return true;
      };

      renderChart(el, source, {
        app: this.app,
        state: this.states.get(key)!,
        save: next => run(async () => {
          const before = source;
          if (next !== before && await write(next)) history.push({ before, after: next }) > 100 && history.shift();
        }),
        undo: () => run(async () => {
          const step = history.at(-1);
          // Only undo a change this chart made and that is still in the note, never another chart's text.
          if (!step || step.after !== source) return new Notice('Nothing to undo in this chart.');
          if (await write(step.before)) history.pop();
        }),
      });
    });

    this.addCommand({
      id: 'insert-chart',
      name: 'Insert Gantt chart',
      editorCallback: editor => editor.replaceSelection('```gantt\n```\n'),
    });

    this.registerView(VIEW_TYPE, leaf => new CombinedView(leaf, this));
    this.addRibbonIcon('calendar-range', 'Open combined Gantt chart', () => this.openCombined());
    this.addCommand({ id: 'open-combined', name: 'Open combined Gantt chart', callback: () => this.openCombined() });
    this.app.workspace.onLayoutReady(() => this.closeSidePanelTabs());
  }

  // Earlier versions opened the combined chart in a side panel; close any left there so its icon leaves the panel header.
  closeSidePanelTabs() {
    const ws = this.app.workspace;
    const sides: unknown[] = [ws.leftSplit, ws.rightSplit];
    for (const l of ws.getLeavesOfType(VIEW_TYPE)) if (sides.includes(l.getRoot())) l.detach();
  }

  // Opens like graph view: a tab in the main area, reused if one is already open.
  async openCombined() {
    const ws = this.app.workspace;
    this.closeSidePanelTabs();
    let leaf = ws.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = ws.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    void ws.revealLeaf(leaf);
  }
}
