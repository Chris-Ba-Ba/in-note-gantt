// Draws charts on a timeline and turns mouse actions into edits. Every edit ends in the chart's save();
// the note is then rewritten and the chart drawn again from the new text.
// Layout: the name column on the left and the date area on the right sit side by side; only the date area scrolls.
import { App, Menu, Modal, Setting, setIcon } from 'obsidian';
import { parse, serialize, today, isoOf, dayOf, weekday, formatSpan, dragSpan, drawSpan, fitSpan, nextBarSpan, newRow, moveItem, setWeeks, MIN_LABEL, MAX_LABEL, PAST_DAYS, type Bar, type Row, type Item, type DragMode, type Chart, type Range } from './model.ts';

export interface ViewState { scroll: number; focus: boolean; focusItem: number; busy?: boolean } // busy: a drag or bar name box is open
export interface Host { app: App; state: ViewState; save: (text: string) => void; undo: () => void }
// One chart on the timeline. `hidden` holds item numbers left out; `heading` is drawn above it as a link calling open(),
// with a fold arrow calling fold() when given; a folded group shows its heading only.
export interface Group { chart: Chart; save: () => void; heading?: string; open?: () => void; hidden?: Set<number>; folded?: boolean; fold?: () => void }
export interface Timeline {
  app: App; state: ViewState; undo: () => void;
  range: Range; setRange: () => void; // the days shown; setRange() runs after the date button changed `range`
  labelWidth: number;
  editRows: boolean; // name boxes, color list, row menu, Add row and the column border (in-note chart only)
  groups: Group[];
}

const HALF = 20; // pixels per half day, fixed so long ranges scroll instead of squeezing
const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Same lightness and vividness, different hues: red, orange, amber, green, teal, blue, violet, pink.
export const PALETTE: [string, string][] = [
  ['Lemon', '#eedf4e'], ['Mint', '#82d9b4'], ['Peach', '#f0ad7f'], ['Sand', '#cdbc9a'],
  ['Turquoise', '#16bbbc'], ['Orange', '#e07937'], ['Green', '#54b05a'], ['Blue', '#539af2'],
  ['Violet', '#a083ea'], ['Brown', '#b98e6c'], ['Magenta', '#d858c2'], ['Crimson', '#d64651'],
  ['Indigo', '#676cd6'], ['Slate', '#657383'], ['Plum', '#8f4d89'], ['Navy', '#2e5297'],
]; // brightest to darkest

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, text?: string) {
  const el = document.createElement(tag);
  el.className = cls;
  if (text) el.textContent = text;
  parent?.appendChild(el);
  return el;
}
const hex6 = (c: string) => c.length === 4 ? '#' + [...c.slice(1)].map(x => x + x).join('') : c;
export function ink(color: string) { // black or white text, whichever has the higher contrast on the bar color
  const n = parseInt(hex6(color).slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (y + 0.05) > (y + 0.05) / 0.05 ? '#fff' : '#000';
}
const label = (day: number) => { const [, m, d] = isoOf(day).split('-'); return `${MONTHS[+m - 1]} ${+d}`; };

// The chart in a note: one group, no heading, with its own range and editable rows.
export function renderChart(root: HTMLElement, source: string, host: Host, now = new Date()) {
  const chart = parse(source, today(now));
  const save = () => { host.state.focus = true; host.save(serialize(chart)); };
  drawTimeline(root, { app: host.app, state: host.state, undo: host.undo, range: chart, setRange: save, labelWidth: chart.labelWidth, editRows: true, groups: [{ chart, save }] }, now);
}

export function drawTimeline(root: HTMLElement, tl: Timeline, now = new Date()) {
  const { state: st, range } = tl;
  const x0 = range.from * 2;
  const W = (range.to - range.from + 1) * 2 * HALF;
  const halfAt = (e: MouseEvent, lane: HTMLElement) => x0 + Math.floor((e.clientX - lane.getBoundingClientRect().left) / HALF);
  const place = (el: HTMLElement, s: { start: number; end: number }) => {
    el.style.left = (s.start - x0) * HALF + 'px';
    el.style.width = (s.end - s.start) * HALF + 'px';
  };

  root.replaceChildren();
  root.classList.add('gantt');
  root.style.setProperty('--gantt-label', tl.labelWidth + 'px');
  root.tabIndex = 0;
  root.onkeydown = e => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && (e.target as Element).tagName !== 'INPUT') {
      e.preventDefault();
      e.stopPropagation();
      tl.undo();
    }
  };

  // Top right: date range button
  const tools = h('div', 'gantt-toolbar', root);
  const rangeBtn = h('button', 'gantt-range clickable-icon', tools);
  rangeBtn.setAttribute('aria-label', 'Set chart dates');
  setIcon(h('span', 'gantt-range-icon', rangeBtn), 'calendar');
  h('span', '', rangeBtn, `${label(range.from)} – ${label(range.to)}`);
  rangeBtn.onclick = e => {
    const m = new Menu();
    for (const w of [1, 2, 4])
      m.addItem(i => i.setTitle(w === 1 ? '1 week' : `${w} weeks`).setChecked(range.to - range.from + 1 === w * 7)
        .onClick(() => { setWeeks(range, w, today(now)); tl.setRange(); }));
    m.addItem(i => i.setTitle('Custom dates…').onClick(() => new RangeModal(tl.app, range, today(now) - PAST_DAYS, tl.setRange).open()));
    m.showAtMouseEvent(e);
  };

  const body = h('div', 'gantt-body', root);
  const names = h('div', 'gantt-names', body);
  const scroll = h('div', 'gantt-scroll', body);
  scroll.onscroll = () => { st.scroll = scroll.scrollLeft; };
  const inner = h('div', 'gantt-inner', scroll);
  inner.style.width = W + 'px';

  // Drag the right border of the name column to change its width.
  if (tl.editRows) {
    const grip = h('div', 'gantt-resize', names);
    grip.setAttribute('aria-label', 'Drag to change the name column width');
    grip.onpointerdown = e => {
      e.preventDefault();
      e.stopPropagation();
      const doc = grip.ownerDocument, x = e.clientX, w0 = tl.labelWidth;
      let w = w0;
      const move = (ev: PointerEvent) => {
        w = Math.round(Math.min(MAX_LABEL, Math.max(MIN_LABEL, w0 + ev.clientX - x)));
        root.style.setProperty('--gantt-label', w + 'px');
      };
      const up = () => {
        doc.removeEventListener('pointermove', move);
        doc.removeEventListener('pointerup', up);
        if (w !== w0) { tl.groups[0].chart.labelWidth = w; tl.groups[0].save(); }
      };
      doc.addEventListener('pointermove', move);
      doc.addEventListener('pointerup', up);
    };
  }

  // Background: day lines, shaded weekends, today line
  const grid = h('div', 'gantt-grid', inner);
  for (let d = range.from; d <= range.to; d++)
    if (weekday(d) === 0 || weekday(d) === 6) place(h('div', 'gantt-weekend', grid), { start: d * 2, end: d * 2 + 2 });
  const t = (today(now) - range.from + (now.getHours() + now.getMinutes() / 60) / 24) * 2 * HALF;
  if (t >= 0 && t <= W) h('div', 'gantt-today', grid).style.left = t + 'px';

  // Header: a band per month, as wide as its days on the chart, then one cell per day
  h('div', 'gantt-head-cell', names);
  const head = h('div', 'gantt-head', inner);
  const months = h('div', 'gantt-months', head);
  const days = h('div', 'gantt-days', head);
  let month: HTMLElement | null = null, count = 0;
  for (let d = range.from; d <= range.to; d++) {
    const [y, m, date] = isoOf(d).split('-').map(Number);
    if (!month || date === 1) {
      month = h('div', 'gantt-month', months);
      month.dataset.name = `${MONTHS[m - 1]} ${y}`;
      count = 0;
    }
    month.style.width = ++count * 2 * HALF + 'px';
    month.textContent = count < 3 ? month.dataset.name!.slice(0, 3) : month.dataset.name!; // year only where it fits
    h('div', 'gantt-day', days, `${DAYS[weekday(d)]} ${date}`);
  }

  // Rows of one chart, each edit saved through that chart's own save().
  const drawGroup = ({ chart, save, heading, open, hidden, folded, fold }: Group) => {
    const itemMenu = (e: MouseEvent, i: number, item: Item) => {
      e.preventDefault();
      const m = new Menu();
      m.addItem(x => x.setTitle('Move up').setIcon('arrow-up').setDisabled(i === 0).onClick(() => { moveItem(chart, i, -1); save(); }));
      m.addItem(x => x.setTitle('Move down').setIcon('arrow-down').setDisabled(i === chart.items.length - 1).onClick(() => { moveItem(chart, i, 1); save(); }));
      m.addItem(x => x.setTitle('Add section heading above').setIcon('heading').onClick(() => {
        chart.items.splice(i, 0, { kind: 'section', name: '', extra: [] });
        st.focusItem = i;
        save();
      }));
      m.addSeparator();
      m.addItem(x => x.setTitle(item.kind === 'row' ? 'Delete row' : 'Delete heading').setIcon('trash').onClick(() => { chart.items.splice(i, 1); save(); }));
      m.showAtMouseEvent(e);
    };

    const nameInput = (parent: HTMLElement, item: Item, i: number, placeholder: string) => {
      const inp = h('input', 'gantt-name', parent);
      inp.type = 'text';
      inp.value = item.name;
      inp.placeholder = placeholder;
      inp.onkeydown = e => { if (e.key === 'Enter') inp.blur(); };
      inp.onchange = () => { item.name = inp.value.trim(); save(); };
      if (st.focusItem === i) { st.focusItem = -1; queueMicrotask(() => inp.focus()); }
    };

    // Small list of colors under the row's color square. Closes on a pick, a click elsewhere, or Escape.
    const openPalette = (sw: HTMLElement, row: Row) => {
      const pop = h('div', 'gantt-palette', root), doc = root.ownerDocument; // the window the chart is in, popouts included
      const r = sw.getBoundingClientRect(), base = root.getBoundingClientRect();
      pop.style.left = r.left - base.left + 'px';
      pop.style.top = r.bottom - base.top + 4 + 'px';
      const close = () => { pop.remove(); doc.removeEventListener('pointerdown', outside, true); };
      const outside = (e: Event) => { if (!pop.contains(e.target as Node)) close(); };
      doc.addEventListener('pointerdown', outside, true);
      pop.onkeydown = e => { if (e.key === 'Escape') close(); };
      for (const [name, c] of [...PALETTE, ['Theme color', '']]) {
        const b = h('button', 'gantt-swatch' + (c === row.color ? ' is-active' : ''), pop);
        b.style.background = c || 'var(--interactive-accent)';
        b.setAttribute('aria-label', name);
        b.onclick = () => { close(); if (c !== row.color) { row.color = c; save(); } };
      }
      (pop.querySelector('.is-active') as HTMLElement ?? pop.firstElementChild as HTMLElement).focus();
    };

    const renameBar = (be: HTMLElement, b: Bar) => {
      const inp = h('input', 'gantt-bar-input', be);
      st.busy = true;
      inp.value = b.name;
      inp.placeholder = 'Bar name';
      inp.focus();
      inp.select();
      inp.onkeydown = e => {
        if (e.key === 'Enter') inp.blur();
        if (e.key === 'Escape') { inp.value = b.name; inp.blur(); }
      };
      inp.onblur = () => {
        st.busy = false;
        if (inp.value.trim() === b.name) return inp.remove();
        b.name = inp.value.trim();
        save();
      };
    };

    // Press on a bar: move it, or resize from an edge. Press on an empty part of a row: draw a new bar.
    const startDrag = (e: PointerEvent, row: Row, lane: HTMLElement) => {
      if (e.button !== 0 || (e.target as Element).tagName === 'INPUT') return;
      e.preventDefault();
      root.focus({ preventScroll: true });
      st.busy = true;
      const be =(e.target as HTMLElement).closest<HTMLElement>('.gantt-bar');
      const bar = be ? row.bars[+be.dataset.i!] : undefined;
      const x = e.clientX;
      let mode: DragMode | 'draw' = 'draw', el: HTMLElement, h0 = 0;
      if (be && bar) {
        el = be;
        const r = be.getBoundingClientRect(), edge = Math.min(6, r.width / 3);
        mode = x - r.left < edge ? 'left' : r.right - x < edge ? 'right' : 'move';
      } else {
        h0 = halfAt(e, lane);
        el = h('div', 'gantt-bar gantt-ghost gantt-waiting', lane); // shown once the mouse moves
      }
      let span: { start: number; end: number } | null = null;
      // Follow the mouse on the whole page, so a drag keeps going when the pointer leaves the row.
      const doc = lane.ownerDocument;
      const move = (ev: PointerEvent) => {
        if (!span && Math.abs(ev.clientX - x) < 4) return; // a click, not a drag
        span = fitSpan(mode === 'draw' ? drawSpan(h0, halfAt(ev, lane)) : dragSpan(bar!, mode, Math.round((ev.clientX - x) / HALF)), range);
        el.classList.remove('gantt-waiting');
        place(el, span);
      };
      const up = (ev: PointerEvent) => {
        st.busy = false;
        doc.removeEventListener('pointermove', move);
        doc.removeEventListener('pointerup', up);
        doc.removeEventListener('pointercancel', up);
        const changed = span && ev.type === 'pointerup' && (!bar || span.start !== bar.start || span.end !== bar.end);
        if (!changed) return bar ? place(el, bar) : el.remove();
        if (bar) Object.assign(bar, span);
        else row.bars.push({ name: '', ...span! });
        save();
      };
      doc.addEventListener('pointermove', move);
      doc.addEventListener('pointerup', up);
      doc.addEventListener('pointercancel', up);
    };

    const barRow = (row: Row, i: number) => {
      const lab = h('div', 'gantt-label', names);
      const fill = row.color || 'var(--interactive-accent)';
      if (tl.editRows) {
        lab.oncontextmenu = e => itemMenu(e, i, row);
        const sw = h('button', 'gantt-color', lab);
        sw.style.background = fill;
        sw.setAttribute('aria-label', 'Row color');
        sw.onclick = () => openPalette(sw, row);
        nameInput(lab, row, i, 'Row name');
      } else {
        h('span', 'gantt-color', lab).style.background = fill;
        h('span', 'gantt-text', lab, row.name);
      }
      const plus = h('button', 'gantt-icon clickable-icon', lab);
      plus.setAttribute('aria-label', 'Add bar');
      setIcon(plus, 'plus');
      plus.onclick = () => { row.bars.push({ name: '', ...nextBarSpan(range, row, today(now)) }); save(); };

      const lane = h('div', 'gantt-lane', inner);
      row.bars.forEach((b, bi) => {
        const be = h('div', 'gantt-bar', lane);
        be.dataset.i = String(bi);
        place(be, b);
        be.style.setProperty('--bar', fill);
        be.style.color = row.color ? ink(row.color) : 'var(--text-on-accent)';
        be.title = (b.name ? b.name + '\n' : '') + formatSpan(b.start, b.end);
        h('span', 'gantt-bar-name', be, b.name);
        be.ondblclick = e => { e.stopPropagation(); renameBar(be, b); };
        be.oncontextmenu = e => {
          e.preventDefault();
          e.stopPropagation();
          new Menu()
            .addItem(x => x.setTitle('Rename').setIcon('pencil').onClick(() => renameBar(be, b)))
            .addItem(x => x.setTitle('Delete bar').setIcon('trash').onClick(() => { row.bars.splice(bi, 1); save(); }))
            .showAtMouseEvent(e);
        };
      });
      lane.onpointerdown = e => startDrag(e, row, lane);
      lane.ondblclick = e => {
        if (e.target !== lane) return;
        const d = Math.floor(halfAt(e, lane) / 2);
        row.bars.push({ name: '', start: d * 2, end: d * 2 + 2 });
        save();
      };
    };

    if (heading !== undefined) {
      const lab = h('div', 'gantt-label gantt-heading', names);
      if (fold) {
        const arrow = h('button', 'gantt-icon gantt-fold clickable-icon', lab);
        arrow.setAttribute('aria-label', folded ? 'Show rows' : 'Fold rows away');
        setIcon(arrow, folded ? 'chevron-right' : 'chevron-down');
        arrow.onclick = fold;
      }
      const link = h('a', 'gantt-note', lab, heading);
      link.onclick = e => { e.preventDefault(); open?.(); };
      h('div', 'gantt-lane gantt-heading', inner);
      if (folded) return;
    }
    chart.items.forEach((item, i) => {
      if (hidden?.has(i)) return;
      if (item.kind === 'row') return barRow(item, i);
      const lab = h('div', 'gantt-label gantt-section', names);
      if (tl.editRows) {
        lab.oncontextmenu = e => itemMenu(e, i, item);
        nameInput(lab, item, i, 'Section name');
      } else h('span', 'gantt-text', lab, item.name);
      h('div', 'gantt-lane gantt-section', inner);
    });
    if (!tl.editRows) return;
    const add = h('button', 'gantt-add clickable-icon', h('div', 'gantt-label gantt-foot', names));
    setIcon(h('span', '', add), 'plus');
    h('span', '', add, 'Add row');
    add.onclick = () => { chart.items.push(newRow()); st.focusItem = chart.items.length - 1; save(); };
    h('div', 'gantt-lane gantt-foot', inner);
  };
  tl.groups.forEach(drawGroup);

  scroll.scrollLeft = st.scroll;
  if (st.focus && st.focusItem < 0) root.focus({ preventScroll: true });
  st.focus = false;
}

class RangeModal extends Modal {
  constructor(app: App, private chart: Range, private first: number, private done: () => void) { super(app); }
  onOpen() {
    this.titleEl.textContent = 'Chart dates';
    let from = isoOf(Math.max(this.chart.from, this.first)), to = isoOf(this.chart.to);
    new Setting(this.contentEl).setName('First day').setDesc('No earlier than two days before today.')
      .addText(t => { t.inputEl.type = 'date'; t.inputEl.min = isoOf(this.first); t.setValue(from).onChange(v => { from = v; }); });
    new Setting(this.contentEl).setName('Last day').addText(t => { t.inputEl.type = 'date'; t.setValue(to).onChange(v => { to = v; }); });
    new Setting(this.contentEl).addButton(b => b.setButtonText('Apply').setCta().onClick(() => {
      const a = dayOf(from), z = dayOf(to);
      if (isNaN(a) || isNaN(z) || z < a || a < this.first) return;
      this.chart.from = a;
      this.chart.to = z;
      this.close();
      this.done();
    }));
  }
}
