// Draws charts on a timeline and turns mouse actions into edits. Every edit ends in the chart's save();
// the note is then rewritten and the chart drawn again from the new text.
// Layout: the name column on the left and the date area on the right sit side by side; only the date area scrolls.
import { App, Menu, Modal, Setting, setIcon } from 'obsidian';
import { drawCalendar } from './calendar.ts';
import { dayOfUS, usOf, parse, serialize, today, isoOf, dayOf, weekday, formatSpan, dragSpan, drawSpan, fitSpan, nextBarSpan, newRow, moveItem, moveRow, sectionSpan, setWeeks, MIN_LABEL, MAX_LABEL, PAST_DAYS, type Bar, type Row, type Item, type DragMode, type Chart, type Range, type ViewKind } from './model.ts';

// busy: a drag or bar name box is open; month: the calendar's month as year * 12 + month (0 = January), unset = today's
export interface ViewState { scroll: number; focus: boolean; focusItem: number; busy?: boolean; month?: number; more?: number } // more: combined tab, days drawn past what fills it (D53)
export interface Host { app: App; state: ViewState; save: (text: string) => void; undo: () => void }
// One chart on the timeline. `hidden` holds item numbers left out; `heading` is drawn above it as a link calling open(),
// with a fold arrow calling fold() when given; a folded group shows its heading only.
export interface Group { chart: Chart; save: () => void; heading?: string; open?: () => void; hidden?: Set<number>; folded?: boolean; fold?: () => void }
export interface Timeline {
  app: App; state: ViewState; undo: () => void;
  range: Range; setRange: () => void; // the days shown; setRange() runs after the date button changed `range`
  labelWidth: number;
  editRows: boolean; // name boxes, color list, row menu, Add row and the column border (in-note chart only)
  view: ViewKind; setView: (view: ViewKind) => void; // Gantt timeline or the two-month calendar
  groups: Group[];
  fill?: boolean; // combined tab: show as many days, or months, as fit its width, past the chosen dates (D52)
}

export const HALF = 20; // pixels per half day, fixed so long ranges scroll instead of squeezing
const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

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
  drawTimeline(root, {
    app: host.app, state: host.state, undo: host.undo, range: chart, setRange: save, labelWidth: chart.labelWidth, editRows: true, groups: [{ chart, save }],
    view: chart.view, setView: v => { chart.view = v; save(); },
  }, now);
}

export function drawTimeline(root: HTMLElement, tl: Timeline, now = new Date()) {
  const { state: st } = tl;
  // The days drawn: the chosen dates, and in the combined tab more days after them until the width is filled (D52).
  const fits = Math.floor((root.clientWidth - tl.labelWidth - 3) / (2 * HALF)); // 0 while off screen
  // So the combined tab can always be moved sideways, it also draws past its last bar and then st.more days more,
  // and draws more again whenever the view reaches the right end (D53).
  const lastBar = Math.max(-Infinity, ...tl.groups.flatMap(g => g.chart.items.flatMap(it => it.kind === 'row' ? it.bars.map(b => Math.ceil(b.end / 2) - 1) : [])));
  const range = tl.fill ? { from: tl.range.from, to: Math.max(tl.range.to, tl.range.from + fits - 1, lastBar) + (st.more ??= 28) } : tl.range;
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

  // Top right: date range button (Gantt only), then the Gantt | Calendar switch
  const tools = h('div', 'gantt-toolbar', root);
  const rangeBtn = h('button', 'gantt-range clickable-icon', tools);
  if (tl.view !== 'gantt') rangeBtn.remove();
  rangeBtn.setAttribute('aria-label', 'Set chart dates');
  setIcon(h('span', 'gantt-range-icon', rangeBtn), 'calendar');
  h('span', '', rangeBtn, `${label(tl.range.from)} – ${label(tl.range.to)}`);
  rangeBtn.onclick = e => {
    const m = new Menu();
    for (const w of [1, 2, 4])
      m.addItem(i => i.setTitle(w === 1 ? '1 week' : `${w} weeks`).setChecked(tl.range.to - tl.range.from + 1 === w * 7)
        .onClick(() => { setWeeks(tl.range, w, today(now)); tl.setRange(); }));
    m.addItem(i => i.setTitle('Custom dates…').onClick(() => new RangeModal(tl.app, tl.range, today(now) - PAST_DAYS, tl.setRange).open()));
    m.showAtMouseEvent(e);
  };
  const views = h('div', 'gantt-switch', tools);
  for (const [text, v] of [['Gantt', 'gantt'], ['Calendar', 'calendar']] as const) {
    const b = h('button', v === tl.view ? 'is-active' : '', views, text);
    b.setAttribute('aria-pressed', String(v === tl.view));
    b.onclick = () => { if (v !== tl.view) tl.setView(v); };
  }
  if (tl.view !== 'gantt') return drawCalendar(root, tl, now);

  const body = h('div', 'gantt-body', root);
  const names = h('div', 'gantt-names', body);
  const scroll = h('div', 'gantt-scroll', body);
  const onShow: (() => void)[] = []; // run once the chart is on screen
  const inner = h('div', 'gantt-inner', scroll);
  inner.style.width = W + 'px';

  // Drag the right border of the name column to change its width, never narrower than "+ Row" and "+ Section" in full.
  let minW = MIN_LABEL; // measured from the footer buttons once the chart is on screen (below)
  if (tl.editRows) {
    const grip = h('div', 'gantt-resize', names);
    grip.setAttribute('aria-label', 'Drag to change the name column width');
    grip.onpointerdown = e => {
      e.preventDefault();
      e.stopPropagation();
      const doc = grip.ownerDocument, x = e.clientX, w0 = Math.max(tl.labelWidth, minW);
      let w = w0;
      const move = (ev: PointerEvent) => {
        w = Math.round(Math.min(MAX_LABEL, Math.max(minW, w0 + ev.clientX - x)));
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
  // Each name is centered over the visible part of its band by sync() below (D32, D38).
  let month: HTMLElement | null = null, name = '', count = 0;
  for (let d = range.from; d <= range.to; d++) {
    const [y, m, date] = isoOf(d).split('-').map(Number);
    if (!month || date === 1) {
      month = h('span', '', h('div', 'gantt-month', months));
      name = `${MONTHS[m - 1]} ${y}`;
      count = 0;
    }
    month.parentElement!.style.width = ++count * 2 * HALF + 'px';
    month.textContent = count < 3 ? name.slice(0, 3) : name; // year only where it fits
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
      if (item.kind === 'row' && item.color)
        m.addItem(x => x.setTitle('Use default color').setIcon('palette').onClick(() => { item.color = ''; save(); }));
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
      if (st.focusItem === i) { st.focusItem = -1; onShow.push(() => inp.focus()); }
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

    // Drag a row's handle up or down to move it within its section. A line shows where it will land; saved on release.
    const dragRow = (e: PointerEvent, i: number, lab: HTMLElement) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      root.focus({ preventScroll: true });
      const [a, b] = sectionSpan(chart, i), doc = lab.ownerDocument, y = e.clientY, H = lab.offsetHeight;
      const line = h('div', 'gantt-drop gantt-waiting', names);
      lab.classList.add('is-moving');
      let j = i;
      const move = (ev: PointerEvent) => {
        j = Math.min(b, Math.max(a, i + Math.round((ev.clientY - y) / H)));
        line.classList.toggle('gantt-waiting', j === i);
        line.style.top = lab.offsetTop + (j - i + (j > i ? 1 : 0)) * H + 'px';
      };
      const up = (ev: PointerEvent) => {
        doc.removeEventListener('pointermove', move);
        doc.removeEventListener('pointerup', up);
        doc.removeEventListener('pointercancel', up);
        line.remove();
        lab.classList.remove('is-moving');
        if (j !== i && ev.type === 'pointerup') { moveRow(chart, i, j); save(); }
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
        const grip = h('span', 'gantt-grip', lab);
        grip.setAttribute('aria-label', 'Drag to move the row');
        setIcon(grip, 'grip-vertical');
        grip.onpointerdown = e => dragRow(e, i, lab);
        // The system color picker (gradient, any color), opened from the row's color square (D39).
        const sw = h('label', 'gantt-color', lab);
        sw.style.background = fill;
        sw.setAttribute('aria-label', 'Row color');
        const pick = h('input', '', sw);
        pick.type = 'color';
        pick.value = row.color ? hex6(row.color) : '#7f6df2';
        pick.onchange = () => { row.color = pick.value; save(); };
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
            .addItem(x => x.setTitle('Set dates…').setIcon('calendar').onClick(() => setDates(tl, chart, save, b, now)))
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
    const foot = h('div', 'gantt-label gantt-foot', names);
    const addButton = (text: string, item: () => Item) => {
      const add = h('button', 'gantt-add clickable-icon', foot);
      add.setAttribute('aria-label', 'Add ' + text.toLowerCase()); // the words are shortened when the name column is narrow
      setIcon(h('span', '', add), 'plus');
      h('span', '', add, text);
      add.onclick = () => { chart.items.push(item()); st.focusItem = chart.items.length - 1; save(); };
    };
    addButton('Row', newRow); // the plus icon already says "add" (D38)
    addButton('Section', () => ({ kind: 'section', name: '', extra: [] }));
    h('div', 'gantt-lane gantt-foot', inner);
  };
  tl.groups.forEach(drawGroup);

  // Under the date area, one line: arrow, scroll bar, arrow (D38). The browser's own bar is hidden because
  // buttons cannot sit inside it. Each arrow moves the view one day; the slider can be dragged; a click on
  // the track moves one screen width.
  const nav = h('div', 'gantt-nav', root);
  const step = (icon: string, text: string, by: number) => {
    const b = h('button', 'gantt-step clickable-icon', nav);
    b.setAttribute('aria-label', text);
    setIcon(b, icon);
    b.onclick = () => { scroll.scrollLeft += by * 2 * HALF; more(); };
  };
  step('chevron-left', 'One day earlier', -1);
  const track = h('div', 'gantt-rail', nav);
  const thumb = h('div', 'gantt-thumb', track);
  step('chevron-right', 'One day later', 1);
  const range0 = () => Math.max(0, scroll.scrollWidth - scroll.clientWidth); // how far the view can scroll
  track.onpointerdown = e => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (e.target !== thumb) { // click on the track: one screen toward the click
      scroll.scrollLeft += (e.clientX < thumb.getBoundingClientRect().left ? -1 : 1) * scroll.clientWidth;
      return;
    }
    const doc = track.ownerDocument, x = e.clientX, s0 = scroll.scrollLeft;
    const free = track.clientWidth - thumb.offsetWidth;
    const move = (ev: PointerEvent) => { if (free > 0) scroll.scrollLeft = s0 + (ev.clientX - x) / free * range0(); };
    const up = () => { doc.removeEventListener('pointermove', move); doc.removeEventListener('pointerup', up); };
    doc.addEventListener('pointermove', move);
    doc.addEventListener('pointerup', up);
  };

  // Keep the slider and the month names in step with the view: on scroll, and whenever the size changes.
  const sync = () => {
    const sl = scroll.scrollLeft, cw = scroll.clientWidth, sw = scroll.scrollWidth;
    const tw = track.clientWidth, w = sw > 0 ? Math.max(24, tw * Math.min(1, cw / sw)) : tw;
    thumb.style.width = w + 'px';
    thumb.style.left = (range0() ? sl / range0() * (tw - w) : 0) + 'px';
    nav.classList.toggle('is-idle', range0() === 0);
    for (const band of Array.from(months.children) as HTMLElement[]) {
      const name = band.firstElementChild as HTMLElement, L = band.offsetLeft, BW = band.offsetWidth;
      const a = Math.max(L, sl), b = Math.min(L + BW, sl + cw), half = name.offsetWidth / 2;
      const mid = b > a ? (a + b) / 2 - L : BW / 2; // middle of the band's visible part
      name.style.left = Math.min(Math.max(mid, half), BW - half) + 'px';
    }
  };
  scroll.onscroll = () => { st.scroll = scroll.scrollLeft; sync(); more(); };
  function more() { // at the right end of the combined tab: four more weeks
    if (!tl.fill || !range0() || scroll.scrollLeft < range0() - 1) return;
    st.more! += 28;
    drawTimeline(root, tl, now);
  }

  // Obsidian draws a chart off screen and shows it a moment later, and an element off screen cannot scroll
  // or take focus. So the sideways position and the focus are put back once the chart is on screen, or after
  // every save the view jumped back to the first day (D40).
  if (st.focus && st.focusItem < 0) onShow.unshift(() => root.focus({ preventScroll: true })); // before a name box, which then takes the focus
  st.focus = false;
  // A narrower saved width is shown at the footer buttons' width; the note keeps its text until the width is dragged.
  const foot = tl.editRows ? names.querySelector<HTMLElement>('.gantt-foot') : null;
  if (foot) onShow.unshift(() => {
    const cs = getComputedStyle(foot), kids = Array.from(foot.children);
    const need = kids.reduce((n, b) => n + (b as HTMLElement).offsetWidth, 0) + parseFloat(cs.columnGap) * (kids.length - 1) + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)
      + names.offsetWidth - names.clientWidth; // offsetWidth ignores canvas zoom; plus the column's own border
    minW = Math.max(MIN_LABEL, Math.ceil(need));
    root.style.setProperty('--gantt-label', Math.max(tl.labelWidth, minW) + 'px');
  });
  let shown = false;
  const show = () => {
    if (shown || !scroll.clientWidth) return;
    shown = true;
    scroll.scrollLeft = st.scroll;
    onShow.forEach(f => f());
  };
  new ResizeObserver(() => { show(); sync(); }).observe(scroll);
  show();
  queueMicrotask(show); // usually on screen by then; if not, the size watcher above calls it when it is
}

// "Set dates…" on a bar's right-click menu, in the Gantt and the calendar view (D41).
export function setDates(tl: Timeline, chart: Chart, save: () => void, b: Bar, now: Date) {
  const { range, state: st } = tl;
  new BarDatesModal(tl.app, b, today(now) - PAST_DAYS, () => {
    // Widen the chart's dates to take the bar, and scroll to it, so it is never out of sight (D41).
    const from = range.from, to = range.to;
    range.to = Math.max(range.to, Math.ceil(b.end / 2) - 1);
    range.from = Math.min(range.from, Math.floor(b.start / 2));
    st.scroll = Math.max(0, (b.start - range.from * 2) * HALF - 2 * HALF);
    save();
    if (range !== chart && (range.from !== from || range.to !== to)) tl.setRange();
  }).open();
}

// Right-click a bar, "Set dates…": start and end typed as MM/DD/YYYY, each with its half of the day (D41).
class BarDatesModal extends Modal {
  constructor(app: App, private bar: Bar, private first: number, private done: () => void) { super(app); }
  onOpen() {
    const { bar, contentEl: el } = this;
    this.titleEl.textContent = 'Bar dates';
    const field = (text: string, day: number, halves: string[], pick: number) => {
      const line = h('div', 'gantt-dates', el);
      h('label', '', line, text);
      const inp = h('input', '', line);
      inp.type = 'text';
      inp.placeholder = 'MM/DD/YYYY';
      inp.value = usOf(day);
      const sel = h('select', 'dropdown', line);
      halves.forEach((t, i) => { const o = h('option', '', sel, t); o.value = String(i); });
      sel.value = String(pick);
      return { inp, sel };
    };
    const last = bar.end - 1;
    const a = field('Start', Math.floor(bar.start / 2), ['Morning', 'Afternoon'], bar.start % 2);
    const z = field('End', Math.floor(last / 2), ['End of day', 'Noon'], last % 2 ? 0 : 1);
    const msg = h('div', 'gantt-dates-msg', el);
    const apply = () => {
      const d0 = dayOfUS(a.inp.value), d1 = dayOfUS(z.inp.value);
      const start = d0 * 2 + +a.sel.value, end = d1 * 2 + (z.sel.value === '1' ? 1 : 2);
      msg.textContent = isNaN(d0) ? 'Type the start date as MM/DD/YYYY.'
        : isNaN(d1) ? 'Type the end date as MM/DD/YYYY.'
        : end <= start ? 'The end must come after the start.'
        : d0 < this.first ? `The chart starts no earlier than ${usOf(this.first)}, two days before today.` : '';
      if (msg.textContent) return;
      bar.start = start;
      bar.end = end;
      this.close();
      this.done();
    };
    el.onkeydown = e => { if (e.key === 'Enter') apply(); };
    const btn = h('button', 'mod-cta', h('div', 'gantt-dates-apply', el), 'Apply');
    btn.onclick = apply;
    a.inp.focus();
    a.inp.select();
  }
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
