// Voltline UI — tiny DOM helpers: element builder, SVG builder, motion preference. No framework.

const SVG_NS = 'http://www.w3.org/2000/svg';

function applyProps(el, props, isSvg) {
  if (!props) return;
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class' || k === 'className') {
      const cls = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
      if (isSvg) el.setAttribute('class', cls); else el.className = cls;
    } else if (k === 'style') {
      if (typeof v === 'string') el.setAttribute('style', v);
      else for (const [sk, sv] of Object.entries(v)) {
        if (sv === undefined || sv === null) continue;
        if (sk.startsWith('--')) el.style.setProperty(sk, String(sv)); else el.style[sk] = sv;
      }
    } else if (k === 'text') {
      el.textContent = String(v);
    } else if (k === 'html') {
      el.innerHTML = v;
    } else if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === 'dataset') {
      for (const [dk, dv] of Object.entries(v)) el.dataset[dk] = dv;
    } else if (v === true) {
      el.setAttribute(k, '');
    } else {
      el.setAttribute(k, String(v));
    }
  }
}

function appendKids(el, kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false || k === true) continue;
    if (Array.isArray(k)) appendKids(el, k);
    else if (k instanceof Node) el.appendChild(k);
    else el.appendChild(document.createTextNode(String(k)));
  }
}

/**
 * Create an HTML element.
 * @param {string} tag tag name, optionally with classes: 'div.vl-panel.is-on'
 * @param {Object|null} [props] class, style (object or string), text, html, dataset, on<Event> handlers, attributes
 * @param {...*} kids nodes, strings, numbers, arrays; null / false are skipped
 * @returns {HTMLElement}
 */
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props && (props instanceof Node || Array.isArray(props) || typeof props !== 'object')) {
    kids.unshift(props);
    props = null;
  }
  if (props && props.class && cls.length) props = { ...props, class: `${cls.join(' ')} ${Array.isArray(props.class) ? props.class.filter(Boolean).join(' ') : props.class}` };
  applyProps(el, props, false);
  appendKids(el, kids);
  return el;
}

/**
 * Create an SVG element.
 * @param {string} tag
 * @param {Object|null} [attrs]
 * @param {...*} kids
 * @returns {SVGElement}
 */
export function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG_NS, tag);
  applyProps(el, attrs, true);
  appendKids(el, kids);
  return el;
}

/**
 * Remove every child of an element.
 * @param {Element} el
 * @returns {Element} the same element
 */
export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/**
 * Whether motion should be reduced (system preference or the in-game setting on <html>).
 * @returns {boolean}
 */
export function reducedMotion() {
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('vl-reduce-motion')) return true;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Give the direct children of a container an index for the CSS entry stagger (30 ms apart, at most 8 steps).
 * @param {Element} container
 * @param {string} [selector] which descendants to index (default: direct children)
 * @returns {Element}
 */
export function stagger(container, selector = null) {
  const list = selector ? container.querySelectorAll(selector) : container.children;
  let i = 0;
  for (const el of list) {
    el.classList.add('vl-stg');
    el.style.setProperty('--i', String(Math.min(i, 7)));
    i++;
  }
  return container;
}

/**
 * Promise that resolves after `ms` milliseconds (or at once when `ms` <= 0).
 * @param {number} ms
 * @returns {Promise<void>}
 */
export function wait(ms) {
  return new Promise((res) => (ms > 0 ? setTimeout(res, ms) : res()));
}
