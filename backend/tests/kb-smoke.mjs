// Runtime smoke test for public/kb.js - runs the standalone knowledge-base
// widget's real code in Node with a minimal DOM stub (same approach as
// widget-smoke.mjs). Run with: node tests/kb-smoke.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../public/kb.js'), 'utf8');

let failures = 0;
function check(condition, label) {
  console.log((condition ? '  ok ' : 'FAIL ') + label);
  if (!condition) failures++;
}

class FakeNode {
  constructor(tag = 'div') {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.style = { props: {}, setProperty(k, v) { this.props[k] = v; } };
    this.value = '';
    this.textContent = '';
    this.hidden = false;
    this.handlers = {};
    this.classes = new Set();
    this.attrs = {};
    this.scrolled = 0;
    this.classList = {
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
      toggle: (c, on) => ((on ?? !this.classes.has(c)) ? this.classes.add(c) : this.classes.delete(c)),
      contains: (c) => this.classes.has(c),
    };
  }

  set className(value) {
    this.classes = new Set(value.split(/\s+/).filter(Boolean));
  }

  get className() {
    return [...this.classes].join(' ');
  }

  appendChild(node) {
    this.children.push(node);
    return node;
  }

  append(...nodes) {
    nodes.forEach((n) => this.appendChild(n));
  }

  replaceChildren(...nodes) {
    this.children = [...nodes];
  }

  attachShadow({ mode }) {
    this.shadowRoot = new FakeNode('#shadow-root');
    this.shadowMode = mode;
    return this.shadowRoot;
  }

  addEventListener(type, handler) {
    (this.handlers[type] ??= []).push(handler);
  }

  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }

  getAttribute(name) {
    return name in this.attrs ? this.attrs[name] : null;
  }

  scrollIntoView() {
    this.scrolled++;
  }

  focus() {}

  fire(type, event = {}) {
    return Promise.all((this.handlers[type] || []).map((h) => h({ key: '', preventDefault() {}, ...event })));
  }
}

// All descendants (depth-first) carrying a class.
function all(node, cls, out = []) {
  for (const c of node.children) {
    if (c.classes.has(cls)) out.push(c);
    all(c, cls, out);
  }
  return out;
}
const one = (node, cls) => all(node, cls)[0];

// Everything below a node, as text.
function textOf(node) {
  return node.textContent + node.children.map(textOf).join('');
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

const MS = [
  { id: 1, language: 'ms', question: 'Bagaimana tetapkan semula kata laluan?', answer: 'Klik Lupa kata laluan. Lihat https://example.com/help untuk butiran.', slug: 'tetap-semula', category: { id: 10, name: 'Akaun' }, document: { uuid: 'doc-uuid-1', name: 'Panduan.pdf', size: 1234 } },
  { id: 2, language: 'ms', question: 'Bila waktu operasi?', answer: 'Isnin hingga Jumaat.', slug: 'waktu', category: { id: 11, name: 'Am' }, document: null },
  { id: 3, language: 'ms', question: 'Boleh tukar kata laluan akaun?', answer: 'Ya, dalam tetapan.', slug: 'tukar%20laluan', category: { id: 10, name: 'Akaun' }, document: null },
  { id: 4, language: 'ms', question: 'Soalan tanpa kategori', answer: '<img src=x onerror=alert(1)> javascript:alert(1)', slug: 'tanpa', category: null, document: null },
];
const EN = [
  { id: 5, language: 'en', question: 'Is it free?', answer: 'Yes.', slug: 'free', category: null, document: null },
];

function makeEnv({ attrs = {}, inline = true, hash = '', articles = { ms: MS, en: EN }, status = 200, nonJson = false, networkDown = false, withTarget = true, tdechat = undefined } = {}) {
  const body = new FakeNode('body');
  const windowNode = new FakeNode('window');
  const target = new FakeNode('div');
  const warnings = [];
  const fetches = [];
  const opened = [];

  const dataset = { inbox: 'support', ...attrs };
  const sandbox = {
    console: { warn: (...a) => warnings.push(a.join(' ')), log() {}, error: (...a) => warnings.push('ERROR ' + a.join(' ')) },
    document: {
      currentScript: { dataset, src: 'http://kb.example:8010/kb.js' },
      readyState: 'complete',
      createElement: (tag) => new FakeNode(tag),
      createTextNode: (text) => {
        const node = new FakeNode('#text');
        node.textContent = text;
        return node;
      },
      querySelector: (sel) => (withTarget && inline && sel === (dataset.target || '[data-tdechat-kb]') ? target : null),
      addEventListener() {},
      body,
    },
    location: { hash },
    window: windowNode,
    fetch: async (url) => {
      fetches.push(String(url));
      if (networkDown) throw new Error('network down');
      const lang = (String(url).match(/language=([a-z]+)/) || [])[1];
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => {
          if (nonJson) throw new SyntaxError('Unexpected token <');
          return { data: articles[lang] || [] };
        },
      };
    },
    URL,
    JSON,
    Promise,
    encodeURIComponent,
    decodeURIComponent,
  };
  windowNode.open = (...args) => opened.push(args);
  sandbox.window.open = windowNode.open;
  if (tdechat) sandbox.window.TDEChat = tdechat;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  const run = () => vm.runInContext(source, sandbox, { filename: 'kb.js' });
  return { sandbox, body, windowNode, target, warnings, fetches, opened, run, dataset };
}

// Pull the interesting nodes out of a shadow root.
function ui(root) {
  return {
    root,
    panel: one(root, 'tdkb-panel'),
    launcher: one(root, 'tdkb-launcher'),
    title: one(root, 'tdkb-title'),
    tabs: all(root, 'tdkb-tab'),
    search: one(root, 'tdkb-search'),
    chips: () => all(root, 'tdkb-chip'),
    items: () => all(root, 'tdkb-item'),
    questions: () => all(root, 'tdkb-q'),
    help: one(root, 'tdkb-help'),
    unavailable: () => all(root, 'tdkb-empty'),
    style: root.children.find((c) => c.tag === 'style'),
  };
}

const qText = (item) => one(item, 'tdkb-q-text').textContent;
const questionTexts = (u) => u.items().map(qText);

// ---------- scenario 1: inline mode ----------
{
  const env = makeEnv();
  env.run();
  await settle();
  check(env.target.shadowRoot && env.target.shadowMode === 'open', 'renders inline into the data-tdechat-kb target via an open shadow root');
  check(env.target.children.length === 0, 'nothing is rendered in the host light DOM (shadow-only)');
  check(env.body.children.length === 0, 'inline mode adds nothing to the body');
  const u = ui(env.target.shadowRoot);
  check(u.style && u.style.textContent.includes('.tdkb-'), 'styles live inside the shadow root');
  check(/:host\{all:initial;display:block\}/.test(u.style.textContent), 'shadow stylesheet resets inherited host CSS with :host{all:initial}');
  check(env.fetches.length === 1 && env.fetches[0] === 'http://kb.example:8010/api/v1/public/inboxes/support/kb-articles?language=ms', 'api defaults to the script origin and starts in ms');
  check(u.title.textContent === 'Pusat Bantuan', 'header title copy (ms)');
  check(u.items().length === 4, 'renders every article');
  check(u.search.attrs['aria-label'] === 'Cari jawapan…' && u.search.placeholder === 'Cari jawapan…', 'search input has aria-label and placeholder from the copy');
  check(u.help === undefined || u.help.hidden === true, 'help button hidden with no chat widget and no chat url');
}

// ---------- scenario 2: launcher mode ----------
{
  const env = makeEnv({ attrs: { mode: 'launcher' }, inline: false });
  env.run();
  await settle();
  check(env.body.children.length === 1, 'launcher mode appends one container to the body');
  const host = env.body.children[0];
  check(host.shadowMode === 'open' && /position:\s*fixed/.test(host.style.cssText || ''), 'launcher container is fixed-position with an open shadow root');
  const u = ui(host.shadowRoot);
  check(u.launcher.attrs['aria-label'] === 'Pusat Bantuan' && u.launcher.attrs['aria-expanded'] === 'false', 'launcher button has aria-label and aria-expanded=false');
  check(!u.panel.classes.has('open'), 'panel starts closed');
  await u.launcher.fire('click');
  check(u.panel.classes.has('open') && u.launcher.attrs['aria-expanded'] === 'true', 'launcher click opens the panel');
  await u.launcher.fire('click');
  check(!u.panel.classes.has('open') && u.launcher.attrs['aria-expanded'] === 'false', 'second click closes it');
}

// ---------- scenario 3: search and chips combine ----------
{
  const env = makeEnv();
  env.run();
  await settle();
  const u = ui(env.target.shadowRoot);
  check(u.chips().map((c) => c.textContent).join('|') === 'Semua|Akaun|Am', 'chips: All plus one per category in API order');
  check(u.chips()[0].attrs['aria-pressed'] === 'true' && u.chips()[1].attrs['aria-pressed'] === 'false', 'chips expose aria-pressed');

  u.search.value = 'kata laluan';
  await u.search.fire('input');
  check(questionTexts(u).length === 2, 'search matches question and answer text, case-insensitively');

  await u.chips()[1].fire('click'); // Akaun
  check(u.chips()[1].attrs['aria-pressed'] === 'true' && u.chips()[0].attrs['aria-pressed'] === 'false', 'clicking a chip moves aria-pressed');
  check(questionTexts(u).length === 2, 'chip + search both narrow the list');

  u.search.value = 'waktu operasi';
  await u.search.fire('input');
  check(u.items().length === 0 && textOf(u.root).includes('Tiada jawapan sepadan.'), 'a chip and search with no overlap shows the no-match text');

  await u.chips()[2].fire('click'); // Am
  check(questionTexts(u).join('|') === 'Bila waktu operasi?', 'switching chip re-applies the same search');
}

// ---------- scenario 4: language tab refetches once and caches ----------
{
  const env = makeEnv();
  env.run();
  await settle();
  const u = ui(env.target.shadowRoot);
  u.search.value = 'kata';
  await u.search.fire('input');
  await u.chips()[1].fire('click');
  check(u.tabs.length === 2 && u.tabs[0].attrs['aria-pressed'] === 'true', 'MS and EN tabs, MS pressed');

  await u.tabs[1].fire('click');
  await settle();
  check(env.fetches.length === 2 && env.fetches[1].endsWith('language=en'), 'switching to EN fetches ms then en');
  check(questionTexts(u).join('|') === 'Is it free?', 'EN list renders');
  check(u.title.textContent === 'Help Center' && u.search.placeholder === 'Search answers…', 'copy switches to EN');
  check(u.search.value === '', 'search is cleared on language switch');

  await u.tabs[0].fire('click');
  await settle();
  check(env.fetches.length === 2, 'switching back uses the cache (no refetch)');
  check(u.items().length === 4 && u.chips()[0].attrs['aria-pressed'] === 'true', 'back on MS: full list, chip reset to All');
}

// ---------- scenario 4b: stale language switch is dropped ----------
{
  const env = makeEnv();
  let release;
  const gate = new Promise((r) => (release = r));
  const realFetch = env.sandbox.fetch;
  env.sandbox.fetch = async (url) => {
    if (String(url).endsWith('language=en')) await gate;
    return realFetch(url);
  };
  env.run();
  await settle();
  const u = ui(env.target.shadowRoot);
  const held = u.tabs[1].fire('click'); // en, held
  await u.tabs[0].fire('click'); // back to ms (cached) while en is in flight
  release();
  await held;
  await settle();
  check(u.tabs[0].attrs['aria-pressed'] === 'true' && u.items().length === 4, 'a slow earlier switch does not overwrite the newer language');
}

// ---------- scenario 5: documents, links, no markup injection ----------
{
  const env = makeEnv();
  env.run();
  await settle();
  const u = ui(env.target.shadowRoot);
  const first = u.items()[0];
  const docLink = all(first, 'tdkb-doc')[0].children[0];
  check(docLink.tag === 'a' && docLink.href === 'http://kb.example:8010/api/v1/public/kb-documents/doc-uuid-1', 'document link points at public kb-documents/{uuid}');
  check(docLink.textContent === 'Panduan.pdf' && docLink.target === '_blank' && docLink.rel === 'noopener noreferrer', 'document link text is the file name, new tab, noopener');
  check(all(u.items()[1], 'tdkb-doc').length === 0, 'no document row when the article has none');

  const links = all(first, 'tdkb-a')[0].children.filter((c) => c.tag === 'a' && c !== docLink && !c.classes.has('tdkb-doc'));
  const answerLink = links.find((l) => l.href === 'https://example.com/help');
  check(answerLink && answerLink.target === '_blank' && answerLink.rel === 'noopener noreferrer', 'http(s) URLs in answers become safe links');

  const evil = all(u.items()[3], 'tdkb-a')[0];
  check(evil.children.every((c) => c.tag !== 'a' && c.tag !== 'img'), 'markup and javascript: in an answer stay inert text');
  check(textOf(evil).includes('<img src=x onerror=alert(1)>'), 'answer text is kept verbatim as text');

  const q = u.questions()[0];
  check(q.attrs['aria-expanded'] === 'false', 'question button starts aria-expanded=false');
  await q.fire('click');
  check(q.attrs['aria-expanded'] === 'true' && first.classes.has('open'), 'clicking expands the answer');
  await q.fire('click');
  check(q.attrs['aria-expanded'] === 'false' && !first.classes.has('open'), 'clicking again collapses it');
}

// ---------- scenario 6: help button ----------
{
  // TDEChat present at click time (loaded after kb.js), beats data-chat-url.
  const env = makeEnv({ attrs: { chatUrl: 'https://chat.example.com/start' } });
  env.run();
  await settle();
  const u = ui(env.target.shadowRoot);
  check(u.help.hidden === false, 'help button visible when data-chat-url is a valid http(s) url');
  let called = 0;
  env.sandbox.window.TDEChat = { open: () => called++ };
  await u.help.fire('click');
  check(called === 1 && env.opened.length === 0, 'help calls TDEChat.open (checked at click time) in preference to the url');
  delete env.sandbox.window.TDEChat;
  await u.help.fire('click');
  check(env.opened.length === 1 && env.opened[0][0] === 'https://chat.example.com/start' && env.opened[0][1] === '_blank' && env.opened[0][2] === 'noopener', 'otherwise help opens data-chat-url in a new noopener tab');
  check(textOf(u.help) === 'Masih perlukan bantuan? Berbual dengan kami', 'help copy (ms)');
}
{
  const env = makeEnv({ tdechat: { open() {} } });
  env.run();
  await settle();
  check(ui(env.target.shadowRoot).help.hidden === false, 'help visible when TDEChat.open exists and no chat url');
}
{
  const env = makeEnv({ attrs: { chatUrl: 'javascript:alert(1)' } });
  env.run();
  await settle();
  const u = ui(env.target.shadowRoot);
  check(u.help.hidden === true, 'non-http(s) data-chat-url is ignored: help stays hidden');
  await u.help.fire('click');
  check(env.opened.length === 0, 'a javascript: chat url is never opened');
  env.sandbox.window.TDEChat = { open() {} };
  await u.tabs[1].fire('click'); // re-render re-checks visibility
  await settle();
  check(u.help.hidden === false, 'visibility is re-checked on render when the chat widget appears later');
}
{
  // widget.js loads after kb.js (and after window load): tdechat:ready must reveal the help button.
  const env = makeEnv();
  env.run();
  await settle();
  const u = ui(env.target.shadowRoot);
  check(u.help.hidden === true, 'inline, no chat url, no chat widget yet: help hidden');
  env.sandbox.window.TDEChat = { open() {} };
  await env.windowNode.fire('tdechat:ready');
  check(u.help.hidden === false, 'tdechat:ready reveals the help button without a re-render');
}
{
  const env = makeEnv({ attrs: { mode: 'launcher', chatUrl: 'ftp://x.example/' }, inline: false });
  env.run();
  await settle();
  const u = ui(env.body.children[0].shadowRoot);
  check(u.help.hidden === true, 'ftp chat url ignored in launcher mode too');
  env.sandbox.window.TDEChat = { open() {} };
  await u.launcher.fire('click');
  check(u.help.hidden === false, 'visibility is re-checked when the panel opens');
}

// ---------- scenario 7: shadow isolation ----------
{
  const env = makeEnv();
  env.run();
  await settle();
  const u = ui(env.target.shadowRoot);
  check(!!env.target.shadowRoot && env.target.children.length === 0, 'host page CSS cannot reach the accordion: everything is inside the shadow root');
  check(/\[hidden\]/.test(u.style.textContent), 'shadow styles enforce [hidden]');
}

// ---------- scenario 8: failures show one unavailable line ----------
for (const [label, opts] of [
  ['404 inbox', { status: 404 }],
  ['network error', { networkDown: true }],
  ['non-JSON response', { nonJson: true }],
  ['empty list', { articles: { ms: [], en: [] } }],
]) {
  const env = makeEnv(opts);
  env.run();
  await settle();
  const u = ui(env.target.shadowRoot);
  const lines = u.unavailable();
  check(lines.length === 1 && lines[0].textContent === 'Artikel bantuan tidak tersedia buat masa ini.', label + ' shows the single unavailable line (ms)');
  check(u.items().length === 0 && env.warnings.every((w) => !w.startsWith('ERROR')), label + ': nothing thrown, no articles');
}
{
  const env = makeEnv({ status: 404, attrs: { language: 'en' } });
  env.run();
  await settle();
  check(ui(env.target.shadowRoot).unavailable()[0].textContent === 'Help articles are unavailable right now.', 'unavailable line in EN');
}

// ---------- scenario 9: missing target / bad setup ----------
{
  const env = makeEnv({ withTarget: false });
  env.run();
  await settle();
  check(env.warnings.length === 1 && env.body.children.length === 0 && env.fetches.length === 0, 'missing inline target: one console.warn, nothing rendered or fetched');
}
{
  const env = makeEnv({ attrs: { target: '###bad[' } });
  env.sandbox.document.querySelector = () => { throw new Error('SyntaxError: invalid selector'); };
  let threw = false;
  try { env.run(); await settle(); } catch (e) { threw = true; }
  check(!threw && env.warnings.length === 1, 'an invalid data-target selector warns instead of throwing');
}
{
  const env = makeEnv();
  env.sandbox.document.currentScript = null;
  let threw = false;
  try { env.run(); await settle(); } catch (e) { threw = true; }
  check(!threw && env.warnings.length === 1, 'no currentScript: warns once, never throws');
}
{
  const env = makeEnv();
  env.sandbox.document.createElement = () => { throw new Error('boom'); };
  let threw = false;
  try { env.run(); await settle(); } catch (e) { threw = true; }
  check(!threw && env.warnings.length >= 1, 'an init failure is caught and surfaced via console.warn only');
}

// ---------- scenario 10: data-accent ----------
{
  for (const [accent, expected] of [
    ['#0d366b', '#0d366b'],
    ['rgb(13, 54, 107)', 'rgb(13, 54, 107)'],
    ['hsl(210 80% 40%)', 'hsl(210 80% 40%)'],
    ['red', undefined],
    ['#fff; background:url(//evil)', undefined],
    ['rgb(0,0,0); } body{display:none', undefined],
    ['url(javascript:1)', undefined],
    ['#12', undefined],
  ]) {
    const env = makeEnv({ attrs: { accent } });
    env.run();
    await settle();
    const u = ui(env.target.shadowRoot);
    const holder = [u.root, ...u.root.children].find((n) => n.style.props['--tdkb-accent'] !== undefined);
    check((holder ? holder.style.props['--tdkb-accent'] : undefined) === expected, `data-accent ${JSON.stringify(accent)} ${expected ? 'applied' : 'ignored'}`);
  }
}

// ---------- scenario 11: deep link ----------
{
  const env = makeEnv({ hash: '#kb-waktu' });
  env.run();
  await settle();
  const u = ui(env.target.shadowRoot);
  const target = u.items()[1];
  check(target.classes.has('open') && one(target, 'tdkb-q').attrs['aria-expanded'] === 'true', '#kb-<slug> opens that article');
  check(target.scrolled >= 1, 'and scrolls it into view');
  check(!u.items()[0].classes.has('open'), 'other articles stay closed');
}
{
  // percent-encoded slug, compared as strings (never as a selector)
  const env = makeEnv({ hash: '#kb-tukar%2520laluan' }); // slug literal is "tukar%20laluan"
  env.run();
  await settle();
  check(ui(env.target.shadowRoot).items()[2].classes.has('open'), 'the hash is decodeURIComponent-ed and compared as a string');
}
{
  const env = makeEnv({ hash: '#kb-%E0%A4%A' }); // malformed escape
  env.run();
  await settle();
  const u = ui(env.target.shadowRoot);
  check(u.items().length === 4 && u.items().every((i) => !i.classes.has('open')) && env.warnings.length === 0, 'a malformed escape in the hash is ignored without throwing');
}
{
  const env = makeEnv({ hash: '#kb-"]),x[(' });
  env.run();
  await settle();
  check(ui(env.target.shadowRoot).items().every((i) => !i.classes.has('open')), 'selector-looking slugs match nothing and do nothing');
}
{
  // hashchange, with search/chip filters hiding the target, and launcher mode
  const env = makeEnv({ attrs: { mode: 'launcher' }, inline: false });
  env.run();
  await settle();
  const u = ui(env.body.children[0].shadowRoot);
  check(!u.panel.classes.has('open'), 'launcher stays closed without a matching hash');
  u.search.value = 'zzz';
  await u.search.fire('input');
  env.sandbox.location.hash = '#kb-tetap-semula';
  await env.windowNode.fire('hashchange');
  await settle();
  check(u.panel.classes.has('open') && u.launcher.attrs['aria-expanded'] === 'true', 'hashchange opens the launcher panel first');
  check(u.search.value === '' && u.items()[0].classes.has('open') && u.items()[0].scrolled >= 1, 'filters are cleared so the article is visible, opened and scrolled to');
  env.sandbox.location.hash = '#kb-nope'; // unknown slug
  await env.windowNode.fire('hashchange');
  await settle();
  check(u.panel.classes.has('open'), 'unknown slug leaves the panel as it was');
}

// ---------- scenario 12: launcher position; sits beside the chat bubble ----------
{
  const css = (host, prop) => Number((new RegExp('(?:^|;)' + prop + ':\\s*(\\d+)px').exec(host.style.cssText) || [])[1]);
  const launcher = (attrs, tdechat) => makeEnv({ attrs: { mode: 'launcher', ...attrs }, inline: false, tdechat });
  {
    const env = launcher({ position: 'left' }, { open() {} });
    env.run();
    await settle();
    const host = env.body.children[0];
    check(/left:\s*20px/.test(host.style.cssText) && !/right:/.test(host.style.cssText), 'data-position=left puts the launcher on the left');
    check(css(host, 'left') === 20 && css(host, 'bottom') === 20, 'left side needs no offset even with the chat widget present');
    check(ui(host.shadowRoot).panel.classes.has('tdkb-side-left'), 'the panel follows the launcher side');
  }
  {
    const env = launcher({}, { open() {} });
    env.run();
    await settle();
    const host = env.body.children[0];
    check(css(host, 'right') === 88 && css(host, 'bottom') === 20, 'TDEChat present at init: launcher sits beside the bubble (same bottom, 88px in)');
  }
  {
    const env = launcher({});
    env.run();
    await settle();
    const host = env.body.children[0];
    check(css(host, 'right') === 20 && css(host, 'bottom') === 20, 'without the chat widget the launcher stays at the corner');
    check(!ui(host.shadowRoot).panel.classes.has('tdkb-beside'), 'no beside class without the chat widget');
    env.sandbox.window.TDEChat = { open() {} };
    await env.windowNode.fire('load');
    check(css(host, 'right') === 88, 'TDEChat appearing before load is picked up on load');
  }
  {
    // widget.js injected after load: only tdechat:ready tells us.
    const env = launcher({});
    env.run();
    await settle();
    const host = env.body.children[0];
    await env.windowNode.fire('load');
    check(css(host, 'right') === 20, 'after load, still no chat widget');
    env.sandbox.window.TDEChat = { open() {} };
    await env.windowNode.fire('tdechat:ready');
    check(css(host, 'right') === 88 && css(host, 'bottom') === 20, 'tdechat:ready after load applies the layout without opening the panel');
    check(ui(host.shadowRoot).panel.classes.has('tdkb-beside') && /\.tdkb-side-right\.tdkb-beside\{right:-68px\}/.test(ui(host.shadowRoot).style.textContent), 'beside the bubble the panel is shifted right:-68px so it stays on-screen');
    check(!ui(host.shadowRoot).panel.classes.has('open'), 'the panel stayed closed');
  }
  {
    const env = launcher({});
    env.run();
    await settle();
    const host = env.body.children[0];
    env.sandbox.window.TDEChat = { open() {} };
    await ui(host.shadowRoot).launcher.fire('click');
    check(css(host, 'right') === 88, 'opening the panel re-applies the offset');
  }
}

console.log(failures === 0 ? '\nKB SMOKE: ALL PASS' : `\nKB SMOKE: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
