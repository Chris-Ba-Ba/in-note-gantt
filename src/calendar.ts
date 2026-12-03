// Calendar of the same chart data the Gantt view draws, at the Gantt grid's scale: a day is as wide as a Gantt day,
// a strip level as tall as a Gantt row (D48). Two months side by side, the second underneath only when two do not
// fit (D50); the combined tab fills its width with months (D52). Weeks Monday first, each bar a strip in its row's color; the part of a strip over days that
// belong to the neighboring month is faded like those days' numbers (D51). View only, except "Set dates…" on a
// strip's right-click menu. In each week the rows with a bar there stack in chart order; all weeks of a month share
// the height of its busiest week.
import { Menu, setIcon } from 'obsidian';
import { today, isoOf, weekday, formatSpan, type Bar, type Row } from './model.ts';
import { h, ink, setDates, HALF, type Group, type Timeline } from './view.ts';

const DAY = 86400000;
const NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const TOP = 18, ROW = 33, BAR_TOP = 6; // pixels: day number line; one Gantt row and where its bar sits in it

export function drawCalendar(root: HTMLElement, tl: Timeline, now = new Date()) {
  const st = tl.state, t = today(now);
  st.month ??= now.getFullYear() * 12 + now.getMonth();
  const cal = h('div', 'gantt-cal', root);

  const rows: { row: Row; g: Group }[] = []; // every shown row in chart order, leaving out hidden rows and folded charts
  for (const g of tl.groups) if (!g.folded)
    g.chart.items.forEach((it, i) => { if (it.kind === 'row' && !g.hidden?.has(i)) rows.push({ row: it, g }); });

  const month = (parent: HTMLElement, mm: number) => {
    const y = Math.floor(mm / 12), m = mm % 12;
    const first = Date.UTC(y, m, 1) / DAY, last = Date.UTC(y, m + 1, 0) / DAY;
    const from = first - (weekday(first) + 6) % 7, to = last + 6 - (weekday(last) + 6) % 7; // Monday to Sunday
    const box = h('div', 'gantt-cal-month', parent);
    h('div', 'gantt-cal-name', box, `${MONTHS[m]} ${y}`);
    const names = h('div', 'gantt-cal-names', box);
    for (const n of NAMES) h('div', '', names, n);

    const weeks: { w: number; on: typeof rows }[] = [];
    for (let w = from; w <= to; w += 7)
      weeks.push({ w, on: rows.filter(({ row }) => row.bars.some(b => b.end > w * 2 && b.start < w * 2 + 14)) });
    const height = TOP + Math.max(1, ...weeks.map(x => x.on.length)) * ROW;

    // One strip for the part [s, e) of bar b in the week starting on day w. Darker ends only at the bar's real ends.
    const strip = (week: HTMLElement, w: number, level: number, row: Row, g: Group, b: Bar, s: number, e: number, other: boolean, named: boolean) => {
      const name = b.name || row.name;
      const el = h('div', 'gantt-bar gantt-cal-bar' + (other ? ' is-other' : ''), week);
      el.style.left = (s - w * 2) * HALF + 'px';
      el.style.width = (e - s) * HALF + 'px';
      el.style.top = TOP + level * ROW + BAR_TOP + 'px';
      el.classList.toggle('is-cut-left', s !== b.start);
      el.classList.toggle('is-cut-right', e !== b.end);
      el.style.setProperty('--bar', row.color || 'var(--interactive-accent)');
      el.style.color = row.color ? ink(row.color) : 'var(--text-on-accent)';
      el.title = (name ? name + '\n' : '') + formatSpan(b.start, b.end);
      if (named) h('span', 'gantt-bar-name', el, name);
      el.oncontextmenu = ev => {
        ev.preventDefault();
        new Menu().addItem(x => x.setTitle('Set dates…').setIcon('calendar').onClick(() => setDates(tl, g.chart, g.save, b, now))).showAtMouseEvent(ev);
      };
    };

    for (const { w, on } of weeks) {
      const week = h('div', 'gantt-cal-week', box);
      week.style.height = height + 'px';
      for (let d = w; d < w + 7; d++) {
        const cls = (d < first || d > last ? ' is-other' : '') + (weekday(d) % 6 === 0 ? ' is-weekend' : '') + (d === t ? ' is-today' : '');
        const cell = h('div', 'gantt-cal-day' + cls, week);
        cell.dataset.day = isoOf(d);
        h('span', 'gantt-cal-num', cell, String(+isoOf(d).slice(8)));
      }
      on.forEach(({ row, g }, level) => {
        for (const b of row.bars) {
          const s = Math.max(b.start, w * 2), e = Math.min(b.end, w * 2 + 14); // the part of the bar in this week
          if (e <= s) continue;
          // Cut at the month's edges: full color over the month's own days, faded over the neighbors' (D51).
          const a = Math.min(Math.max(s, first * 2), e), z = Math.max(Math.min(e, (last + 1) * 2), a);
          const own = z > a; // the name goes on the full-color part, or on the faded part when there is none
          if (a > s) strip(week, w, level, row, g, b, s, a, true, !own);
          if (own) strip(week, w, level, row, g, b, a, z, false, true);
          if (e > z) strip(week, w, level, row, g, b, z, e, true, !own && a <= s);
        }
      });
    }
  };

  // Two months; the combined tab shows as many as fit its width, at least two (D52). Each month is 7 days and a border wide.
  const count = tl.fill ? Math.max(2, Math.floor((root.clientWidth + 24) / (7 * 2 * HALF + 2 + 24))) : 2;

  const draw = () => {
    cal.replaceChildren();
    const m0 = st.month!;
    const head = h('div', 'gantt-cal-head', cal);
    const step = (icon: string, text: string, by: number) => {
      const b = h('button', 'gantt-step clickable-icon', head);
      b.setAttribute('aria-label', text);
      setIcon(b, icon);
      b.onclick = () => { st.month! += by; draw(); root.focus({ preventScroll: true }); }; // the clicked button is gone; keep Ctrl+Z on the chart
    };
    const title = (mm: number) => `${MONTHS[mm % 12]} ${Math.floor(mm / 12)}`;
    step('chevron-left', 'Previous month', -1);
    h('span', 'gantt-cal-title', head, `${title(m0)} – ${title(m0 + count - 1)}`);
    step('chevron-right', 'Next month', 1);
    const all = h('div', 'gantt-cal-months', cal);
    for (let i = 0; i < count; i++) month(all, m0 + i);
  };
  draw();

  // Like the Gantt view (D40): after a save the new chart is drawn off screen, so take the focus once it is shown.
  if (st.focus) {
    st.focus = false;
    const ro = new ResizeObserver(() => { if (root.isConnected && root.clientWidth) { ro.disconnect(); root.focus({ preventScroll: true }); } });
    ro.observe(root);
  }
}
