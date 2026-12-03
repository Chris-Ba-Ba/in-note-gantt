// Stand-in for the parts of Obsidian the chart view uses, so the view can be tried in a headless browser.
const w = window as any;
class Item {
  title = ''; cb = () => {}; disabled = false;
  setTitle(t: string) { this.title = t; return this; }
  setIcon() { return this; }
  setChecked() { return this; }
  setDisabled(d: boolean) { this.disabled = d; return this; }
  onClick(cb: () => void) { this.cb = cb; return this; }
}
export class Menu {
  items: Item[] = [];
  addItem(f: (i: Item) => void) { const i = new Item(); f(i); this.items.push(i); return this; }
  addSeparator() { return this; }
  showAtMouseEvent() { w.lastMenu = this; }
}
export class Modal {
  titleEl = document.createElement('div'); contentEl = document.createElement('div'); constructor(public app: unknown) {}
  onOpen() {}
  open() { this.contentEl.className = 'modal-test'; document.body.append(this.titleEl, this.contentEl); this.onOpen(); }
  close() { this.titleEl.remove(); this.contentEl.remove(); }
}
export class Setting { constructor(_el: HTMLElement) {} setName() { return this; } setDesc() { return this; } addText() { return this; } addButton() { return this; } }
export class Notice { constructor(msg: string) { (w.notices ??= []).push(msg); } }
export function setIcon() {}
export class TAbstractFile { path = ''; }
export class TFile extends TAbstractFile { basename = ''; extension = 'md'; }
export class MarkdownView {}
export class ItemView {
  contentEl = document.createElement('div'); app: unknown;
  constructor(leaf: { app: unknown }) { this.app = leaf.app; }
  registerEvent() {}
}
