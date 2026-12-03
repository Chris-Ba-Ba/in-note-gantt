// Writes a chart's new text back into its note. Used by the in-note chart and the combined tab.
import { type App, MarkdownView, Notice, TFile } from 'obsidian';
import { FENCE, blockStarts } from './model.ts';

// The editor of the note at `path`, if it is open for editing.
export const openEditor = (app: App, path: string) => app.workspace.getLeavesOfType('markdown').map(l => l.view)
  .find((v): v is MarkdownView => v instanceof MarkdownView && v.file?.path === path && v.getMode() === 'source')?.editor;

// Finds the first line of gantt block number `index` in a note's lines (-1 if there is none).
export const blockAt = (index: number) => (lines: string[]) => blockStarts(lines)[index] ?? -1;

let queue: Promise<unknown> = Promise.resolve(); // saves run one after another, each against the text the last one left
export const run = (job: () => Promise<unknown>) => { queue = queue.then(job, job); };

// Replace the block that `locate` finds in note `path`, holding `source`, with `next`. False if nothing was written.
export async function writeBlock(app: App, path: string, locate: (lines: string[]) => number, source: string, next: string) {
  // Where the block's text lines are in `text`: [first line, count]. Null if the block no longer holds `source`.
  const find = (text: string): [number, number] | null => {
    const lines = text.split(/\r?\n/), start = locate(lines);
    if (start >= 0 && !FENCE.test(lines[start])) {
      new Notice('Gantt chart: charts inside callouts, quotes or lists cannot be edited yet. Move the chart to its own lines.');
      return null;
    }
    let end = start + 1;
    while (end < lines.length && !FENCE.test(lines[end])) end++;
    if (start < 0 || lines.slice(start + 1, end).join('\n').replace(/\n+$/, '') !== source) {
      new Notice('Gantt chart: the note changed while you were editing. Nothing was saved; please try again.');
      return null;
    }
    return [start + 1, end - start - 1];
  };

  // Write through the open editor when there is one (keeps unsaved typing safe), else straight to the file.
  const editor = openEditor(app, path);
  if (editor) {
    const at = find(editor.getValue());
    if (!at) return false;
    editor.replaceRange(next ? next + '\n' : '', { line: at[0], ch: 0 }, { line: at[0] + at[1], ch: 0 });
    return true;
  }
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) return false;
  let ok = false;
  await app.vault.process(file, text => {
    const at = find(text);
    if (!at) return text;
    // Same split as find(); each line keeps its own ending, new lines take the note's main one.
    const lines = text.split(/\r?\n/), ends = text.match(/\r?\n/g) ?? [];
    const eol = ends.filter(e => e === '\r\n').length * 2 > ends.length ? '\r\n' : '\n';
    const added = next ? next.split('\n') : [];
    lines.splice(at[0], at[1], ...added);
    ends.splice(at[0], at[1], ...added.map(() => eol));
    ok = true;
    return lines.map((l, i) => l + (ends[i] ?? '')).join('');
  });
  return ok;
}
