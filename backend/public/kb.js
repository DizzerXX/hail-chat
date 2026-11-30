/*
 * TDEChat knowledge-base widget: a read-only, embeddable help centre.
 *
 *   <script src="https://HOST/kb.js" data-inbox="SLUG" data-language="ms"></script>
 *
 * Self-contained on purpose (no build step, no shared bundle): the filter,
 * linkify and copy logic mirror public/widget.js. All UI lives in an open
 * shadow root, so host-page CSS cannot restyle it and its CSS cannot leak out.
 */
(function () {
    'use strict';

    // document.currentScript is null inside callbacks, so capture it now.
    const script = document.currentScript;

    function warn(message) {
        try {
            console.warn('[tdechat-kb] ' + message);
        } catch (e) {
            /* never throw to the host page */
        }
    }

    try {
        boot(script);
    } catch (e) {
        warn('could not start: ' + (e && e.message ? e.message : e));
    }

    function boot(script) {
        if (!script) {
            warn('must be loaded with a plain <script src> tag (document.currentScript is unavailable)');
            return;
        }
        const ds = script.dataset || {};
        const LANGS = ['ms', 'en'];
        const config = {
            api: (ds.api || new URL(script.src).origin).replace(/\/$/, ''),
            inbox: ds.inbox || '',
            language: LANGS.indexOf(ds.language) !== -1 ? ds.language : 'ms',
            mode: ds.mode === 'launcher' ? 'launcher' : 'inline',
            position: ds.position === 'left' ? 'left' : 'right',
            target: ds.target || '[data-tdechat-kb]',
            chatUrl: httpUrl(ds.chatUrl),
            accent: safeColour(ds.accent),
        };
        if (!config.inbox) {
            warn('data-inbox is required');
            return;
        }

        const copy = {
            ms: {
                title: 'Pusat Bantuan',
                search: 'Cari jawapan…',
                all: 'Semua',
                none: 'Tiada jawapan sepadan.',
                unavailable: 'Artikel bantuan tidak tersedia buat masa ini.',
                help: 'Masih perlukan bantuan? Berbual dengan kami',
                tab: 'Bahasa Melayu',
            },
            en: {
                title: 'Help Center',
                search: 'Search answers…',
                all: 'All',
                none: 'No matching answers.',
                unavailable: 'Help articles are unavailable right now.',
                help: 'Still need help? Chat with us',
                tab: 'English',
            },
        };
        const tabLabels = { ms: 'BM', en: 'EN' };

        const css = `
  :host{all:initial;display:block}
  [hidden]{display:none!important}
  .tdkb-root{--tdkb-accent:#2a78d6;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:14px;color:#1c1b1f;line-height:1.4}
  .tdkb-root *{box-sizing:border-box}
  .tdkb-launcher{width:56px;height:56px;border-radius:50%;border:none;cursor:pointer;color:#fff;font-size:24px;
    background:var(--tdkb-accent);box-shadow:0 4px 14px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center}
  .tdkb-panel{background:#f7f7f5;border-radius:14px;padding:18px;display:flex;flex-direction:column;overflow-y:auto}
  .tdkb-inline{border:1px solid #e1e0d9;max-width:720px}
  .tdkb-launcher-panel{display:none;position:absolute;bottom:68px;width:360px;max-width:calc(100vw - 40px);
    height:520px;max-height:calc(100vh - 120px);box-shadow:0 12px 40px rgba(0,0,0,.28)}
  .tdkb-side-right{right:0}
  .tdkb-side-left{left:0}
  .tdkb-side-right.tdkb-beside{right:-68px}
  .tdkb-launcher-panel.open{display:flex}
  .tdkb-title{font-size:22px;font-weight:800;margin:0 0 14px;line-height:1.15}
  .tdkb-tabs{display:flex;gap:6px;margin:0 0 14px}
  .tdkb-tab{flex:1;padding:8px 10px;border:1px solid #d5d4cc;background:#fff;border-radius:8px;cursor:pointer;
    font:inherit;font-weight:600;color:#1c1b1f}
  .tdkb-tab[aria-pressed=true]{background:var(--tdkb-accent);color:#fff;border-color:var(--tdkb-accent)}
  .tdkb-search{display:block;width:100%;margin:0 0 10px;padding:9px 12px;border:1px solid #d5d4cc;border-radius:8px;
    font:inherit;background:#fff;color:#1c1b1f}
  .tdkb-search:focus{outline:none;border-color:var(--tdkb-accent)}
  .tdkb-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}
  .tdkb-chip{padding:5px 11px;border:1px solid #d5d4cc;background:#fff;border-radius:999px;cursor:pointer;
    font:inherit;font-size:12.5px;color:#1c1b1f}
  .tdkb-chip[aria-pressed=true]{background:var(--tdkb-accent);color:#fff;border-color:var(--tdkb-accent)}
  .tdkb-empty{color:#898781;font-size:13px;padding:10px 12px}
  .tdkb-list{display:flex;flex-direction:column;gap:2px}
  .tdkb-item{border-radius:10px}
  .tdkb-item.open{background:#ececec}
  .tdkb-q{display:flex;width:100%;justify-content:space-between;align-items:center;gap:10px;text-align:left;
    background:none;border:none;padding:12px;cursor:pointer;font:inherit;font-weight:600;color:#1c1b1f;border-radius:10px}
  .tdkb-q:hover{background:rgba(0,0,0,.04)}
  .tdkb-item.open .tdkb-q:hover{background:none}
  .tdkb-chev{flex-shrink:0;font-size:12px;color:#52514e;transition:transform .15s ease}
  .tdkb-item.open .tdkb-chev{transform:rotate(180deg)}
  .tdkb-a{display:none;padding:0 12px 14px;line-height:1.5;white-space:pre-wrap;word-break:break-word;font-size:13.5px}
  .tdkb-item.open .tdkb-a{display:block}
  .tdkb-a a{color:var(--tdkb-accent);word-break:break-all}
  .tdkb-doc{margin-top:10px;font-weight:600}
  .tdkb-foot{margin-top:auto;padding-top:16px}
  .tdkb-help{width:100%;background:var(--tdkb-accent);color:#fff;border:none;border-radius:10px;padding:11px 14px;
    font:inherit;font-weight:600;cursor:pointer}
`;

        let lang = config.language;
        const cache = {}; // language -> list; only successful loads are cached
        let query = '';
        let category = null; // active chip id; null = "All"
        let panelOpen = false;
        const itemsById = new Map(); // article id -> { item, q }

        const refs = {};
        let host = null;

        function ui(key) {
            return (copy[lang] || copy.en)[key];
        }

        function start() {
            try {
                if (!mount()) return;
                selectLang(lang)
                    .then(applyHash)
                    .catch(function (e) {
                        warn('failed: ' + (e && e.message ? e.message : e));
                    });
            } catch (e) {
                warn('could not start: ' + (e && e.message ? e.message : e));
            }
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', start);
        } else {
            start();
        }

        // ---------- build ----------
        function mount() {
            if (config.mode === 'inline') {
                let target = null;
                try {
                    target = document.querySelector(config.target);
                } catch (e) {
                    warn('data-target is not a valid selector: ' + config.target);
                    return false;
                }
                if (!target) {
                    warn('inline target not found: ' + config.target);
                    return false;
                }
                host = target;
            } else {
                host = document.createElement('div');
                layoutHost();
                document.body.appendChild(host);
            }
            const root = host.attachShadow({ mode: 'open' });

            const style = document.createElement('style');
            style.textContent = css;
            const wrap = element('div', 'tdkb-root');
            if (config.accent) wrap.style.setProperty('--tdkb-accent', config.accent);

            const panel = element('div', 'tdkb-panel ' + (config.mode === 'inline' ? 'tdkb-inline' : 'tdkb-launcher-panel tdkb-side-' + config.position));
            refs.panel = panel;
            refs.title = element('h2', 'tdkb-title');
            refs.tabs = element('div', 'tdkb-tabs');
            refs.search = element('input', 'tdkb-search');
            refs.search.type = 'search';
            refs.search.autocomplete = 'off';
            refs.chips = element('div', 'tdkb-chips');
            refs.list = element('div', 'tdkb-list');
            refs.help = element('button', 'tdkb-help');
            refs.help.type = 'button';
            const foot = element('div', 'tdkb-foot');
            foot.appendChild(refs.help);
            panel.append(refs.title, refs.tabs, refs.search, refs.chips, refs.list, foot);

            refs.tabEls = [];
            LANGS.forEach(function (code) {
                const tab = element('button', 'tdkb-tab', tabLabels[code]);
                tab.type = 'button';
                tab.dataset.lang = code;
                tab.setAttribute('aria-label', copy[code].tab);
                tab.addEventListener('click', function () {
                    return selectLang(code).catch(function (e) {
                        warn('failed: ' + (e && e.message ? e.message : e));
                    });
                });
                refs.tabs.appendChild(tab);
                refs.tabEls.push(tab);
            });

            refs.search.addEventListener('input', function () {
                query = refs.search.value;
                applyFilters();
            });
            refs.help.addEventListener('click', onHelp);

            wrap.appendChild(panel);
            if (config.mode === 'launcher') {
                refs.launcher = element('button', 'tdkb-launcher', '?');
                refs.launcher.type = 'button';
                refs.launcher.setAttribute('aria-expanded', 'false');
                refs.launcher.addEventListener('click', function () {
                    setOpen(!panelOpen);
                });
                wrap.appendChild(refs.launcher);
            }
            root.append(style, wrap);

            applyCopy();
            updateHelp();
            window.addEventListener('load', updateHelp); // widget.js may load later...
            window.addEventListener('tdechat:ready', updateHelp); // ...even after load
            window.addEventListener('hashchange', function () {
                applyHash().catch(function (e) {
                    warn('failed: ' + (e && e.message ? e.message : e));
                });
            });
            return true;
        }

        // Header, search box, tab state, help text and launcher label for `lang`.
        function applyCopy() {
            refs.title.textContent = ui('title');
            refs.search.placeholder = ui('search');
            refs.search.setAttribute('aria-label', ui('search'));
            refs.help.textContent = ui('help');
            if (refs.launcher) refs.launcher.setAttribute('aria-label', ui('title'));
            refs.tabEls.forEach(function (tab) {
                tab.setAttribute('aria-pressed', tab.dataset.lang === lang ? 'true' : 'false');
            });
        }

        function setOpen(show) {
            panelOpen = show;
            refs.panel.classList.toggle('open', show);
            if (refs.launcher) refs.launcher.setAttribute('aria-expanded', show ? 'true' : 'false');
            if (show) updateHelp();
        }

        // Launcher mode: fixed to the chosen side. The chat bubble (widget.js) sits
        // bottom-right at 20px and is 56px wide, so when it is present on our side
        // the launcher goes beside it (same bottom, 20 + 56 + 12 = 88px in), clear
        // of the chat panel. The panel is anchored to the launcher.
        function layoutHost() {
            if (config.mode !== 'launcher' || !host) return;
            const beside = config.position === 'right' && chatWidgetPresent();
            const inset = beside ? 88 : 20;
            // Shift the panel back so its edge stays 20px from the viewport edge.
            if (refs.panel) refs.panel.classList.toggle('tdkb-beside', beside);
            host.style.cssText = 'position:fixed;' + config.position + ':' + inset + 'px;bottom:20px;z-index:2147483000';
        }

        // ---------- help button ----------
        function chatWidgetPresent() {
            return !!(window.TDEChat && typeof window.TDEChat.open === 'function');
        }

        // Shown only when there is somewhere to go. Re-checked on render and on
        // panel open because widget.js may load after kb.js.
        function updateHelp() {
            layoutHost();
            refs.help.hidden = !(chatWidgetPresent() || config.chatUrl);
        }

        function onHelp() {
            // Evaluated at click time, not load time.
            if (chatWidgetPresent()) {
                try {
                    window.TDEChat.open();
                } catch (e) {
                    warn('TDEChat.open failed: ' + (e && e.message ? e.message : e));
                    return;
                }
                if (config.mode === 'launcher') setOpen(false);
            } else if (config.chatUrl) {
                window.open(config.chatUrl, '_blank', 'noopener');
            }
        }

        // ---------- data ----------
        // The inbox's approved articles for a language, or null on any failure
        // (network error, 404 inbox, non-JSON, unexpected shape).
        async function loadArticles(language) {
            try {
                const res = await fetch(
                    config.api + '/api/v1/public/inboxes/' + encodeURIComponent(config.inbox) + '/kb-articles?language=' + encodeURIComponent(language),
                );
                if (!res.ok) return null;
                const body = await res.json();
                if (!body || !Array.isArray(body.data)) return null;
                return body.data.filter(function (f) {
                    return f && typeof f.question === 'string';
                });
            } catch (e) {
                return null;
            }
        }

        async function selectLang(language) {
            lang = language;
            applyCopy();
            if (cache[language]) {
                resetFilters();
                return;
            }
            // Not fetched yet: drop the previous language's inputs and list now so
            // nothing stale sits under the new tab while it loads.
            resetInputs();
            refs.chips.replaceChildren();
            refs.chips.hidden = true;
            refs.list.replaceChildren();
            itemsById.clear();
            const articles = await loadArticles(language);
            if (lang !== language) return; // the visitor switched again meanwhile
            if (articles) cache[language] = articles;
            resetFilters();
        }

        // ---------- filters ----------
        function resetInputs() {
            query = '';
            category = null;
            refs.search.value = '';
        }

        function resetFilters() {
            resetInputs();
            renderChips();
            applyFilters();
            updateHelp();
        }

        // "All" plus one chip per distinct category (API order); hidden when none.
        function renderChips() {
            refs.chips.replaceChildren();
            const seen = {};
            const categories = [];
            (cache[lang] || []).forEach(function (article) {
                if (article.category && !seen[article.category.id]) {
                    seen[article.category.id] = true;
                    categories.push(article.category);
                }
            });
            refs.chips.hidden = !categories.length;
            if (!categories.length) return;
            const chipEls = [];

            [{ id: null, name: ui('all') }].concat(categories).forEach(function (cat) {
                const chip = element('button', 'tdkb-chip', cat.name);
                chip.type = 'button';
                chip.setAttribute('aria-pressed', cat.id === category ? 'true' : 'false');
                chip.addEventListener('click', function () {
                    category = cat.id;
                    chipEls.forEach(function (c) {
                        c.setAttribute('aria-pressed', c === chip ? 'true' : 'false');
                    });
                    applyFilters();
                });
                refs.chips.appendChild(chip);
                chipEls.push(chip);
            });
        }

        // Filter by the active chip AND the search text, then render.
        function applyFilters() {
            const all = cache[lang] || [];
            const q = query.trim().toLowerCase();
            const filtered = all.filter(function (article) {
                if (category !== null && !(article.category && article.category.id === category)) return false;
                return !q || (article.question + ' ' + (article.answer || '')).toLowerCase().indexOf(q) !== -1;
            });
            renderList(filtered, all.length);
        }

        function renderList(articles, total) {
            refs.list.replaceChildren();
            itemsById.clear();
            // Nothing to search or filter when the list failed to load or is empty.
            refs.search.hidden = !total;
            if (!total) {
                refs.list.appendChild(element('div', 'tdkb-empty', ui('unavailable')));
                return;
            }
            if (!articles.length) {
                refs.list.appendChild(element('div', 'tdkb-empty', ui('none')));
                return;
            }
            articles.forEach(function (article) {
                const item = element('div', 'tdkb-item');

                const q = element('button', 'tdkb-q');
                q.type = 'button';
                q.setAttribute('aria-expanded', 'false');
                q.appendChild(element('span', 'tdkb-q-text', article.question));
                q.appendChild(element('span', 'tdkb-chev', '▾'));

                const a = element('div', 'tdkb-a');
                appendLinkified(a, article.answer || '');
                if (article.document && article.document.uuid) {
                    // Text + attributes only, never innerHTML.
                    const docRow = element('div', 'tdkb-doc');
                    const docLink = document.createElement('a');
                    docLink.textContent = article.document.name || 'Document';
                    docLink.href = config.api + '/api/v1/public/kb-documents/' + encodeURIComponent(article.document.uuid);
                    docLink.target = '_blank';
                    docLink.rel = 'noopener noreferrer';
                    docRow.appendChild(docLink);
                    a.appendChild(docRow);
                }

                q.addEventListener('click', function () {
                    expand(item, q, !item.classList.contains('open'));
                });

                item.append(q, a);
                refs.list.appendChild(item);
                itemsById.set(article.id, { item: item, q: q });
            });
        }

        function expand(item, q, open) {
            item.classList.toggle('open', open);
            q.setAttribute('aria-expanded', open ? 'true' : 'false');
        }

        // ---------- deep link ----------
        // "#kb-<slug>": the slug is only ever compared as a string, never put
        // into a selector or markup.
        function hashSlug() {
            const hash = String(location.hash || '');
            if (hash.indexOf('#kb-') !== 0) return null;
            try {
                const slug = decodeURIComponent(hash.slice(4));
                return slug === '' ? null : slug;
            } catch (e) {
                return null;
            }
        }

        async function applyHash() {
            const slug = hashSlug();
            if (slug === null) return;
            let hit = null;
            let hitLang = null;
            [lang].concat(LANGS.filter(function (l) { return l !== lang; })).some(function (l) {
                const found = (cache[l] || []).filter(function (f) { return f.slug === slug; })[0];
                if (found) {
                    hit = found;
                    hitLang = l;
                }
                return !!found;
            });
            if (!hit) return;

            if (config.mode === 'launcher') setOpen(true);
            if (hitLang !== lang) await selectLang(hitLang);
            else resetFilters(); // make sure filters are not hiding the article
            if (lang !== hitLang) return;

            const entry = itemsById.get(hit.id);
            if (!entry) return;
            expand(entry.item, entry.q, true);
            if (typeof entry.item.scrollIntoView === 'function') {
                entry.item.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        }

        // ---------- helpers ----------
        function element(tag, className, text) {
            const node = document.createElement(tag);
            node.className = className;
            if (text !== undefined) node.textContent = text;
            return node;
        }

        // Plain text with bare http(s) URLs turned into links. Built from text and
        // anchor nodes (never innerHTML), so answers cannot inject markup.
        function appendLinkified(node, text) {
            const pattern = /(https?:\/\/[^\s]+)/g;
            let lastIndex = 0;
            let match;
            while ((match = pattern.exec(text)) !== null) {
                if (match.index > lastIndex) {
                    node.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
                }
                const link = document.createElement('a');
                link.href = match[0];
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.textContent = match[0];
                node.appendChild(link);
                lastIndex = pattern.lastIndex;
            }
            if (lastIndex < text.length) {
                node.appendChild(document.createTextNode(text.slice(lastIndex)));
            }
        }
    }

    // An absolute http(s) URL, or '' for anything else.
    function httpUrl(value) {
        if (!value) return '';
        try {
            const url = new URL(value);
            return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
        } catch (e) {
            return '';
        }
    }

    // Only #hex or rgb()/hsl() colours reach the stylesheet; anything else is
    // dropped so data-accent cannot inject CSS.
    function safeColour(value) {
        const v = String(value || '').trim();
        if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return v;
        if (/^(?:rgb|hsl)a?\([0-9\s.,%\/]+\)$/i.test(v)) return v;
        return '';
    }
})();
