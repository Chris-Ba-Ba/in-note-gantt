import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, serialize, parseSpan, formatSpan, dayOf, dragSpan, drawSpan, nextBarSpan, fitSpan, newRow, moveItem, setWeeks, type Row } from '../src/model.ts';

const D = dayOf('2026-12-03'); // a Thursday

test('empty block opens two days before today, two weeks wide, with no rows', () => {
  const c = parse('', D);
  assert.equal(c.from, dayOf('2026-12-01'));
  assert.equal(c.to, dayOf('2026-12-14'));
  assert.equal(c.items.length, 0);
  assert.equal(serialize(c), 'range: 2026-12-01 to 2026-12-14');
});

test('first edits on an empty chart: add a row, name it, color it, draw a bar', () => {
  const c = parse('', D);
  const r = newRow();
  c.items.push(r);
  assert.equal(serialize(c), 'range: 2026-12-01 to 2026-12-14\nrow: ');
  r.name = 'Design';
  r.color = '#4a9eff';
  r.bars.push({ name: '', ...drawSpan(2 * D, 2 * D + 3) });
  const text = serialize(c);
  assert.equal(text, 'range: 2026-12-01 to 2026-12-14\nrow: Design | #4a9eff\n- | 2026-12-03 to 2026-12-04');
  assert.deepEqual(parse(text, D), c);
});

test('a row with no name survives a save and reload', () => {
  const c = parse('row: \nrow:', D);
  assert.equal(c.items.length, 2);
  assert.deepEqual(parse(serialize(c), D), c);
});

test('half days: am/pm on start and end', () => {
  assert.deepEqual(parseSpan('2026-12-03'), { start: 2 * D, end: 2 * D + 2 });
  assert.deepEqual(parseSpan('2026-12-03 pm'), { start: 2 * D + 1, end: 2 * D + 2 });
  assert.deepEqual(parseSpan('2026-12-03 am'), { start: 2 * D, end: 2 * D + 1 });
  assert.deepEqual(parseSpan('2026-12-03 pm to 2026-12-05 am'), { start: 2 * D + 1, end: 2 * D + 5 });
  assert.equal(parseSpan('2026-12-05 to 2026-12-03'), null);
  assert.equal(parseSpan('next tuesday'), null);
  for (let s = 2 * D; s < 2 * D + 4; s++)
    for (let e = s + 1; e < s + 6; e++) assert.deepEqual(parseSpan(formatSpan(s, e)), { start: s, end: e }, `${s} ${e}`);
});

test('one row can hold several bars', () => {
  const c = parse('row: Build\n- A | 2026-12-01\n- B | 2026-12-03 to 2026-12-04\n- C | 2026-12-07 pm', D);
  const r = c.items[0] as Row;
  assert.deepEqual(r.bars.map(b => b.name), ['A', 'B', 'C']);
});

test('many sections, rows and bars round-trip unchanged', () => {
  let text = 'range: 2026-12-01 to 2026-12-28';
  for (let s = 0; s < 5; s++) {
    text += `\nsection: Phase ${s}`;
    for (let r = 0; r < 10; r++) {
      text += `\nrow: Task ${s}.${r}${r % 2 ? ' | #e06c75' : ''}`;
      for (let b = 0; b < 4; b++) text += `\n- Bar ${b} | ${formatSpan(2 * D + b * 3 + r, 2 * D + b * 3 + r + 2 + (b % 3))}`;
    }
  }
  assert.equal(serialize(parse(text, D)), text);
});

test('lines the parser does not understand are kept where they were', () => {
  const text = 'range: 2026-12-01 to 2026-12-14\nnote at top\nrow: A\n- typo | 2026-13-45\n- ok | 2026-12-02\nsection: S\nsome words';
  const c = parse(text, D);
  assert.equal(serialize(c), 'range: 2026-12-01 to 2026-12-14\nnote at top\nrow: A\n- ok | 2026-12-02\n- typo | 2026-13-45\nsection: S\nsome words');
  assert.equal((c.items[0] as Row).bars.length, 1);
});

test('a row name containing a bar character is not cut', () => {
  const r = parse('row: In | Out', D).items[0] as Row;
  assert.equal(r.name, 'In | Out');
  assert.equal(r.color, '');
});

test('no range line: start at the earliest bar', () => {
  const c = parse('row: A\n- x | 2026-12-10', D);
  assert.equal(c.from, dayOf('2026-12-10'));
});

test('a chart never starts more than two days before today; it moves forward and keeps its length', () => {
  const c = parse('range: 2026-11-20 to 2026-12-03', D);
  assert.equal(c.from, dayOf('2026-12-01'));
  assert.equal(c.to, dayOf('2026-12-14'));
  const later = parse('range: 2026-12-10 to 2026-12-16', D); // future charts are left alone
  assert.equal(later.from, dayOf('2026-12-10'));
});

test('name column width: saved only when changed, kept within limits', () => {
  const c = parse('range: 2026-12-01 to 2026-12-14\nlabel-width: 300\nrow: A', D);
  assert.equal(c.labelWidth, 300);
  assert.equal(serialize(c), 'range: 2026-12-01 to 2026-12-14\nlabel-width: 300\nrow: A');
  assert.equal(parse('label-width: 5', D).labelWidth, 120);
  assert.equal(parse('label-width: 5000', D).labelWidth, 600);
  assert.equal(serialize(parse('row: A', D)), 'range: 2026-12-01 to 2026-12-14\nrow: A');
});

test('dragging: move keeps length, edges resize, never below half a day', () => {
  const b = { name: '', start: 10, end: 14 };
  assert.deepEqual(dragSpan(b, 'move', 3), { start: 13, end: 17 });
  assert.deepEqual(dragSpan(b, 'move', -12), { start: -2, end: 2 });
  assert.deepEqual(dragSpan(b, 'left', -2), { start: 8, end: 14 });
  assert.deepEqual(dragSpan(b, 'left', 9), { start: 13, end: 14 });
  assert.deepEqual(dragSpan(b, 'right', 1), { start: 10, end: 15 });
  assert.deepEqual(dragSpan(b, 'right', -9), { start: 10, end: 11 });
});

test('drawing a bar works left to right and right to left', () => {
  assert.deepEqual(drawSpan(4, 7), { start: 4, end: 8 });
  assert.deepEqual(drawSpan(7, 4), { start: 4, end: 8 });
  assert.deepEqual(drawSpan(5, 5), { start: 5, end: 6 });
});

test('row "+" button: today on an empty row, else the day after the last bar', () => {
  const c = parse('range: 2026-12-01 to 2026-12-14\nrow: A', D);
  const r = c.items[0] as Row;
  assert.deepEqual(nextBarSpan(c, r, D), { start: 2 * D, end: 2 * D + 2 });
  assert.deepEqual(nextBarSpan(c, r, D + 100), { start: 2 * c.from, end: 2 * c.from + 2 });
  r.bars.push({ name: '', start: 2 * D, end: 2 * D + 3 }); // ends at noon next day
  assert.deepEqual(nextBarSpan(c, r, D), { start: 2 * D + 4, end: 2 * D + 6 });
});

test('reorder rows and change the date range', () => {
  const c = parse('row: A\nrow: B\nrow: C', D);
  moveItem(c, 0, 1);
  moveItem(c, 2, 1); // past the end: no change
  assert.deepEqual(c.items.map(i => i.name), ['B', 'A', 'C']);
  setWeeks(c, 4, D);
  assert.equal(c.from, D - 2);
  assert.equal(c.to - c.from, 27);
  setWeeks(c, 1, D);
  assert.equal(c.to - c.from, 6);
});

test('bars cannot be dragged or added out of sight', () => {
  const c = parse('range: 2026-12-01 to 2026-12-14\nrow: A\n- x | 2026-12-13 to 2026-12-14', D);
  const first = 2 * c.from, last = 2 * c.to + 1; // first and last visible half days
  assert.deepEqual(fitSpan({ start: last + 5, end: last + 9 }, c), { start: last, end: last + 4 });
  assert.deepEqual(fitSpan({ start: first - 9, end: first - 5 }, c), { start: first - 3, end: first + 1 });
  assert.deepEqual(fitSpan({ start: first + 2, end: first + 4 }, c), { start: first + 2, end: first + 4 });
  assert.deepEqual(nextBarSpan(c, c.items[0] as Row, D), { start: last, end: last + 2 });
});

test('am/pm written on the range line still gives whole days', () => {
  const c = parse('range: 2026-12-01 pm to 2026-12-14 am', D);
  assert.equal(c.from, dayOf('2026-12-01'));
  assert.equal(c.to, dayOf('2026-12-14'));
});
