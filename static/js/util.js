function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function faviconUrl(url) {
  try {
    const host = new URL(url).hostname;
    return `https://www.google.com/s2/favicons?domain=${host}&sz=32`;
  } catch { return ''; }
}

function hostLabel(url) {
  try {
    return new URL(url).hostname.replace('www.', '').slice(0, 2).toUpperCase();
  } catch { return '?'; }
}

// Coerce to string first: call sites legitimately pass numbers (e.g. the
// Services tab's svc.memory_mb / svc.restarts), and a number has no
// .replace() — the old `(s || '')` version threw
// "(intermediate value).replace is not a function" on the Services page.
// Still falsy-to-empty for everything else, exactly as before, so a missing
// "" and a real numeric 0 stay distinguishable only where it matters.
function escHtml(s) {
  return String(s ? s : '')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Safe interpolation of an untrusted string into a single-quoted JS string
// literal that itself sits inside a double-quoted HTML attribute, e.g.
//   onclick="openReader('${jsStr(item.link)}')"
// escHtml alone is NOT enough there: it escapes < > & " but leaves backslash
// and apostrophe untouched, so a feed title like  \'); evil() //  can close
// the JS string and inject. Escape backslash first, then the quote, then
// newlines (a literal newline is a syntax error inside a JS string).
function jsStr(s) {
  return escHtml(String(s == null ? '' : s))
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r?\n/g, '\\n');
}

// Allow-list DOM sanitiser for the one place we assign remote HTML to
// innerHTML: reader mode (openReader → extractReadableContent). Strips every
// element not on the list, every attribute not on the per-element list, and
// any href/src that isn't http(s)/mailto — which kills inline event handlers
// (onerror/onload/…), javascript: URLs, <script>/<svg>/<iframe>, etc. Operates
// in place on a detached node.
const SANITIZE_ALLOWED_TAGS = new Set(['P','BR','HR','H1','H2','H3','H4','H5','H6',
  'UL','OL','LI','BLOCKQUOTE','PRE','CODE','EM','STRONG','B','I','U','S','A','IMG',
  'FIGURE','FIGCAPTION','SPAN','DIV','TABLE','THEAD','TBODY','TFOOT','TR','TD','TH',
  'CAPTION','COLGROUP','COL','SUB','SUP','DL','DT','DD','MARK','SMALL','TIME','ABBR']);
const SANITIZE_DROP_SUBTREE = new Set(['SCRIPT','STYLE','SVG','MATH','IFRAME','OBJECT',
  'EMBED','LINK','META','TEMPLATE','NOSCRIPT','FORM','INPUT','BUTTON','SELECT','TEXTAREA']);
const SANITIZE_ALLOWED_ATTRS = {
  A:   new Set(['href','title']),
  IMG: new Set(['src','alt','title','loading']),
};

function sanitizeFragment(root) {
  const elements = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) elements.push(n);
  for (const el of elements) {
    const tag = el.tagName;
    if (!SANITIZE_ALLOWED_TAGS.has(tag)) {
      if (SANITIZE_DROP_SUBTREE.has(tag)) el.remove();
      else if (el.parentNode) el.replaceWith(...el.childNodes); // unwrap, keep text
      continue;
    }
    const allowed = SANITIZE_ALLOWED_ATTRS[tag] || null;
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (!allowed || !allowed.has(name)) { el.removeAttribute(attr.name); continue; }
      if ((name === 'href' || name === 'src') &&
          !/^(https?:|mailto:)/i.test(attr.value.trim())) {
        el.removeAttribute(attr.name);
      }
    }
  }
  return root;
}

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2200);
}

