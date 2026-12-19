// Voltline HUD — DOM helpers. Everything the HUD writes after it has been built goes through a bound handle
// that remembers the last value, so a frame only touches what changed (no per-frame innerHTML, no layout reads).
// `domStats.writes` counts those writes; the preview and the tests read it.

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Write counter: every DOM mutation made through a handle increments `writes`. */
export const domStats = { writes: 0 };

/**
 * Create an element.
 * @param {Document} doc
 * @param {string} tag tag name, optionally with classes: "div.a.b"
 * @param {Object<string, string>|null} [attrs] attributes (`text` sets textContent)
 * @param {...(Node|string|null)} kids
 * @returns {HTMLElement}
 */
export function el(doc, tag, attrs, ...kids) {
  const parts = tag.split('.');
  const node = doc.createElement(parts[0] || 'div');
  if (parts.length > 1) node.className = parts.slice(1).join(' ');
  if (attrs) {
    for (const k in attrs) {
      if (k === 'text') node.textContent = attrs[k];
      else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) node.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    }
  }
  for (const kid of kids) {
    if (kid === null || kid === undefined || kid === false) continue;
    node.appendChild(typeof kid === 'string' ? doc.createTextNode(kid) : kid);
  }
  return node;
}

/**
 * Create an inline SVG icon from path data on a 24 grid (04 §2.3: 2 px round-capped strokes).
 * @param {Document} doc
 * @param {string|string[]} d one or more path `d` strings
 * @param {string} [cls]
 * @param {string} [viewBox]
 * @returns {SVGElement}
 */
export function icon(doc, d, cls, viewBox) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox || '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.setAttribute('class', cls);
  for (const one of Array.isArray(d) ? d : [d]) {
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', one);
    svg.appendChild(p);
  }
  return svg;
}

/**
 * Bind an element for cached writes.
 * @param {HTMLElement} node
 * @returns {{ el: HTMLElement, cls: (name: string, on: boolean) => void, attr: (name: string, value: string) => void,
 *   css: (prop: string, value: string) => void, tf: (value: string) => void, show: (on: boolean) => void,
 *   pulse: (base: string) => void }}
 *   cls: toggle a class; attr: set an attribute; css: set a style property (custom properties included);
 *   tf: set style.transform; show: toggle the `hidden` attribute; pulse: restart a CSS animation without a
 *   forced reflow by alternating the classes `<base>-a` and `<base>-b` (hud.css defines both)
 */
export function bind(node) {
  const classes = {};
  const attrs = {};
  const styles = {};
  const pulses = {};
  let transform = null;
  let shown = null;
  return {
    el: node,
    cls(name, on) {
      const v = !!on;
      if (classes[name] === v) return;
      const first = classes[name] === undefined;
      classes[name] = v;
      if (first && !v) return;            // never had it: nothing to remove
      node.classList.toggle(name, v);
      domStats.writes++;
    },
    attr(name, value) {
      if (attrs[name] === value) return;
      attrs[name] = value;
      node.setAttribute(name, value);
      domStats.writes++;
    },
    css(prop, value) {
      if (styles[prop] === value) return;
      styles[prop] = value;
      node.style.setProperty(prop, value);
      domStats.writes++;
    },
    tf(value) {
      if (transform === value) return;
      transform = value;
      node.style.transform = value;
      domStats.writes++;
    },
    show(on) {
      const v = !!on;
      if (shown === v) return;
      shown = v;
      node.hidden = !v;
      domStats.writes++;
    },
    pulse(base) {
      const next = pulses[base] === 'a' ? 'b' : 'a';
      if (pulses[base]) {
        node.classList.remove(`${base}-${pulses[base]}`);
        domStats.writes++;
      }
      pulses[base] = next;
      node.classList.add(`${base}-${next}`);
      domStats.writes++;
    },
  };
}

/**
 * A text node with a cached value.
 * @param {Document} doc
 * @param {Node} parent
 * @param {string} [initial]
 * @returns {{ set: (value: string) => void, node: Text }}
 */
export function text(doc, parent, initial = '') {
  const node = doc.createTextNode(initial);
  parent.appendChild(node);
  let last = initial;
  return {
    node,
    set(value) {
      if (value === last) return;
      last = value;
      node.nodeValue = value;
      domStats.writes++;
    },
  };
}

/**
 * Fixed-cell numerals (04 §2.2): each character sits in its own inline-block cell (0.58 em; ":" and "." 0.30 em)
 * so digits never jitter. Only the cells whose character changed are written.
 * @param {Document} doc
 * @param {HTMLElement} parent receives a `span.vh-num`
 * @param {number} cells maximum number of characters
 * @param {string} [cls] extra classes for the span
 * @returns {{ set: (value: string) => void, el: HTMLElement }} strings longer than `cells` are cut on the left
 */
export function digits(doc, parent, cells, cls) {
  const span = el(doc, `span.vh-num${cls ? `.${cls}` : ''}`);
  const nodes = [];
  const chars = [];
  const kinds = [];
  for (let i = 0; i < cells; i++) {
    const cell = doc.createElement('i');
    const t = doc.createTextNode('');
    cell.appendChild(t);
    cell.className = 'x';
    span.appendChild(cell);
    nodes.push({ cell, t });
    chars.push('');
    kinds.push('x');
  }
  parent.appendChild(span);
  let last = null;
  return {
    el: span,
    set(value) {
      if (value === last) return;
      last = value;
      const str = value.length > cells ? value.slice(value.length - cells) : value;
      const pad = cells - str.length;
      for (let i = 0; i < cells; i++) {
        const ch = i < pad ? '' : str[i - pad];
        if (ch === chars[i]) continue;
        chars[i] = ch;
        nodes[i].t.nodeValue = ch;
        domStats.writes++;
        const kind = ch === '' ? 'x' : (ch === ':' || ch === '.' || ch === ',') ? 'p' : ((ch >= '0' && ch <= '9') || ch === ' ') ? 'd' : 'w';
        if (kind !== kinds[i]) {
          kinds[i] = kind;
          nodes[i].cell.className = kind;
          domStats.writes++;
        }
      }
    },
  };
}
