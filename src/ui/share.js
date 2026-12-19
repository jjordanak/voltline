// Voltline UI — sharing without a server (03 §5.8, §6.4): the Web Share sheet where the browser has one, the
// clipboard where it does not, and a "copy it by hand" sheet when neither is allowed. Also reading the clipboard
// for "Paste challenge" (03 §5.7). No dependency on the rest of the UI except `shareWithUi`.

/**
 * Copy text to the clipboard: the async clipboard API, else a hidden textarea and `execCommand('copy')`.
 * @param {string} text
 * @param {{navigator?:Object, document?:Object}} [env] injected for tests (default: the page's own)
 * @returns {Promise<boolean>} true when the text is on the clipboard
 */
export async function copyText(text, env = {}) {
  const nav = env.navigator !== undefined ? env.navigator : (typeof navigator !== 'undefined' ? navigator : null);
  const doc = env.document !== undefined ? env.document : (typeof document !== 'undefined' ? document : null);
  try {
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
      await nav.clipboard.writeText(String(text));
      return true;
    }
  } catch (e) { /* not allowed (no gesture, insecure origin): try the old way */ }
  if (!doc || typeof doc.createElement !== 'function' || typeof doc.execCommand !== 'function') return false;
  let ok = false;
  const ta = doc.createElement('textarea');
  try {
    ta.value = String(text);
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    doc.body.appendChild(ta);
    ta.select();
    if (ta.setSelectionRange) ta.setSelectionRange(0, ta.value.length);
    ok = doc.execCommand('copy') === true;
  } catch (e) {
    ok = false;
  }
  if (ta.parentNode) ta.parentNode.removeChild(ta);
  return ok;
}

/**
 * Read text from the clipboard (needs a user gesture and permission).
 * @param {{navigator?:Object}} [env]
 * @returns {Promise<string|null>} null when the clipboard cannot be read
 */
export async function readClipboard(env = {}) {
  const nav = env.navigator !== undefined ? env.navigator : (typeof navigator !== 'undefined' ? navigator : null);
  try {
    if (nav && nav.clipboard && typeof nav.clipboard.readText === 'function') {
      const t = await nav.clipboard.readText();
      return typeof t === 'string' ? t : null;
    }
  } catch (e) { /* denied */ }
  return null;
}

/**
 * Share text (and an optional URL): `navigator.share` where available, else the clipboard.
 * The clipboard copy is "<text>\n<url>" so that one paste carries both.
 * @param {{title?:string, text:string, url?:string}} data
 * @param {{navigator?:Object, document?:Object, preferCopy?:boolean}} [env] preferCopy: skip the share sheet
 * @returns {Promise<{ok:boolean, via:'share'|'clipboard'|'cancelled'|'manual', text:string}>} `manual`: nothing
 *   worked, show `text` so the player can copy it by hand; `cancelled`: the player closed the share sheet
 */
export async function shareText(data, env = {}) {
  const nav = env.navigator !== undefined ? env.navigator : (typeof navigator !== 'undefined' ? navigator : null);
  const full = data.url ? `${data.text}\n${data.url}` : String(data.text);
  if (!env.preferCopy && nav && typeof nav.share === 'function') {
    const payload = { text: data.text };
    if (data.title) payload.title = data.title;
    if (data.url) payload.url = data.url;
    let can = true;
    try { if (typeof nav.canShare === 'function') can = nav.canShare(payload) !== false; } catch (e) { can = true; }
    if (can) {
      try {
        await nav.share(payload);
        return { ok: true, via: 'share', text: full };
      } catch (e) {
        if (e && e.name === 'AbortError') return { ok: false, via: 'cancelled', text: full };
        // NotAllowedError and friends: fall through to the clipboard
      }
    }
  }
  if (await copyText(full, env)) return { ok: true, via: 'clipboard', text: full };
  return { ok: false, via: 'manual', text: full };
}

/**
 * Share through the UI: runs `shareText`, then says what happened in plain words (a toast), or opens the
 * "copy by hand" sheet when the browser allowed neither sharing nor copying.
 * @param {Object} ui
 * @param {{title?:string, text:string, url?:string}} data
 * @param {{preferCopy?:boolean, copied?:string, what?:string}} [o] copied: toast title after a clipboard copy;
 *   what: what is being shared, for the manual sheet ("Challenge link")
 * @returns {Promise<{ok:boolean, via:string, text:string}>}
 */
export async function shareWithUi(ui, data, o = {}) {
  const out = await shareText(data, { preferCopy: o.preferCopy });
  if (out.via === 'clipboard') {
    ui.toasts.push({ icon: 'check', accent: 'var(--vl-green)', title: o.copied || 'Copied', sub: 'It is on the clipboard: paste it into a message', coins: 0 });
  } else if (out.via === 'manual') {
    ui.openSheet('shareManual', { title: o.what || 'Copy this', text: out.text });
  }
  return out;
}

/**
 * Register the "copy it by hand" sheet (`shareManual`): the text in a selectable box.
 * @param {Object} ui
 * @returns {void}
 */
export function registerShareSheet(ui) {
  ui.registerScreen('shareManual', (ctx, p) => {
    const { h, c } = ctx;
    const box = h('textarea', { class: 'vl-input vm-sharebox', readonly: true, rows: 5, 'aria-label': p.title || 'Text to copy' });
    box.value = p.text || '';
    const select = () => { box.focus(); box.select(); };
    return {
      el: h('div.vl-dialog', null,
        h('h2.vl-display.vl-d-m.vl-slant', null, p.title || 'Copy this'),
        h('p.vl-body-s.vl-t2', null, 'This browser did not allow sharing or copying. Press and hold the text, choose Select all, then Copy.'),
        box,
        h('div.vl-dialog__actions', null,
          c.button({ label: 'Select all', kind: 'secondary', onClick: select }),
          c.button({ label: 'Done', kind: 'primary', onClick: () => ctx.closeSheet(), attrs: { 'data-autofocus': '' } }))),
      onEnter: () => setTimeout(select, 60),
    };
  }, { sheet: true });
}
