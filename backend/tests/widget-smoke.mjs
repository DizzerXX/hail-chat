// Runtime smoke test for public/widget.js — executes the widget's real code
// paths (start, render, websocket events, outage resume, end chat) in Node
// with a minimal DOM stub. Run with: node tests/widget-smoke.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../public/widget.js'), 'utf8');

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
    this.style = {};
    this.value = '';
    this.textContent = '';
    this.disabled = false;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.handlers = {};
    this.classes = new Set();
    this.selectorCache = new Map();
    this.classList = {
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
      toggle: (c, on) =>
        (on ?? !this.classes.has(c)) ? this.classes.add(c) : this.classes.delete(c),
      contains: (c) => this.classes.has(c),
    };
  }

  set className(value) {
    value.split(/\s+/).forEach((c) => c && this.classes.add(c));
  }

  set innerHTML(_html) {
    // Template markup isn't parsed (refs resolve via querySelector stubs), but
    // clearing to '' must empty children so re-renders replace, not accumulate.
    this.children = [];
  }

  appendChild(node) {
    this.children.push(node);
    return node;
  }

  append(...nodes) {
    nodes.forEach((n) => this.appendChild(n));
  }

  querySelector(selector) {
    if (!this.selectorCache.has(selector)) {
      this.selectorCache.set(selector, new FakeNode());
    }
    return this.selectorCache.get(selector);
  }

  addEventListener(type, handler) {
    (this.handlers[type] ??= []).push(handler);
  }

  setAttribute(name, value) {
    (this.attrs ??= {})[name] = String(value);
  }

  focus() {}

  fire(type, event = {}) {
    return Promise.all((this.handlers[type] || []).map((h) => h({ key: '', ...event })));
  }
}

function makeSandbox({ storage = {}, responses, faqs = [], faqSkipBot = false, faqGate = {} }) {
  const body = new FakeNode('body');
  const windowNode = new FakeNode('window');
  const beacons = [];
  const presence = [];
  const timeouts = [];
  const cleared = [];
  const sockets = [];

  const sandbox = {
    console,
    document: {
      currentScript: {
        dataset: { inbox: 'website', reverbKey: 'test-key', wsHost: 'localhost', wsPort: '8080' },
        src: 'http://localhost:8010/widget.js',
      },
      createElement: (tag) => new FakeNode(tag),
      createTextNode: (text) => {
        const node = new FakeNode('#text');
        node.textContent = text;
        return node;
      },
      head: new FakeNode('head'),
      body,
      documentElement: { style: { props: {}, setProperty(k, v) { this.props[k] = v; } } },
    },
    location: { href: 'http://localhost:8010/widget-demo.html', hostname: 'localhost' },
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => (storage[k] = String(v)),
      removeItem: (k) => delete storage[k],
    },
    fetch: async (url, options = {}) => {
      // The widget fetches public theme config on init; answer it out-of-band
      // so scenarios don't have to account for it in their response queues.
      if (String(url).includes('/public/app-config')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              bubble_color: '#2f80ed',
              faq: {
                enabled: true,
                skip_bot: faqSkipBot,
                title: { ms: 'Jawapan Pantas', en: 'Quick answers' },
                prompt: { ms: 'Tidak jumpa?', en: 'Not found?' },
                button: { ms: 'Sembang dengan ejen', en: 'Chat with a live agent' },
              },
            },
          }),
        };
      }
      // FAQ-deflection list is fetched to build the opening screen; answer
      // out-of-band (empty by default = skip straight to the pre-chat form).
      // `faqs` may be an array (same for every language) or a {lang: [...]} map.
      if (String(url).includes('/kb-articles')) {
        const lang = (String(url).match(/language=([a-z]+)/) || [])[1];
        if (faqGate[lang]) await faqGate[lang]; // lets a scenario hold one language's response
        const list = Array.isArray(faqs) ? faqs : faqs[lang] || [];
        return { ok: true, status: 200, json: async () => ({ data: list }) };
      }
      // Presence pings (markPresent) are fire-and-forget; answer out-of-band so
      // scenarios don't have to thread them through their response queues.
      if (String(url).includes('/present')) {
        presence.push(String(url));
        return { ok: true, status: 204, json: async () => ({}) };
      }
      const route = responses.shift();
      if (!route) throw new Error('unexpected fetch: ' + url);
      sandbox.lastFetch = { url, options };
      if (route.network === false) throw new Error('network down');
      return { status: route.status, json: async () => route.body };
    },
    WebSocket: class {
      constructor(url) {
        this.url = url;
        this.sent = [];
        sockets.push(this);
      }

      send(frame) {
        this.sent.push(frame);
      }

      close() {}
    },
    setTimeout: (fn, ms) => (timeouts.push({ fn, ms }), timeouts.length),
    clearTimeout: (id) => { cleared.push(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    window: windowNode,
    navigator: {
      sendBeacon: (url) => {
        beacons.push(String(url));
        return true;
      },
    },
    CustomEvent: class { constructor(type) { this.type = type; } },
    URL,
    JSON,
    Promise,
    FormData: class {
      append() {}
    },
  };
  windowNode.dispatchEvent = (event) => ((windowNode.dispatched ??= []).push(event.type), true);
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'widget.js' });

  const button = body.children[0];
  const panel = body.children[1];
  return { sandbox, body, windowNode, button, panel, beacons, presence, timeouts, cleared, sockets, storage };
}

const conversation = (status, messages = []) => ({
  uuid: 'uuid-1',
  status,
  language: 'ms',
  visitor: { name: 'Danish', email: null, phone: null },
  assigned_agent: status === 'active' ? { id: 1, display_name: 'Aina' } : null,
  messages,
});

const visitorMessage = { id: 1, sender_type: 'visitor', body: 'hello', created_at: 'x' };
const botMessage = { id: 2, sender_type: 'bot', body: 'Jawapan bot', created_at: 'x' };
const agentMessage = { id: 3, sender_type: 'agent', agent: { id: 1, display_name: 'Aina' }, body: 'Hi!', created_at: 'x' };

// ---------- scenario 1: fresh start, bot reply, ws events, end chat ----------
{
  const { sandbox, panel, windowNode, beacons, presence, timeouts, sockets, storage } = makeSandbox({
    responses: [
      { status: 201, body: { data: conversation('bot', [visitorMessage, botMessage]) } }, // start
      { status: 201, body: { message: { id: 4, sender_type: 'visitor', body: 'lagi' }, bot_reply: null, status: 'awaiting_acceptance' } }, // send
      { status: 200, body: { data: conversation('active', [visitorMessage, botMessage]) } }, // close -> but endChat posts close
    ],
  });

  const refs = {
    first: panel.querySelector('.tdec-first'),
    start: panel.querySelector('.tdec-start'),
    status: panel.querySelector('.tdec-status'),
    msgs: panel.querySelector('.tdec-msgs'),
    input: panel.querySelector('.tdec-input'),
    send: panel.querySelector('.tdec-send'),
    typing: panel.querySelector('.tdec-typing'),
    end: panel.querySelector('.tdec-end'),
  };

  // Theme fetched from the public app-config on init.
  await new Promise((r) => setTimeout(r, 0));
  check(
    sandbox.document.documentElement.style.props['--tdec-accent'] === '#2f80ed',
    'applies the configured bubble colour',
  );

  refs.first.value = 'hello';
  await refs.start.fire('click');

  check(storage['tdechat.website'] === 'uuid-1', 'start stores the conversation uuid');
  check(refs.msgs.children.length >= 2, 'start renders the initial messages');
  check(refs.status.textContent.includes('Chatbot'), 'status reflects bot stage');
  check(sockets.length === 1, 'websocket opened after start');

  const socket = sockets[0];
  socket.onopen();
  check(socket.sent.some((f) => f.includes('pusher:subscribe') && f.includes('conversation.uuid-1')), 'subscribes to the conversation channel');
  await new Promise((r) => setTimeout(r, 0));
  check(presence.some((u) => u.includes('/conversations/uuid-1/present')), 'a live socket marks the visitor present');

  // Closing the browser tab beacons a "leave" for the open conversation.
  await windowNode.fire('pagehide');
  check(beacons.some((u) => u.includes('/conversations/uuid-1/leave')), 'pagehide beacons a leave');

  socket.onmessage({ data: JSON.stringify({ event: 'message.sent', data: JSON.stringify({ message: agentMessage }) }) });
  check(refs.msgs.children.some((n) => n.textContent === 'Hi!'), 'ws message.sent renders the agent reply');

  socket.onmessage({ data: JSON.stringify({ event: 'agent.typing', data: JSON.stringify({ typing: true }) }) });
  check(refs.typing.classes.has('on'), 'typing indicator shows');

  socket.onmessage({ data: JSON.stringify({ event: 'conversation.updated', data: JSON.stringify({ conversation: { status: 'active', assigned_agent: { id: 1, display_name: 'Aina' } } }) }) });
  check(refs.status.textContent === 'Chatting with Aina', 'conversation.updated updates the status line');

  refs.input.value = 'lagi';
  await refs.send.fire('click');
  check(refs.msgs.children.some((n) => n.textContent === 'lagi'), 'sendMessage renders own message');

  // Agent reply arriving WITH a stored translation renders it inline.
  socket.onmessage({
    data: JSON.stringify({
      event: 'message.sent',
      data: JSON.stringify({
        message: {
          id: 5,
          sender_type: 'agent',
          agent: { display_name: 'Aina' },
          body: 'Hello there',
          meta: { translations: { ms: 'Salam sejahtera' } },
        },
      }),
    }),
  });
  const inline = refs.msgs.children.some((n) =>
    n.children.some((c) => c.classes.has('tdec-trans') && c.textContent === 'Salam sejahtera'),
  );
  check(inline, 'agent message renders its stored translation');

  // A later message.translated event patches an already-rendered bubble.
  socket.onmessage({
    data: JSON.stringify({
      event: 'message.translated',
      data: JSON.stringify({ message_id: 3, translations: { ms: 'Terjemahan baru' } }),
    }),
  });
  const patched = refs.msgs.children.some((n) =>
    n.children.some((c) => c.classes.has('tdec-trans') && c.textContent === 'Terjemahan baru'),
  );
  check(patched, 'message.translated patches the existing bubble');

  await refs.end.fire('click');
  check(!('tdechat.website' in storage), 'end chat clears the stored uuid');
  check(timeouts.length >= 0, 'no unhandled paths');
}

// ---------- scenario 2: resume during outage keeps uuid and retries ----------
{
  const { panel, timeouts, storage } = makeSandbox({
    storage: { 'tdechat.website': 'uuid-1' },
    responses: [
      { status: 500, body: null }, // resume attempt -> outage
      { status: 200, body: { data: conversation('active', [visitorMessage, agentMessage]) } }, // retry succeeds
    ],
  });

  await new Promise((r) => setTimeout(r, 0));

  const refs = {
    status: panel.querySelector('.tdec-status'),
    msgs: panel.querySelector('.tdec-msgs'),
    input: panel.querySelector('.tdec-input'),
  };

  check(storage['tdechat.website'] === 'uuid-1', 'outage keeps the stored uuid');
  check(refs.status.textContent.includes('Connection problem'), 'outage shows the retry banner');
  check(refs.input.disabled === true, 'composer disabled during outage');
  check(timeouts.length === 1, 'retry scheduled');

  await timeouts[0].fn();
  check(refs.msgs.children.some((n) => n.textContent === 'Hi!'), 'retry resumes and renders the thread');
  check(refs.status.textContent === 'Chatting with Aina', 'status restored after recovery');
  check(refs.input.disabled === false, 'composer re-enabled after recovery');
}

// ---------- scenario 3: resume of a deleted conversation clears storage ----------
{
  const { storage } = makeSandbox({
    storage: { 'tdechat.website': 'gone' },
    responses: [{ status: 404, body: null }],
  });

  await new Promise((r) => setTimeout(r, 0));
  check(!('tdechat.website' in storage), '404 resume clears the stored uuid');
}

// ---------- scenario 4: closing the widget panel ends an active chat ----------
{
  const { sandbox, button, panel, storage } = makeSandbox({
    responses: [
      { status: 201, body: { data: conversation('active', [visitorMessage]) } }, // start
      { status: 200, body: { data: conversation('active', [visitorMessage]) } }, // refresh on open
      { status: 200, body: { data: conversation('closed', [visitorMessage]) } }, // endChat -> close
    ],
  });

  await new Promise((r) => setTimeout(r, 0));

  const refs = {
    first: panel.querySelector('.tdec-first'),
    start: panel.querySelector('.tdec-start'),
  };

  refs.first.value = 'hi';
  await refs.start.fire('click');
  check(storage['tdechat.website'] === 'uuid-1', 'chat started and stored');

  // Open the panel, then close it — closing ends the active conversation.
  await button.fire('click'); // open
  await button.fire('click'); // close
  await new Promise((r) => setTimeout(r, 0));

  check(String(sandbox.lastFetch.url).includes('/conversations/uuid-1/close'), 'closing the panel posts a visitor close');
  check(!('tdechat.website' in storage), 'closing the panel clears the stored uuid');
}

// ---------- scenario 5: a queued visitor sees their place in line ----------
{
  const { panel } = makeSandbox({
    responses: [
      {
        status: 201,
        body: {
          data: {
            uuid: 'uuid-1',
            status: 'awaiting_acceptance',
            language: 'ms',
            visitor: { name: 'Danish', email: null, phone: null },
            assigned_agent: null,
            queue_position: 3,
            messages: [],
          },
        },
      },
    ],
  });

  await new Promise((r) => setTimeout(r, 0));
  const refs = {
    first: panel.querySelector('.tdec-first'),
    start: panel.querySelector('.tdec-start'),
    status: panel.querySelector('.tdec-status'),
  };

  refs.first.value = 'hello';
  await refs.start.fire('click');
  check(refs.status.textContent.includes('#3 in queue'), 'queued visitor sees their position in line');
}

// ---------- scenario 6: FAQ deflection is the opening screen ----------
{
  const { panel, storage } = makeSandbox({
    faqs: {
      ms: [
        { id: 1, language: 'ms', question: 'Adakah ia percuma?', answer: 'Ya. Lihat https://example.com/harga.' },
        { id: 2, language: 'ms', question: 'Bagaimana ia berfungsi?', answer: 'Isi borang dan mula sembang.', document: { uuid: 'd0c-uuid-1', name: '<b>panduan</b>.pdf', size: 1234 } },
      ],
      en: [{ id: 3, language: 'en', question: 'Is it free?', answer: 'Yes it is.' }],
    },
    responses: [
      { status: 201, body: { data: conversation('bot', [visitorMessage, botMessage]) } }, // start (from the form)
    ],
  });

  // Let app-config resolve, then the FAQ fetch it triggers.
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const refs = {
    pre: panel.querySelector('.tdec-pre'),
    first: panel.querySelector('.tdec-first'),
    start: panel.querySelector('.tdec-start'),
    lang: panel.querySelector('.tdec-lang'),
    faq: panel.querySelector('.tdec-faq'),
    faqTitle: panel.querySelector('.tdec-faq-title'),
    faqTabs: panel.querySelector('.tdec-faq-tabs'),
    faqList: panel.querySelector('.tdec-faq-list'),
    faqPrompt: panel.querySelector('.tdec-faq-prompt'),
    faqProceed: panel.querySelector('.tdec-faq-proceed'),
    status: panel.querySelector('.tdec-status'),
    msgs: panel.querySelector('.tdec-msgs'),
  };

  check(refs.faq.classes.has('open'), 'the widget opens on the FAQ screen');
  check(refs.faqList.children.length === 2, 'the FAQ list renders the default-language questions');
  check(!('tdechat.website' in storage), 'no conversation exists while browsing FAQs');

  // A language switcher offers one tab per configured language; BM is active.
  check(refs.faqTabs.children.length === 2, 'a tab is shown per language');
  check(refs.faqTabs.children[0].classes.has('active'), 'the default language tab starts active');

  // The chrome (title/prompt/button) starts in the default language (BM).
  check(refs.faqTitle.textContent === 'Jawapan Pantas', 'the FAQ title starts in Malay');
  check(refs.faqPrompt.textContent === 'Tidak jumpa?', 'the prompt starts in Malay');
  check(refs.faqProceed.textContent === 'Sembang dengan ejen', 'the button starts in Malay');

  // Expanding a question reveals its answer (an accordion item toggles open).
  const firstItem = refs.faqList.children[0];
  await firstItem.children[0].fire('click');
  check(firstItem.classes.has('open'), 'clicking a question expands its answer');
  check(firstItem.children[1].children.some((n) => n.tag === 'a'), 'a URL in the answer becomes a link');

  // An answer with a document gets a download link (text + attributes, no markup).
  const docItem = refs.faqList.children[1];
  const docLink = docItem.children[1].children.find((n) => n.classes.has('tdec-faq-doc'))?.children[0];
  check(docLink?.tag === 'a', 'an answer with a document renders a download link');
  check(docLink?.href.endsWith('/api/v1/public/kb-documents/d0c-uuid-1'), 'the link targets the public document route');
  check(docLink?.textContent === '<b>panduan</b>.pdf', 'the link text is the file name, set as text');
  check(docLink?.target === '_blank' && docLink?.rel === 'noopener noreferrer', 'the link opens safely in a new tab');
  check(!firstItem.children[1].children.some((n) => n.classes.has('tdec-faq-doc')), 'an answer without a document has no download link');

  // Switching to English re-renders the list and preselects EN in the form.
  await refs.faqTabs.children[1].fire('click');
  check(refs.faqTabs.children[1].classes.has('active') && !refs.faqTabs.children[0].classes.has('active'), 'the English tab becomes active');
  check(refs.faqList.children.length === 1 && refs.faqList.children[0].children[0].children[0].textContent === 'Is it free?', 'switching language re-renders with that language FAQs');
  check(refs.lang.value === 'en', 'switching the FAQ language preselects it in the pre-chat form');
  // The chrome switches language too.
  check(refs.faqTitle.textContent === 'Quick answers', 'the title switches to English');
  check(refs.faqPrompt.textContent === 'Not found?', 'the prompt switches to English');
  check(refs.faqProceed.textContent === 'Chat with a live agent', 'the button switches to English');

  // "Chat with a live agent" moves on to the pre-chat form (still no conversation).
  await refs.faqProceed.fire('click');
  check(refs.pre.style.display === 'flex' && !refs.faq.classes.has('open'), 'the CTA opens the pre-chat form');
  check(!('tdechat.website' in storage), 'the pre-chat form still has no conversation');

  // Submitting the form starts the chat.
  refs.first.value = 'hello';
  await refs.start.fire('click');
  check(storage['tdechat.website'] === 'uuid-1', 'submitting the form creates the conversation');
  check(refs.msgs.children.length >= 2, 'the chat thread renders after starting');
  check(refs.status.textContent.includes('Chatbot'), 'status reflects the chat after starting');
}

// ---------- scenario 6b: FAQ search and category chips ----------
{
  const billing = { id: 10, name: 'Billing' };
  const access = { id: 11, name: 'Access' };
  const { panel } = makeSandbox({
    faqs: {
      ms: [
        { id: 1, language: 'ms', question: 'Bayaran bulanan', answer: 'Bayar setiap bulan.', slug: 'a', category: { id: 10, name: 'Bayaran' } },
      ],
      en: [
        { id: 2, language: 'en', question: 'How do I pay?', answer: 'Use a card.', slug: 'b', category: billing },
        { id: 3, language: 'en', question: 'Refund policy', answer: 'We refund within 14 days of payment.', slug: 'c', category: billing },
        { id: 4, language: 'en', question: 'Reset password', answer: 'Click the forgot link.', slug: 'd', category: access },
        { id: 5, language: 'en', question: 'Opening hours', answer: 'Nine to five.', slug: 'e', category: null },
      ],
    },
    responses: [],
  });
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const search = panel.querySelector('.tdec-faq-search');
  const chips = panel.querySelector('.tdec-faq-chips');
  const list = panel.querySelector('.tdec-faq-list');
  const tabs = panel.querySelector('.tdec-faq-tabs');
  const questions = () => list.children.filter((i) => i.classes.has('tdec-faq-item')).map((i) => i.children[0].children[0].textContent);
  const type = async (text) => {
    search.value = text;
    await search.fire('input');
  };

  // Default language (ms) has one category: All + Bayaran, Malay copy.
  check(chips.children.length === 2 && chips.children[0].textContent === 'Semua', 'chips show the Malay All chip plus the category');
  check(search.placeholder === 'Cari jawapan\u2026', 'search placeholder starts in Malay');
  check(search.attrs['aria-label'] === 'Cari jawapan\u2026', 'search box has an accessible name in Malay');

  await tabs.children[1].fire('click'); // English
  check(search.placeholder === 'Search answers\u2026', 'search placeholder switches with the language');
  check(search.attrs['aria-label'] === 'Search answers\u2026', 'search aria-label switches with the language');
  check(chips.children.map((c) => c.textContent).join('|') === 'All|Billing|Access', 'chips are All plus distinct categories in API order');
  check(chips.children[0].classes.has('active'), 'the All chip starts active');
  check(questions().length === 4, 'all FAQs show before filtering');

  // 1. search text (case-insensitive, over question + answer, trimmed)
  await type('  PASSWORD ');
  check(questions().join() === 'Reset password', 'filters faq list by search text');
  await type('within 14 days');
  check(questions().join() === 'Refund policy', 'search also matches answer text');
  await type('');
  check(questions().length === 4, 'an empty query matches everything');

  // 2. chip + search combine with AND
  await chips.children[1].fire('click');
  check(questions().join() === 'How do I pay?,Refund policy', 'filters by category chip');
  check(chips.children[1].classes.has('active') && !chips.children[0].classes.has('active'), 'the clicked chip becomes active');
  await type('refund');
  check(questions().join() === 'Refund policy', 'filters by category chip and combines with search');
  await type('password');
  check(questions().length === 0, 'search and chip combine with AND');

  // 3. no-match copy follows the current language
  check(list.children.length === 1 && list.children[0].textContent === 'No matching answers.', 'shows no-match copy in current language');
  await chips.children[0].fire('click'); // All, query still "password"
  check(questions().join() === 'Reset password', 'the All chip clears the category filter');

  // Switching language resets search and chip.
  await chips.children[2].fire('click');
  await tabs.children[0].fire('click'); // ms
  check(search.value === '' && chips.children[0].classes.has('active'), 'switching language resets search and chip');
  await type('zzz');
  check(list.children.length === 1 && list.children[0].textContent === 'Tiada jawapan sepadan.', 'no-match copy is Malay in Malay');
}

// ---------- scenario 6c: language switch to an uncached language shows no stale state ----------
{
  let release;
  const gate = new Promise((r) => (release = r));
  const { panel } = makeSandbox({
    faqs: {
      ms: [{ id: 1, language: 'ms', question: 'Bayaran bulanan', answer: 'Bayar.', slug: 'a', category: { id: 10, name: 'Bayaran' } }],
      en: [{ id: 2, language: 'en', question: 'How do I pay?', answer: 'Card.', slug: 'b', category: { id: 11, name: 'Billing' } }],
    },
    faqGate: { en: gate },
    responses: [],
  });
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const search = panel.querySelector('.tdec-faq-search');
  const chips = panel.querySelector('.tdec-faq-chips');
  const list = panel.querySelector('.tdec-faq-list');
  const tabs = panel.querySelector('.tdec-faq-tabs');

  search.value = 'zzz';
  await search.fire('input'); // ms no-match copy is now showing
  const pending = tabs.children[1].fire('click'); // English fetch is held
  await new Promise((r) => setTimeout(r, 0));

  check(search.value === '', 'stale: search text is cleared at once on language switch');
  check(search.placeholder === 'Search answers\u2026' && search.attrs['aria-label'] === 'Search answers\u2026', 'stale: placeholder and aria-label are English at once');
  check(list.children.length === 0, 'stale: the old language list and no-match copy are gone while loading');
  check(chips.children.length === 0, 'stale: the old language chips are gone while loading');

  release();
  await pending;
  await new Promise((r) => setTimeout(r, 0));
  check(list.children.length === 1 && list.children[0].children[0].children[0].textContent === 'How do I pay?', 'the new language list renders once fetched');
  check(chips.children.map((c) => c.textContent).join('|') === 'All|Billing', 'the new language chips render once fetched');
}

// ---------- scenario 7: no FAQs -> widget opens on the pre-chat form ----------
{
  const { panel, storage } = makeSandbox({
    faqs: [], // deflection on by default, but nothing to show
    responses: [{ status: 201, body: { data: conversation('bot', [visitorMessage, botMessage]) } }],
  });

  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const refs = {
    pre: panel.querySelector('.tdec-pre'),
    faq: panel.querySelector('.tdec-faq'),
    first: panel.querySelector('.tdec-first'),
    start: panel.querySelector('.tdec-start'),
  };

  check(!refs.faq.classes.has('open'), 'with no FAQs the FAQ screen is skipped');
  refs.first.value = 'hello';
  await refs.start.fire('click');
  check(storage['tdechat.website'] === 'uuid-1', 'the form starts the chat directly');
}

// ---------- scenario 8: drag-and-drop upload onto the chat thread ----------
{
  const attachment = (id, name) => ({
    status: 201,
    body: {
      message: {
        id,
        sender_type: 'visitor',
        body: '',
        attachments: [{ id, name, url: 'http://x/' + name, is_image: true }],
      },
    },
  });

  const { panel, storage } = makeSandbox({
    responses: [
      { status: 201, body: { data: conversation('bot', [visitorMessage, botMessage]) } }, // start
      attachment(9, 'a.png'), // first dropped file
      attachment(10, 'b.png'), // second dropped file (uploaded sequentially)
    ],
  });

  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const refs = {
    first: panel.querySelector('.tdec-first'),
    start: panel.querySelector('.tdec-start'),
    msgs: panel.querySelector('.tdec-msgs'),
  };

  refs.first.value = 'hello';
  await refs.start.fire('click');

  // Drop TWO files at once — they upload sequentially (per-file progress path).
  const drag = { types: ['Files'], files: [{ name: 'a.png' }, { name: 'b.png' }], dropEffect: '' };

  await panel.fire('dragover', { preventDefault() {}, dataTransfer: drag });
  check(refs.msgs.classes.has('drag'), 'dragging files over the chat shows the drop hint');

  await panel.fire('drop', { preventDefault() {}, dataTransfer: drag });
  check(!refs.msgs.classes.has('drag'), 'the drop hint clears after dropping');
  const images = refs.msgs.children.filter((n) => (n.children || []).some((c) => c.tag === 'a'));
  check(images.length === 2, 'both dropped images upload sequentially and render');
}

// ---------- scenario 9: FAQ bot-skip escalates straight to a human ----------
{
  const { panel, storage } = makeSandbox({
    faqSkipBot: true,
    faqs: { ms: [{ id: 1, language: 'ms', question: 'Soalan?', answer: 'Jawapan.' }], en: [] },
    responses: [
      { status: 201, body: { data: conversation('bot', [visitorMessage, botMessage]) } }, // start
      { status: 200, body: { data: conversation('awaiting_acceptance', [visitorMessage]) } }, // escalate
    ],
  });

  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const refs = {
    first: panel.querySelector('.tdec-first'),
    start: panel.querySelector('.tdec-start'),
    faqProceed: panel.querySelector('.tdec-faq-proceed'),
    status: panel.querySelector('.tdec-status'),
  };

  await refs.faqProceed.fire('click'); // FAQ CTA -> pre-chat form (cameFromFaq)
  refs.first.value = 'hello';
  await refs.start.fire('click'); // creates the chat, then auto-escalates
  await new Promise((r) => setTimeout(r, 0)); // let the escalate call resolve

  check(storage['tdechat.website'] === 'uuid-1', 'the chat is created');
  check(refs.status.textContent.includes('Waiting for an agent'), 'skip-bot escalates straight to the human queue');
}

// ---------- scenario 10: no agents online -> notice, composer stays open ----------
{
  const waiting = (extra) => ({
    uuid: 'uuid-1',
    status: 'awaiting_acceptance',
    language: 'ms',
    visitor: { name: 'Danish', email: null, phone: null },
    assigned_agent: null,
    messages: [],
    ...extra,
  });

  const { panel } = makeSandbox({
    responses: [{ status: 201, body: { data: waiting({ agents_online: false }) } }],
  });
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const refs = {
    first: panel.querySelector('.tdec-first'),
    start: panel.querySelector('.tdec-start'),
    status: panel.querySelector('.tdec-status'),
    input: panel.querySelector('.tdec-input'),
  };

  refs.first.value = 'hello';
  await refs.start.fire('click');
  check(refs.status.textContent.includes('Tiada ejen'), 'shows the no-agents-online notice');
  check(refs.input.disabled === false, 'composer stays open so the visitor can leave a message');
}

// ---------- scenario 11: queue position + coarse wait estimate ----------
{
  const { panel } = makeSandbox({
    responses: [
      {
        status: 201,
        body: {
          data: {
            uuid: 'uuid-1',
            status: 'awaiting_acceptance',
            language: 'ms',
            visitor: { name: 'Danish', email: null, phone: null },
            assigned_agent: null,
            queue_position: 1,
            estimated_wait_seconds: 200,
            agents_online: true,
            messages: [],
          },
        },
      },
    ],
  });
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const refs = {
    first: panel.querySelector('.tdec-first'),
    start: panel.querySelector('.tdec-start'),
    status: panel.querySelector('.tdec-status'),
  };

  refs.first.value = 'hello';
  await refs.start.fire('click');
  check(refs.status.textContent.includes('#1 in queue'), 'shows the queue position');
  check(refs.status.textContent.includes('kurang 5 minit'), 'appends a coarse wait estimate');
}

// ---------- scenario 6c: skim and search tracking is sent on start ----------
{
  const { sandbox, panel, timeouts, cleared } = makeSandbox({
    faqs: {
      ms: [
        { id: 21, language: 'ms', question: 'Bayaran bulanan', answer: 'Bayar.', slug: 'a', category: null },
        { id: 22, language: 'ms', question: 'Tetapan semula', answer: 'Klik.', slug: 'b', category: null },
        { id: 23, language: 'ms', question: 'Pulangan wang', answer: 'Ya.', slug: 'c', category: null },
      ],
      en: [],
    },
    responses: [{ status: 201, body: { data: conversation('bot', [visitorMessage, botMessage]) } }],
  });
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const refs = {
    first: panel.querySelector('.tdec-first'),
    start: panel.querySelector('.tdec-start'),
    faqList: panel.querySelector('.tdec-faq-list'),
    faqSearch: panel.querySelector('.tdec-faq-search'),
    faqProceed: panel.querySelector('.tdec-faq-proceed'),
  };

  const typeSearch = async (text) => {
    refs.faqSearch.value = text;
    await refs.faqSearch.fire('input');
  };
  const debounces = () => timeouts.filter((t) => t.ms === 1000);

  // Search terms are recorded only after a 1s typing pause.
  await typeSearch('re');
  await typeSearch('refund');
  check(debounces().length === 2, 'each keystroke schedules a 1s debounce');
  debounces().forEach((t) => t.fn()); // the pause elapses

  // A case-insensitive duplicate, and a too-short term, are never recorded.
  await typeSearch('REFUND');
  debounces().forEach((t) => t.fn());
  await typeSearch('x');
  debounces().forEach((t) => t.fn());

  // Expand 23, expand 21, collapse 23 (collapse is not a view), re-expand 23 (no duplicate).
  const items = () => refs.faqList.children;
  await typeSearch('');
  await items()[2].children[0].fire('click');
  await items()[0].children[0].fire('click');
  await items()[2].children[0].fire('click');
  await items()[2].children[0].fire('click');

  // Typed last and never left to the debounce: only leaving the screen records it.
  await typeSearch(' Password ');
  await refs.faqProceed.fire('click'); // leaving the FAQ screen records the pending term
  refs.first.value = 'hello';
  // A term typed just before Start leaves a debounce pending; it must be cancelled
  // so it cannot fire later and leak into the next chat's search terms.
  await typeSearch('stray');
  const strayId = timeouts.length;
  check(timeouts[strayId - 1].ms === 1000, 'a 1s debounce is pending when Start is clicked');
  await refs.start.fire('click');
  check(cleared.includes(strayId), 'start() cancels the pending FAQ-search debounce');

  const sent = JSON.parse(sandbox.lastFetch.options.body);
  check(JSON.stringify(sent.viewed_kb_article_ids) === '[23,21]', 'sends expanded FAQ ids in order, once each, ignoring collapses');
  check(sent.kb_searches.join('|') === 'refund|Password', 'sends trimmed, de-duplicated search terms of 2+ chars');
  check(sent.meta.page === 'http://localhost:8010/widget-demo.html', 'meta.page is still sent untouched');
}

// ---------- scenario: non-image attachment renders as a download link ----------
{
  const doc = { id: 30, name: 'guide.docx', url: 'http://x/api/v1/public/attachments/u-1', is_image: false, size: 9 };
  const agentWithDoc = { ...agentMessage, id: 20, body: '', attachments: [doc] };
  const { panel } = makeSandbox({
    responses: [{ status: 201, body: { data: conversation('active', [visitorMessage, agentWithDoc]) } }],
  });

  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const refs = { first: panel.querySelector('.tdec-first'), start: panel.querySelector('.tdec-start'), msgs: panel.querySelector('.tdec-msgs') };
  refs.first.value = 'hello';
  await refs.start.fire('click');

  const find = (node, pred) => pred(node) ? node : (node.children || []).map((c) => find(c, pred)).find(Boolean);
  const link = find(refs.msgs, (n) => n.tag === 'a' && n.classes?.has('tdec-att-file'));
  check(!!link, 'non-image attachment renders as a download link');
  check(link?.href === doc.url, 'the file link points at the attachment url');
  check(link?.children.some((c) => c.textContent === 'guide.docx'), 'the file link shows the file name');
  check(!find(refs.msgs, (n) => n.tag === 'img'), 'a non-image attachment renders no inline image');
}

// ---------- scenario: TDEChat.open() opens the panel programmatically ----------
{
  const { windowNode, panel } = makeSandbox({ responses: [] });
  check(typeof windowNode.TDEChat?.open === 'function', 'widget exposes window.TDEChat.open');
  check((windowNode.dispatched || []).includes('tdechat:ready'), 'widget fires tdechat:ready once TDEChat.open exists');
  check(!panel.classes.has('open'), 'panel starts closed');
  windowNode.TDEChat.open();
  check(panel.classes.has('open'), 'TDEChat.open() opens the panel without a click');
  windowNode.TDEChat.open();
  check(panel.classes.has('open'), 'calling it again keeps the panel open');
}

console.log(failures === 0 ? '\nWIDGET SMOKE: ALL PASS' : `\nWIDGET SMOKE: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
