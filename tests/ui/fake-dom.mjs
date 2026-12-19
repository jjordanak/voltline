// A very small DOM stand-in for running the HUD views under node --test. It implements only what src/ui/hud
// and src/ui/input.js use, counts every mutation, and THROWS on innerHTML so that a per-frame innerHTML can
// never slip in. Not a general DOM.

export const mutations = { count: 0, childList: 0 };

class Style {
  constructor() { this._p = {}; this._t = ''; }
  setProperty(k, v) { this._p[k] = v; mutations.count++; }
  getPropertyValue(k) { return this._p[k] || ''; }
  set transform(v) { this._t = v; mutations.count++; }
  get transform() { return this._t; }
  set left(v) { this._p.left = v; }
  set top(v) { this._p.top = v; }
  set width(v) { this._p.width = v; }
  set height(v) { this._p.height = v; }
}

class ClassList {
  constructor(node) { this.node = node; this.set = new Set(); }
  add(c) { if (!this.set.has(c)) { this.set.add(c); mutations.count++; } }
  remove(c) { if (this.set.delete(c)) mutations.count++; }
  toggle(c, on) {
    const want = on === undefined ? !this.set.has(c) : !!on;
    if (want) this.add(c); else this.remove(c);
    return want;
  }
  contains(c) { return this.set.has(c); }
}

class Node {
  constructor(doc) { this.ownerDocument = doc; this.parentNode = null; this.childNodes = []; }
  appendChild(kid) {
    if (kid.parentNode) kid.parentNode.removeChild(kid);
    kid.parentNode = this;
    this.childNodes.push(kid);
    mutations.count++;
    mutations.childList++;
    return kid;
  }
  append(...kids) { for (const k of kids) this.appendChild(k); }
  removeChild(kid) {
    const i = this.childNodes.indexOf(kid);
    if (i >= 0) this.childNodes.splice(i, 1);
    kid.parentNode = null;
    mutations.count++;
    mutations.childList++;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
}

class Text extends Node {
  constructor(doc, v) { super(doc); this._v = String(v); }
  get nodeValue() { return this._v; }
  set nodeValue(v) { this._v = String(v); mutations.count++; }
  get textContent() { return this._v; }
}

class Element extends Node {
  constructor(doc, tag) {
    super(doc);
    this.tagName = String(tag).toUpperCase();
    this.attrs = {};
    this.style = new Style();
    this.classList = new ClassList(this);
    this.listeners = {};
    this._hidden = false;
    this.rect = { left: 0, top: 0, width: 0, height: 0 };
  }
  get className() { return Array.from(this.classList.set).join(' '); }
  set className(v) {
    this.classList.set = new Set(String(v).split(/\s+/).filter(Boolean));
    mutations.count++;
  }
  get hidden() { return this._hidden; }
  set hidden(v) { this._hidden = !!v; mutations.count++; }
  setAttribute(k, v) {
    if (k === 'class') this.className = v; else { this.attrs[k] = String(v); mutations.count++; }
  }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) {
    this.childNodes = [];
    this.appendChild(new Text(this.ownerDocument, v));
  }
  set innerHTML(v) { throw new Error('innerHTML is not allowed in the HUD'); }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  removeEventListener(type, fn) {
    const l = this.listeners[type] || [];
    const i = l.indexOf(fn);
    if (i >= 0) l.splice(i, 1);
  }
  dispatch(type, ev = {}) {
    for (const fn of (this.listeners[type] || []).slice()) fn({ type, target: this, cancelable: false, preventDefault() {}, stopPropagation() {}, ...ev });
  }
  getBoundingClientRect() { return this.rect; }
  closest() { return null; }
  getContext() { return null; }
  setPointerCapture() {}
  // Depth-first search by class name (tests only).
  find(cls) {
    for (const c of this.childNodes) {
      if (!(c instanceof Element)) continue;
      if (c.classList.contains(cls)) return c;
      const hit = c.find(cls);
      if (hit) return hit;
    }
    return null;
  }
  findAll(cls, out = []) {
    for (const c of this.childNodes) {
      if (!(c instanceof Element)) continue;
      if (c.classList.contains(cls)) out.push(c);
      c.findAll(cls, out);
    }
    return out;
  }
}

/**
 * Create a fake document with a root element of the given size.
 * @param {number} width
 * @param {number} height
 * @returns {{ document: object, window: object, root: Element }}
 */
export function createFakeDom(width, height) {
  let clock = 0;
  const listeners = {};
  const timers = [];
  const window = {
    devicePixelRatio: 1,
    performance: { now: () => clock },
    navigator: {},
    setTimeout: (fn, ms) => { timers.push({ fn, at: clock + (ms || 0) }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      const l = listeners[type] || [];
      const i = l.indexOf(fn);
      if (i >= 0) l.splice(i, 1);
    },
    dispatch(type, ev = {}) {
      for (const fn of (listeners[type] || []).slice()) fn({ type, preventDefault() {}, timeStamp: clock, ...ev });
    },
    listenerCount: (type) => (listeners[type] || []).length,
    getComputedStyle: () => ({ width: '84px' }),
    // Move the clock and run the timers that came due.
    advance(ms) {
      clock += ms;
      for (const t of timers) {
        if (t.fn && t.at <= clock) {
          const fn = t.fn;
          t.fn = null;
          fn();
        }
      }
    },
  };
  const document = {
    defaultView: window,
    hidden: false,
    createElement: (tag) => new Element(document, tag),
    createElementNS: (ns, tag) => new Element(document, tag),
    createTextNode: (v) => new Text(document, v),
    addEventListener() {},
    removeEventListener() {},
  };
  const root = new Element(document, 'div');
  root.rect = { left: 0, top: 0, width, height };
  return { document, window, root };
}
