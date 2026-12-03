// Chart data and the text format stored inside a ```gantt block. No Obsidian imports, so tests run in plain Node.
//
// Format (one line each, blank lines ignored):
//   range: 2026-12-01 to 2026-12-14          visible days, both inclusive
//   label-width: 260                         optional width of the name column, in pixels
//   view: calendar                           optional: opens as the two-month calendar (no line = Gantt)
//   section: Phase 1                         heading that groups the rows below it
//   row: Design | #4a9eff                    row name, optional color
//   - Sketch | 2026-12-03 to 2026-12-05 am   bar on the row above: name | dates
// A date may end in "am" or "pm". On a start, "pm" means the bar starts at noon.
// On an end, "am" means the bar ends at noon. A single date means that whole day.
// Lines the parser does not understand are kept as written and saved back unchanged.

export interface Bar { name: string; start: number; end: number } // half-day numbers, end not included
export interface Row { kind: 'row'; name: string; color: string; bars: Bar[]; extra: string[] }
export interface Section { kind: 'section'; name: string; extra: string[] }
export type Item = Row | Section;
export interface Range { from: number; to: number } // days, both included
export type ViewKind = 'gantt' | 'calendar'; // calendar = two months side by side (D50)
export interface Chart { from: number; to: number; labelWidth: number; view: ViewKind; items: Item[]; extra: string[] } // days both included

export const LABEL_WIDTH = 220, MIN_LABEL = 120, MAX_LABEL = 600;
export const PAST_DAYS = 2; // a chart never starts more than this many days before today

const DAY = 86400000;
export const dayOf = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY;
export const isoOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
export const weekday = (day: number) => (day + 4) % 7; // 0 = Sunday (day 0 was a Thursday)
export function today(now = new Date()) {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY;
}

const DATE = /^(\d{4}-\d{2}-\d{2})(?:\s+(am|pm))?$/i;
function point(s: string, isEnd: boolean): number | null {
  const m = DATE.exec(s.trim());
  if (!m) return null;
  const d = dayOf(m[1]);
  if (isNaN(d) || isoOf(d) !== m[1]) return null; // rejects 2026-13-45 instead of rolling it over
  const half = m[2]?.toLowerCase();
  return isEnd ? 2 * d + (half === 'am' ? 1 : 2) : 2 * d + (half === 'pm' ? 1 : 0);
}

// Dates typed as MM/DD/YYYY (D41). NaN when the text is not a real date.
export function dayOfUS(s: string) {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(s);
  if (!m) return NaN;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`, d = dayOf(iso);
  return isoOf(d) === iso ? d : NaN;
}
export const usOf = (day: number) => { const [y, m, d] = isoOf(day).split('-'); return `${m}/${d}/${y}`; };

export function parseSpan(s: string): { start: number; end: number } | null {
  const [a, b = a] = s.split(/\s+to\s+/i);
  const start = point(a, false), end = point(b, true);
  return start !== null && end !== null && end > start ? { start, end } : null;
}

export function formatSpan(start: number, end: number) {
  const a = isoOf(Math.floor(start / 2)) + (start % 2 ? ' pm' : '');
  if (end - start === 2 && start % 2 === 0) return a.slice(0, 10); // one whole day
  if (end - start === 1) return a.slice(0, 10) + (start % 2 ? ' pm' : ' am'); // one half day
  const last = end - 1;
  return `${a} to ${isoOf(Math.floor(last / 2))}${last % 2 ? '' : ' am'}`;
}

const COLOR = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
// Split "name | rest" on the last bar character; a line with none is all name.
function split(s: string): [string, string] {
  const i = s.lastIndexOf('|');
  return i < 0 ? [s.trim(), ''] : [s.slice(0, i).trim(), s.slice(i + 1).trim()];
}

export function parse(source: string, now = today()): Chart {
  const chart: Chart = { from: NaN, to: NaN, labelWidth: LABEL_WIDTH, view: 'gantt', items: [], extra: [] };
  let last: Item | null = null;
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const kv = /^(range|label-width|view|section|row):\s*(.*)$/i.exec(line);
    const key = kv?.[1].toLowerCase(), val = kv?.[2] ?? '';
    if (key === 'range') {
      const span = parseSpan(val);
      if (span) { chart.from = Math.floor(span.start / 2); chart.to = Math.ceil(span.end / 2) - 1; continue; }
    } else if (key === 'label-width' && /^\d+$/.test(val)) {
      chart.labelWidth = Math.min(MAX_LABEL, Math.max(MIN_LABEL, +val));
      continue;
    } else if (key === 'view' && /^(gantt|calendar|months)$/i.test(val)) {
      chart.view = /^gantt$/i.test(val) ? 'gantt' : 'calendar'; // "months" was written by a short-lived version (D49)
      continue;
    } else if (key === 'section') {
      chart.items.push(last = { kind: 'section', name: val, extra: [] });
      continue;
    } else if (key === 'row') {
      const [name, color] = split(val);
      const isColor = COLOR.test(color);
      last = { kind: 'row', name: isColor ? name : val, color: isColor ? color : '', bars: [], extra: [] };
      chart.items.push(last);
      continue;
    } else if (line.startsWith('-') && last?.kind === 'row') {
      const [name, dates] = split(line.slice(1));
      const span = parseSpan(dates);
      if (span) { last.bars.push({ name, ...span }); continue; }
    }
    (last ?? chart).extra.push(raw); // not understood: keep it as written
  }
  if (isNaN(chart.from)) {
    const starts = chart.items.flatMap(i => i.kind === 'row' ? i.bars.map(b => Math.floor(b.start / 2)) : []);
    chart.from = starts.length ? Math.min(...starts) : now - PAST_DAYS;
    chart.to = chart.from + 13;
  }
  const first = now - PAST_DAYS; // move the window forward, keeping its length
  if (chart.from < first) { chart.to += first - chart.from; chart.from = first; }
  return chart;
}

export function serialize(c: Chart): string {
  const out = [`range: ${isoOf(c.from)} to ${isoOf(c.to)}`];
  if (c.labelWidth !== LABEL_WIDTH) out.push(`label-width: ${c.labelWidth}`);
  if (c.view !== 'gantt') out.push('view: ' + c.view);
  out.push(...c.extra);
  for (const i of c.items) {
    if (i.kind === 'section') out.push(`section: ${i.name}`);
    else {
      out.push(`row: ${i.name}${i.color ? ` | ${i.color}` : ''}`);
      for (const b of i.bars) out.push(`- ${b.name ? b.name + ' ' : ''}| ${formatSpan(b.start, b.end)}`);
    }
    out.push(...i.extra);
  }
  return out.join('\n');
}

// ---- edits used by the chart view ----

export type DragMode = 'move' | 'left' | 'right';
// New span for a bar dragged by `d` half days. A bar never gets shorter than half a day.
export function dragSpan(b: Bar, mode: DragMode, d: number) {
  if (mode === 'move') return { start: b.start + d, end: b.end + d };
  if (mode === 'left') return { start: Math.min(b.start + d, b.end - 1), end: b.end };
  return { start: b.start, end: Math.max(b.end + d, b.start + 1) };
}

// Shift a span so at least half a day of it stays inside the visible days, where it can still be grabbed.
export function fitSpan(s: { start: number; end: number }, c: Range) {
  const d = Math.max(0, 2 * c.from + 1 - s.end) - Math.max(0, s.start - (2 * c.to + 1));
  return { start: s.start + d, end: s.end + d };
}

// Span for click-and-drag on an empty part of a row, from the half day pressed to the half day released.
export const drawSpan = (h0: number, h1: number) => ({ start: Math.min(h0, h1), end: Math.max(h0, h1) + 1 });

// One-day bar for the row's "+" button: the day after the row's last bar, else today if visible, else the first day.
export function nextBarSpan(c: Range, row: Row, now = today()) {
  const lastEnd = Math.max(...row.bars.map(b => b.end));
  const day = row.bars.length ? Math.ceil(lastEnd / 2) : now >= c.from && now <= c.to ? now : c.from;
  return fitSpan({ start: day * 2, end: day * 2 + 2 }, c);
}

export const newRow = (): Row => ({ kind: 'row', name: '', color: '', bars: [], extra: [] });

export function moveItem(c: Chart, i: number, by: number) {
  const j = i + by;
  if (j < 0 || j >= c.items.length) return;
  [c.items[i], c.items[j]] = [c.items[j], c.items[i]];
}

// First and last item numbers of the rows around row i, between the section headings (or the chart's ends).
export function sectionSpan(c: Chart, i: number): [number, number] {
  let a = i, b = i;
  while (a > 0 && c.items[a - 1].kind === 'row') a--;
  while (b < c.items.length - 1 && c.items[b + 1].kind === 'row') b++;
  return [a, b];
}

// Move row i to place j, held inside its own section. Returns the place it ended up in.
export function moveRow(c: Chart, i: number, j: number) {
  const [a, b] = sectionSpan(c, i);
  j = Math.min(b, Math.max(a, j));
  c.items.splice(j, 0, ...c.items.splice(i, 1));
  return j;
}

export function setWeeks(c: Range, weeks: number, now = today()) {
  c.from = now - PAST_DAYS;
  c.to = c.from + weeks * 7 - 1;
}

// ---- finding gantt blocks in a note ----

export const FENCE = /^ {0,3}(```|~~~)/; // a fence on its own lines, not inside a callout, quote or list
const START = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(```|~~~)\s*gantt(\s.*)?$/i;

// Line numbers where gantt blocks open, in note order. Blocks inside callouts, quotes and lists count too.
// ponytail: does not skip "```gantt" lines inside longer fences (````); fine for real notes.
export const blockStarts = (lines: string[]) => lines.flatMap((l, i) => START.test(l) ? [i] : []);

// The text of every gantt block in a note, in order, as Obsidian hands it to the chart (callout markers taken off).
export function blocks(text: string): string[] {
  const lines = text.split(/\r?\n/);
  return blockStarts(lines).map(s => {
    const strip = (l: string) => FENCE.test(lines[s]) ? l : l.replace(/^[\s>]*/, '');
    let e = s + 1;
    while (e < lines.length && !FENCE.test(strip(lines[e]))) e++;
    return lines.slice(s + 1, e).map(strip).join('\n').replace(/\n+$/, '');
  });
}
