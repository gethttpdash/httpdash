'use strict';

/* The request editor tab: URL bar, params, auth, headers, body, scripts, settings and the response pane. */
(() => {
  const { h } = HD;
  const S = HD.S;
  const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE', 'CONNECT', 'PURGE', 'LINK', 'UNLINK', 'COPY', 'LOCK', 'UNLOCK', 'PROPFIND', 'VIEW'];
  HD.METHODS = METHODS;

  const AUTH_TYPES = [
    ['inherit', 'Inherit auth from parent'], ['none', 'No Auth'], ['basic', 'Basic Auth'], ['bearer', 'Bearer Token'],
    ['apikey', 'API Key'], ['digest', 'Digest Auth'], ['oauth2', 'OAuth 2.0'], ['awsv4', 'AWS Signature'],
  ];
  HD.AUTH_TYPES = AUTH_TYPES;

  // Suggested header names. Any header can be set, including ones browsers forbid (Referer, Origin, Host, Cookie).
  const COMMON_HEADERS = ['Accept', 'Accept-Charset', 'Accept-Encoding', 'Accept-Language', 'Authorization', 'Cache-Control', 'Connection',
    'Content-Disposition', 'Content-Encoding', 'Content-Language', 'Content-Type', 'Cookie', 'DNT', 'Forwarded', 'Host', 'If-Match',
    'If-Modified-Since', 'If-None-Match', 'Origin', 'Pragma', 'Range', 'Referer', 'Sec-Fetch-Dest', 'Sec-Fetch-Mode', 'Sec-Fetch-Site',
    'TE', 'Upgrade-Insecure-Requests', 'User-Agent', 'X-API-Key', 'X-Correlation-ID', 'X-CSRF-Token', 'X-Forwarded-For',
    'X-Forwarded-Host', 'X-Forwarded-Proto', 'X-Real-IP', 'X-Request-ID', 'X-Requested-With'];

  const SNIPPETS = {
    pre: [
      ['Get an environment variable', "pm.environment.get('variable_key');"],
      ['Set an environment variable', "pm.environment.set('variable_key', 'variable_value');"],
      ['Get a global variable', "pm.globals.get('variable_key');"],
      ['Set a global variable', "pm.globals.set('variable_key', 'variable_value');"],
      ['Get a collection variable', "pm.collectionVariables.get('variable_key');"],
      ['Set a collection variable', "pm.collectionVariables.set('variable_key', 'variable_value');"],
      ['Add a request header', "pm.request.headers.add({ key: 'X-Header', value: 'value' });"],
      ['Set timestamp variable', "pm.variables.set('now', Date.now());"],
      ['HMAC signature (CryptoJS)', "const signature = CryptoJS.HmacSHA256('message', 'secret').toString(CryptoJS.enc.Base64);\npm.variables.set('signature', signature);"],
      ['Send a request', "pm.sendRequest('https://postman-echo.com/get', (err, response) => {\n  console.log(err ? err : response.json());\n});"],
    ],
    test: [
      ['Status code is 200', "pm.test('Status code is 200', () => {\n  pm.response.to.have.status(200);\n});"],
      ['Response body: JSON value check', "pm.test('Your test name', () => {\n  const jsonData = pm.response.json();\n  pm.expect(jsonData.value).to.eql(100);\n});"],
      ['Response body: contains string', "pm.test('Body matches string', () => {\n  pm.expect(pm.response.text()).to.include('string_you_want_to_search');\n});"],
      ['Response time is less than 200ms', "pm.test('Response time is less than 200ms', () => {\n  pm.expect(pm.response.responseTime).to.be.below(200);\n});"],
      ['Content-Type header is present', "pm.test('Content-Type is present', () => {\n  pm.response.to.have.header('Content-Type');\n});"],
      ['Successful POST request', "pm.test('Successful POST request', () => {\n  pm.expect(pm.response.code).to.be.oneOf([201, 202]);\n});"],
      ['Validate JSON schema', "const schema = {\n  type: 'object',\n  required: ['id'],\n  properties: { id: { type: 'integer' } }\n};\npm.test('Schema is valid', () => {\n  pm.response.to.have.jsonSchema(schema);\n});"],
      ['Save a value to the environment', "const jsonData = pm.response.json();\npm.environment.set('token', jsonData.token);"],
      ['Set next request (runner)', "pm.setNextRequest('Request name');"],
      ['Visualize response as a table', "const template = `\n<table>\n  <tr><th>Key</th><th>Value</th></tr>\n  {{#each rows}}<tr><td>{{key}}</td><td>{{value}}</td></tr>{{/each}}\n</table>`;\nconst data = pm.response.json();\npm.visualizer.set(template, { rows: Object.entries(data).map(([key, value]) => ({ key, value: JSON.stringify(value) })) });"],
    ],
  };

  // ---- URL / params syncing -------------------------------------------------------------------

  const splitUrl = (url) => {
    const hashIdx = url.indexOf('#');
    const noHash = hashIdx === -1 ? url : url.slice(0, hashIdx);
    const q = noHash.indexOf('?');
    return { base: q === -1 ? noHash : noHash.slice(0, q), query: q === -1 ? null : noHash.slice(q + 1), hash: hashIdx === -1 ? '' : url.slice(hashIdx) };
  };
  const parseQuery = (query) => (query == null ? [] : query.split('&').filter((p) => p !== '').map((p) => {
    const i = p.indexOf('=');
    return { key: i === -1 ? p : p.slice(0, i), value: i === -1 ? '' : p.slice(i + 1), enabled: true };
  }));
  const buildQuery = (params) => params.filter((p) => p.enabled !== false && (p.key || p.value)).map((p) => (p.value === '' ? p.key : `${p.key}=${p.value}`)).join('&');

  HD.syncParamsFromUrl = (req) => {
    const { base, query } = splitUrl(req.url || '');
    const parsed = parseQuery(query);
    const old = req.params || [];
    parsed.forEach((p, i) => {
      const prev = old.filter((o) => o.enabled !== false)[i];
      if (prev && prev.description) p.description = prev.description;
    });
    req.params = [...parsed, ...old.filter((o) => o.enabled === false)];
    // Path variables (/:id).
    const names = [...base.matchAll(/\/:([A-Za-z_][\w-]*)/g)].map((m) => m[1]);
    const prevPv = req.pathVariables || [];
    req.pathVariables = names.map((n) => prevPv.find((p) => p.key === n) || { key: n, value: '', enabled: true, description: '' });
  };
  HD.urlFromParams = (req) => {
    const { base, hash } = splitUrl(req.url || '');
    const qs = buildQuery(req.params || []);
    return `${base}${qs ? '?' + qs : ''}${hash}`;
  };

  // ---- View ---------------------------------------------------------------------------------

  HD.views = HD.views || {};

  // Streamed events (Server-Sent Events) arrive here while a request is still in flight.
  S.streamViews = new Map(); // tabId -> function that shows newly arrived events
  // The response pane's render function of each tab's current view. A request that finishes (or
  // starts streaming) updates whatever is on screen now, even if the tab was redrawn meanwhile.
  S.resRenderers = new Map();
  window.api.onRequestStream(({ id, events }) => {
    const list = S.streams.get(id);
    if (!list) return;
    const first = !list.length;
    list.push(...events);
    const tab = HD.currentTab();
    if (!tab || tab.id !== id) return;
    if (first) { const render = S.resRenderers.get(id); if (render) render(); } // switch from "Sending…" to the live list
    else if (S.streamViews.get(id)) S.streamViews.get(id)();
  });

  HD.views.request = (tab, root) => {
    if (HD.isWebSocket(tab.draft.request)) return HD.views.websocket(tab, root);
    if (HD.isGrpc(tab.draft.request)) return HD.views.grpc(tab, root);
    const draft = tab.draft;
    const req = draft.request;
    req.settings = req.settings || {};
    tab.ui = tab.ui || {};
    const ui = tab.ui;
    let urlCm;

    const context = () => {
      const found = HD.find(tab.refId);
      if (!found) return { collection: null, chain: [] };
      return { collection: found.collection, chain: [found.collection, ...found.parents], found };
    };
    HD.variableInfo = () => HD.variableInfoFor(context().collection);

    let afterEdit = () => {};
    const markDirty = () => {
      HD.pinTab(tab); // an edit keeps a preview tab open
      if (!tab.dirty) { tab.dirty = true; HD.renderTabBar(); }
      HD.save();
      HD.recordEdit(tab);
      afterEdit();
    };

    // Header: breadcrumb + name + actions.
    const ctx = context();
    const crumbs = ctx.found ? [ctx.collection.name, ...ctx.found.parents.map((p) => p.name)] : [];
    const nameInput = HD.editableName(h('input.title-input', { 'aria-label': 'Name',
      value: draft.name, spellcheck: 'false',
      oninput: (e) => { draft.name = e.target.value; markDirty(); },
    }));
    const examples = ctx.found && ctx.found.node.examples ? ctx.found.node.examples : [];
    // A request that isn't in a collection yet says so, and where Save will suggest keeping it.
    const unsavedNote = () => {
      if (ctx.found) return null;
      const to = tab.saveTo && HD.find(tab.saveTo.folderId || tab.saveTo.collectionId);
      const where = to ? [to.collection, ...to.parents, ...(to.node.type === 'folder' ? [to.node] : [])].map((n) => n.name).join(' / ') : '';
      return h('span.unsaved-note', 'Not saved yet · ',
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); HD.saveTab(tab); } }, 'Save…'),
        where ? ` puts it in ${where}` : ' to choose a collection');
    };
    // Versions: the button (with how many) and which version the editor holds, refreshed after a send.
    const versionChip = h('span.version-chip-host');
    const versionsHost = h('span.versions-host');
    const updateVersions = () => {
      const list = HD.versionsOf(HD.versionKey(tab));
      const cur = HD.currentVersion(tab);
      HD.clear(versionChip);
      if (cur) versionChip.appendChild(h('span.version-chip', { title: `This is a version you sent ${HD.versionAgo(cur.lastSent)}` }, HD.icon('history'), h('span.version-chip-label', HD.versionLabel(cur, list))));
      HD.clear(versionsHost);
      if (list.length) versionsHost.appendChild(HD.button(`Versions (${list.length})`, (e) => HD.versionsMenu(e, tab), { ghost: true, small: true, icon: 'history', title: 'Switch to another version you sent, with its response' }));
    };
    const header = h('div.req-header',
      h('div.breadcrumb', crumbs.map((c) => h('span.crumb', c)), nameInput, versionChip, unsavedNote()),
      h('div.req-header-actions',
        versionsHost,
        examples.length ? HD.button(`Examples (${examples.length})`, (e) => HD.menu(e, examples.map((ex) => ({
          label: `${ex.name} — ${ex.status}`,
          onClick: () => showExample(ex),
        }))), { ghost: true, small: true }) : null,
        HD.button('', () => HD.showCodegen(tab), { icon: 'code', ghost: true, title: 'Generate code snippet' }),
        HD.button('Save', () => HD.saveTab(tab), { icon: 'download', small: true, title: 'Save (Ctrl+S)' })));

    // URL bar.
    const methodSel = h('select.method-select', {
      class: HD.methodClass(req.method),
      onchange: (e) => {
        req.method = e.target.value;
        methodSel.className = `method-select ${HD.methodClass(req.method)}`;
        markDirty();
        HD.renderTabBar();
      },
    }, METHODS.map((m) => h('option', { value: m, selected: m === req.method }, m)));
    if (!METHODS.includes(req.method)) methodSel.appendChild(h('option', { value: req.method, selected: true }, req.method));

    const urlHost = h('div.url-input');
    const sendBtn = h('button.btn.btn-primary.send-btn', { type: 'button', onclick: () => send() }, 'Send');
    // Compare instances: shown when the URL uses a discovered service with two or more healthy
    // instances, or when its host resolves to several addresses in DNS.
    const compareBtn = h('button.btn.compare-btn', { type: 'button', hidden: true, onclick: () => compare() }, HD.icon('layers'), h('span', 'Compare'));
    // { url, host, addresses } for the URL as it was when looked up. Recent answers are remembered
    // (as the main process caches them), so the button doesn't blink each time the tab is drawn.
    S.dnsAnswers = S.dnsAnswers || new Map(); // url -> { at, found }
    const remembered = S.dnsAnswers.get(req.url);
    let dnsTarget = remembered && Date.now() - remembered.at < 30000 && remembered.found ? { url: req.url, ...remembered.found } : null;
    const comparable = () => {
      const pools = HD.discoveryPools && HD.discoveryPools(HD.activeEnvironment());
      for (const [variable, pool] of Object.entries(pools || {})) {
        if (!new RegExp(`\\{\\{\\s*${variable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}\\}`).test(req.url || '')) continue;
        const healthy = (pool.instances || []).filter((i) => i.url && i.healthy !== false).length;
        if (healthy >= 2) return { variable, pool, service: pool.service, count: healthy, what: 'instances' };
      }
      if (dnsTarget && dnsTarget.url === req.url) return { dns: true, service: dnsTarget.host, count: dnsTarget.addresses.length, what: 'addresses' };
      return null;
    };
    const updateCompare = () => {
      const target = comparable();
      compareBtn.hidden = !target;
      if (target) {
        compareBtn.title = target.dns
          ? `${target.service} has ${target.count} addresses in DNS: send to each and compare their answers`
          : `Send to all ${target.count} instances of ${target.service} and compare their answers`;
      }
    };
    // Looks the URL's host up in DNS, in the background, when no discovered service covers it.
    const checkDns = HD.debounce(async () => {
      const url = req.url;
      if (!url || comparable()) return;
      try {
        const found = await window.api.dnsInstances({ request: { url }, scopes: HD.scopesFor(context().collection), settings: requestSettings() });
        S.dnsAnswers.set(url, { at: Date.now(), found });
        if (req.url !== url) return;
        dnsTarget = found ? { url, ...found } : null;
        updateCompare();
      } catch { /* not resolvable: no Compare */ }
    }, 400);
    const urlBar = h('div.url-bar', methodSel, urlHost, sendBtn, compareBtn);
    updateCompare();
    checkDns();

    // Request sub-tabs.
    const reqTabs = () => [
      { id: 'params', label: 'Params', badge: req.params.filter((p) => p.enabled !== false && p.key).length || null },
      { id: 'auth', label: 'Authorization', dot: req.auth && !['inherit', 'none'].includes(req.auth.type) },
      { id: 'headers', label: 'Headers', badge: req.headers.filter((p) => p.enabled !== false && p.key).length || null },
      { id: 'body', label: 'Body', dot: req.body && req.body.mode !== 'none' },
      { id: 'payloads', label: 'Payloads', badge: req.payloads && req.payloads.mode && req.payloads.mode !== 'off' ? (req.payloads.items || []).filter((x) => x.enabled !== false).length || null : null },
      { id: 'pre', label: 'Pre-request Script', dot: !!(req.preRequestScript || '').trim() },
      { id: 'tests', label: 'Tests', dot: !!(req.testScript || '').trim() },
      { id: 'settings', label: 'Settings', dot: !!(req.health && req.health.mode === 'enabled') },
      { id: 'docs', label: 'Docs' },
    ];
    const reqTabHost = h('div.req-tabs-host');
    const reqPanel = h('div.req-panel');
    const renderReqTabs = () => {
      HD.clear(reqTabHost).appendChild(HD.tabStrip(reqTabs(), ui.reqTab || 'params', (id) => { ui.reqTab = id; HD.save(); renderReqTabs(); renderReqPanel(); }));
    };
    const panelChanged = () => { markDirty(); renderReqTabs(); };

    const renderReqPanel = () => {
      HD.clear(reqPanel);
      const t = ui.reqTab || 'params';
      if (t === 'params') renderParams();
      else if (t === 'auth') {
        reqPanel.appendChild(HD.authEditor(req.auth, { onChange: panelChanged, inheritFrom: () => inheritedAuth(context().chain), allowInherit: true, scopes: () => HD.scopesFor(context().collection) }));
        const c = context();
        reqPanel.appendChild(HD.dependencyEditor(req, { kind: 'request', collection: c.collection, parents: c.found ? c.found.parents : [], selfId: tab.refId, onChange: panelChanged }));
      }
      else if (t === 'headers') renderHeaders();
      else if (t === 'body') renderBody();
      else if (t === 'payloads') renderPayloads();
      else if (t === 'pre') reqPanel.appendChild(HD.scriptEditor(req, 'preRequestScript', SNIPPETS.pre, panelChanged, 'Pre-request scripts run before the request is sent. Collection and folder scripts run first.'));
      else if (t === 'tests') reqPanel.appendChild(HD.scriptEditor(req, 'testScript', SNIPPETS.test, panelChanged, 'Test scripts run after the response is received. Use pm.test() and pm.expect().'));
      else if (t === 'settings') renderSettings();
      else if (t === 'docs') {
        reqPanel.appendChild(h('div.panel-pad',
          h('label.field', h('span', 'Description'),
            h('textarea.input.docs-input', { value: req.description || '', placeholder: 'Describe what this request does, its parameters and expected responses…', oninput: (e) => { req.description = e.target.value; markDirty(); } }))));
      }
    };

    // Payloads: named variations of this request's data, sent in turn or at random (see payloads.js).
    const renderPayloads = () => {
      const p = (req.payloads = req.payloads || { mode: 'off', items: [] });
      p.items = p.items || [];
      const redraw = () => { renderReqTabs(); HD.clear(reqPanel); renderPayloads(); };
      const changed = () => { markDirty(); renderReqTabs(); };
      const add = (item) => { p.items.push({ id: HD.uid(), enabled: true, variables: [], body: '', ...item }); if (p.mode === 'off' || !p.mode) p.mode = 'sequence'; markDirty(); redraw(); };
      const importRows = async () => {
        const [f] = await window.api.openFile({ filters: [{ name: 'Data', extensions: ['csv', 'json'] }] });
        if (!f) return;
        try {
          const d = await window.api.readDataFile(f);
          const rows = await window.api.payloadsFromRows(d.rows);
          for (const r of rows) p.items.push({ id: HD.uid(), ...r });
          if (!p.mode || p.mode === 'off') p.mode = 'sequence';
          markDirty();
          redraw();
          HD.toast(`Added ${rows.length} payload${rows.length === 1 ? '' : 's'} from ${d.file}`, 'success');
        } catch (e) { HD.toast(`Could not read ${f}: ${HD.cleanErr(e)}`, 'error', 6000); }
      };
      const wrap = h('div.panel-pad.payloads');
      wrap.appendChild(h('div.payloads-head',
        h('label.field', h('span', 'Each call sends'),
          HD.select([['off', 'The request as it is (payloads off)'], ['sequence', 'The next payload, in turn'], ['random', 'A random payload']], p.mode || 'off', (v) => { p.mode = v; changed(); })),
        h('span.spacer'),
        HD.button('Add payload', () => add({ name: `Payload ${p.items.length + 1}`, body: req.body && req.body.mode === 'raw' ? req.body.raw || '' : '' }), { icon: 'plus', small: true }),
        HD.button('Import CSV / JSON', importRows, { icon: 'file', small: true, ghost: true, title: 'One payload per row: a "name" column names it, a "body" column is its body, every other column is a variable' })));
      wrap.appendChild(h('div.muted.small.payloads-help',
        'A payload\'s variables apply to that call only, and win over every other scope: use them anywhere in the request, e.g. ',
        h('code', '{{orderId}}'), ' in the URL or body. A payload with a body replaces the request\'s body; without one, the request\'s body is sent with the payload\'s variables. Payloads are used in Send, the Runner and Monitors.'));
      if (!p.items.length) {
        wrap.appendChild(h('div.empty-state.small', h('div', 'No payloads yet.'), h('div.muted', 'Add the variations this endpoint should be called with: different orders, customers, sizes, edge cases…')));
      }
      // Which payloads are expanded is the tab's view state, not part of the request.
      const open = (ui.openPayloads = ui.openPayloads || {});
      p.items.forEach((item, i) => {
        item.variables = item.variables || [];
        const isOpen = open[item.id] !== undefined ? open[item.id] : p.items.length <= 3;
        const toggle = () => { open[item.id] = !isOpen; HD.save(); redraw(); };
        const card = h('div.payload', { class: isOpen ? 'open' : '' },
          h('div.payload-head',
            HD.button('', toggle, { small: true, ghost: true, icon: 'chevron', title: isOpen ? 'Collapse' : 'Expand', class: 'payload-toggle' }),
            h('input', { type: 'checkbox', checked: item.enabled !== false, title: 'Use this payload', onchange: (e) => { item.enabled = e.target.checked; changed(); } }),
            h('input.input.payload-name', { value: item.name || '', placeholder: `Payload ${i + 1}`, oninput: (e) => { item.name = e.target.value; markDirty(); } }),
            h('span.muted.small.ellipsis.payload-sum', { onclick: toggle }, [
              item.variables.filter((v) => v.key && v.enabled !== false).map((v) => `${v.key}=${v.value}`).join(', '),
              String(item.body || '').trim() ? 'own body' : '',
            ].filter(Boolean).join(' · ')),
            HD.button('Send with this', () => send(i), { small: true, icon: 'play' }),
            HD.button('', () => { const copy = { ...HD.clone(item), id: HD.uid(), name: `${item.name || 'Payload'} copy` }; open[copy.id] = true; p.items.splice(i + 1, 0, copy); markDirty(); redraw(); }, { small: true, ghost: true, icon: 'copy', title: 'Duplicate' }),
            HD.button('', () => { p.items.splice(i, 1); delete open[item.id]; markDirty(); redraw(); }, { small: true, ghost: true, icon: 'trash', title: 'Delete' })));
        if (isOpen) {
          const bodyHost = h('div.payload-body');
          card.append(
            HD.kvTable({ title: 'Variables', rows: item.variables, onChange: changed }),
            h('div.payload-body-label.small.muted', 'Body (empty: send the request\'s body)'),
            bodyHost);
          // Only open payloads get an editor, so hundreds of imported rows stay light.
          requestAnimationFrame(() => HD.editor(bodyHost, { value: item.body || '', mode: (req.body && req.body.rawLanguage) || 'json', variables: true, placeholder: req.body && req.body.mode === 'raw' ? req.body.raw : '', onChange: (v) => { item.body = v; markDirty(); } }));
        }
        wrap.appendChild(card);
      });
      reqPanel.appendChild(wrap);
    };

    const renderParams = () => {
      reqPanel.appendChild(HD.kvTable({
        title: 'Query Params',
        rows: req.params,
        description: true,
        onChange: () => {
          const url = HD.urlFromParams(req);
          if (url !== req.url) { req.url = url; urlCm.setValue(url); }
          panelChanged();
        },
      }));
      if (req.pathVariables && req.pathVariables.length) {
        reqPanel.appendChild(HD.kvTable({ title: 'Path Variables', rows: req.pathVariables, description: true, readOnly: true, bulk: false, onChange: panelChanged }));
      }
    };

    const renderHeaders = () => {
      const auto = [['User-Agent', S.ws.settings.userAgent || 'HttpDash/1.0'], ['Accept', '*/*'], ['Accept-Encoding', 'gzip, deflate, br'], ...(S.ws.settings.sendNoCache !== false ? [['Cache-Control', 'no-cache']] : []), ['Host', '<calculated when request is sent>']];
      if (req.body && req.body.mode !== 'none') auto.push(['Content-Type', '<calculated from body>'], ['Content-Length', '<calculated when request is sent>']);
      const hidden = !ui.showAutoHeaders;
      reqPanel.appendChild(HD.kvTable({
        title: 'Headers',
        rows: req.headers,
        description: true,
        keySuggestions: COMMON_HEADERS,
        onChange: panelChanged,
        extraActions: HD.button(hidden ? `Show ${auto.length} auto-generated` : 'Hide auto-generated', () => { ui.showAutoHeaders = hidden; renderReqPanel(); }, { ghost: true, small: true }),
      }));
      if (!hidden) {
        reqPanel.appendChild(h('div.auto-headers', h('div.kv-title', 'Auto-generated headers (added unless you set them yourself)'),
          auto.map(([k, v]) => h('div.kvline.mono', h('span', k), h('span.muted', v)))));
      }
    };

    const renderBody = () => {
      const b = req.body;
      b.urlencoded = b.urlencoded || [];
      b.formdata = b.formdata || [];
      b.graphql = b.graphql || { query: '', variables: '' };
      const modes = [['none', 'none'], ['formdata', 'form-data'], ['urlencoded', 'x-www-form-urlencoded'], ['raw', 'raw'], ['binary', 'binary'], ['graphql', 'GraphQL']];
      const bar = h('div.body-modes', modes.map(([id, label]) => h('label.radio',
        h('input', { type: 'radio', name: `mode-${tab.id}`, checked: b.mode === id, onchange: () => { b.mode = id; panelChanged(); renderReqPanel(); } }), label)));
      if (b.mode === 'raw') {
        bar.appendChild(HD.select([['text', 'Text'], ['javascript', 'JavaScript'], ['json', 'JSON'], ['html', 'HTML'], ['xml', 'XML']], b.rawLanguage || 'text', (v) => {
          b.rawLanguage = v;
          panelChanged();
          renderReqPanel();
        }, 'select-small'));
        bar.appendChild(h('span.spacer'));
        bar.appendChild(HD.button('Beautify', () => {
          let v = b.raw || '';
          try {
            if (b.rawLanguage === 'json') v = JSON.stringify(JSON.parse(v), null, 2);
            else if (b.rawLanguage === 'xml' || b.rawLanguage === 'html') v = HD.formatXml(v);
          } catch (e) { HD.toast(`Could not beautify: ${e.message}`, 'error'); return; }
          b.raw = v;
          panelChanged();
          renderReqPanel();
        }, { ghost: true, small: true }));
      }
      reqPanel.appendChild(bar);
      const area = h('div.body-editor');
      reqPanel.appendChild(area);
      if (b.mode === 'none') area.appendChild(h('div.empty-state.small', 'This request does not have a body'));
      else if (b.mode === 'raw') {
        const cm = HD.editor(area, { value: b.raw || '', mode: b.rawLanguage || 'text', variables: true, onChange: (v) => { b.raw = v; markDirty(); } });
        if (b.rawLanguage === 'json') {
          const status = h('div.editor-status');
          area.appendChild(status);
          const lint = () => {
            const v = cm.getValue().replace(/\{\{[^{}]+\}\}/g, '0');
            if (!v.trim()) { status.textContent = ''; return; }
            try { JSON.parse(v); status.textContent = ''; status.className = 'editor-status'; } catch (e) { status.textContent = e.message; status.className = 'editor-status error'; }
          };
          cm.on('change', HD.debounce(lint, 300));
          lint();
        }
      } else if (b.mode === 'urlencoded') area.appendChild(HD.kvTable({ rows: b.urlencoded, description: true, onChange: markDirty }));
      else if (b.mode === 'formdata') area.appendChild(HD.kvTable({ rows: b.formdata, formdata: true, description: true, bulk: false, onChange: markDirty }));
      else if (b.mode === 'binary') {
        area.appendChild(h('div.panel-pad', HD.button(b.binary ? b.binary.split(/[\\/]/).pop() : 'Select file', async () => {
          const [f] = await window.api.openFile({});
          if (f) { b.binary = f; panelChanged(); renderReqPanel(); }
        }, { icon: 'file' }), b.binary ? h('div.muted.mono', b.binary) : null));
      } else if (b.mode === 'graphql') {
        // The schema is asked for like the request is sent: its auth, login and pre-request
        // scripts apply; test scripts don't run on it.
        const introspect = (query) => {
          const { collection, chain } = context();
          const probe = { ...HD.clone(req), method: 'POST', testScript: '', payloads: undefined, body: { mode: 'graphql', graphql: { query, variables: '' } } };
          return window.api.send({
            id: `${tab.id}:schema`, request: probe, chain: chainFor(chain).map((n) => ({ ...n, testScript: '' })),
            collection: collection ? HD.clone(collection) : null, scopes: HD.scopesFor(collection), settings: requestSettings(),
            info: { requestName: `${draft.name} (schema)`, requestId: `${tab.refId || tab.id}:schema` },
          });
        };
        HD.graphqlBody({ area, bar, tab, req, markDirty, introspect });
      }
    };

    const renderSettings = () => {
      const s = req.settings;
      const g = S.ws.settings;
      const tri = (key, label, help, globalVal) => h('div.setting-row',
        h('div', h('div.setting-label', label), h('div.setting-help', help)),
        HD.select([['default', `Default (${globalVal ? 'ON' : 'OFF'})`], ['on', 'ON'], ['off', 'OFF']], s[key] === undefined || s[key] === null ? 'default' : s[key] ? 'on' : 'off', (v) => {
          s[key] = v === 'default' ? null : v === 'on';
          markDirty();
        }, 'select-small'));
      reqPanel.appendChild(h('div.panel-pad.settings-list',
        tri('followRedirects', 'Automatically follow redirects', 'Follow HTTP 3xx responses as redirects.', g.followRedirects !== false),
        tri('verifySSL', 'Enable SSL certificate verification', 'Verify SSL certificates when sending a request.', g.verifySSL !== false),
        tri('sendCookies', 'Send cookies from the cookie jar', 'Attach stored cookies and store new ones.', g.sendCookies !== false),
        h('div.setting-row', h('div', h('div.setting-label', 'Request timeout (ms)'), h('div.setting-help', 'Leave empty to use the global setting. 0 means no timeout.')),
          h('input.input.input-small', { type: 'number', min: 0, value: s.timeout == null ? '' : s.timeout, placeholder: String(g.timeout || 0), oninput: (e) => { s.timeout = e.target.value === '' ? null : Number(e.target.value); markDirty(); } }))));
      const c = context();
      reqPanel.appendChild(HD.healthEditor(req, {
        kind: 'request', collection: c.collection, parents: c.found ? c.found.parents : [], onChange: panelChanged,
        sample: () => ({ request: req, chain: chainFor(context().chain), settings: requestSettings() }),
      }));
    };

    // Response pane.
    const resPane = h('div.res-pane');
    const renderRes = () => {
      if (S.sending.get(tab.id)) {
        sendBtn.textContent = 'Cancel';
        sendBtn.classList.add('btn-cancel');
        const streamed = S.streams.get(tab.id);
        if (streamed && streamed.length) {
          // A text/event-stream response: show events as they arrive, with a way to stop.
          sendBtn.textContent = 'Stop';
          const count = h('span', `Streaming… ${streamed.length} events`);
          const area = h('div.body-area.sse-area');
          HD.clear(resPane).append(h('div.sse-live-bar', h('div.spinner.spinner-small'), count, h('span.spacer'), HD.button('Stop', () => window.api.cancel(tab.id), { small: true })), area);
          const list = HD.renderEventList(area, streamed);
          let shown = streamed.length;
          S.streamViews.set(tab.id, () => {
            const all = S.streams.get(tab.id) || [];
            list.append(all.slice(shown));
            shown = all.length;
            count.textContent = `Streaming… ${all.length} events`;
          });
          return;
        }
        HD.clear(resPane).appendChild(h('div.res-loading', h('div.spinner'), h('div', 'Sending request…'), HD.button('Cancel', () => window.api.cancel(tab.id), { small: true })));
        return;
      }
      S.streamViews.delete(tab.id);
      sendBtn.textContent = 'Send';
      sendBtn.classList.remove('btn-cancel');
      const result = S.responses.get(tab.id);
      if (!result) {
        HD.clear(resPane).appendChild(h('div.res-empty', h('div.res-empty-title', 'Response'), h('div.muted', 'Enter a URL and click Send to get a response'), h('div.muted.small', 'Ctrl/Cmd + Enter sends the request')));
        return;
      }
      HD.renderResponse(resPane, result, ui, {
        onClear: () => { S.responses.delete(tab.id); renderRes(); },
        // Compare: ignoring a header or path is saved on the request, and the answers compared again.
        compareIgnore: result.compare ? async (change) => {
          const ig = (req.compare = req.compare || { ignorePaths: [], ignoreHeaders: [] });
          const list = change.header ? (ig.ignoreHeaders = ig.ignoreHeaders || []) : (ig.ignorePaths = ig.ignorePaths || []);
          const value = change.header || change.path;
          if (change.remove) list.splice(list.indexOf(value), 1);
          else if (!list.includes(value)) list.push(value);
          markDirty();
          result.compare.comparison = await window.api.compareAnswers({
            results: result.compare.results.map((r) => ({ instance: r.instance, instanceId: r.instanceId, response: r.response, error: r.error, tests: r.tests })), ignore: ig,
          });
          renderRes();
        } : null,
        compareIgnored: req.compare || {},
        onSaveExample: tab.refId && result.response ? async () => {
          const found = HD.find(tab.refId);
          if (!found) return;
          const name = await HD.prompt('Save as example', 'Example name', `${result.response.status} ${result.response.statusText}`);
          if (!name) return;
          found.node.examples = found.node.examples || [];
          found.node.examples.push({ id: HD.uid(), name, status: result.response.status, statusText: result.response.statusText, headers: result.response.headers, body: result.response.bodyText || '', request: HD.clone(req) });
          HD.save();
          HD.toast('Example saved', 'success');
          HD.renderActiveTab();
        } : null,
      });
    };

    const showExample = (ex) => {
      const body = h('div.example-view');
      const m = HD.modal({
        title: `Example: ${ex.name}`, body, width: 800,
        buttons: [
          {
            label: 'Delete example', danger: true,
            onClick: async () => {
              const f = HD.find(tab.refId);
              if (!f || !(await HD.confirm('Delete example', `Delete the example "${ex.name}"?`, { danger: true, okLabel: 'Delete' }))) return false;
              f.node.examples = (f.node.examples || []).filter((x) => x.id !== ex.id);
              HD.save();
              HD.renderActiveTab();
              return true;
            },
          },
          {
            label: 'Rename',
            onClick: async () => {
              const n = await HD.prompt('Rename example', 'Name', ex.name);
              if (!n) return false;
              const f = HD.find(tab.refId);
              const target = f && (f.node.examples || []).find((x) => x.id === ex.id);
              if (target) target.name = n;
              HD.save();
              m.close();
              HD.renderActiveTab();
              return true;
            },
          },
          { label: 'Close', primary: true },
        ],
      });
      const res = { status: ex.status, statusText: ex.statusText, headers: ex.headers || [], bodyText: ex.body, contentType: ((ex.headers || []).find(([k]) => /^content-type$/i.test(k)) || [])[1] || '', size: (ex.body || '').length, bodySize: (ex.body || '').length, headersSize: 0, time: 0 };
      HD.renderResponse(body, { response: res, tests: [] }, {}, { onClear: () => {} });
    };

    // Layout.
    const vertical = (S.ws.ui.layout || 'vertical') === 'vertical';
    // Tags, for finding and running requests by what they're for (smoke, orders, admin...).
    const tagsRow = h('div.req-tags', HD.tagInput({ tags: (req.tags = req.tags || []), onChange: () => markDirty(), onTagClick: (t) => HD.filterByTag(t) }));
    // A warning when the request no longer fits its operation in an OpenAPI source's spec.
    const specHost = h('div.spec-host');
    const checkSpec = HD.debounce(async () => {
      const c = await HD.specCheck(req, tab.refId).catch(() => null);
      HD.clear(specHost);
      const banner = HD.specBanner(c);
      if (banner) specHost.appendChild(banner);
    }, 400);
    const reqSection = h('div.req-section', header, tagsRow, specHost, urlBar, reqTabHost, reqPanel);
    updateVersions();
    checkSpec();
    afterEdit = HD.debounce(() => { updateVersions(); checkSpec(); }, 300);
    const split = h(`div.split-handle.${vertical ? 'horizontal' : 'vertical'}`);
    const body = h(`div.request-view.${vertical ? 'layout-v' : 'layout-h'}`, reqSection, split, resPane);
    root.appendChild(body);
    const sizeKey = vertical ? 'reqHeight' : 'reqWidth';
    if (S.ws.ui[sizeKey]) reqSection.style.flexBasis = `${S.ws.ui[sizeKey]}px`;
    let startSize;
    split.addEventListener('mousedown', () => { startSize = vertical ? reqSection.offsetHeight : reqSection.offsetWidth; });
    HD.splitter(split, {
      axis: vertical ? 'y' : 'x',
      onMove: (d) => {
        const total = vertical ? body.offsetHeight : body.offsetWidth;
        const size = Math.max(120, Math.min(total - 120, startSize + d));
        reqSection.style.flexBasis = `${size}px`;
        S.ws.ui[sizeKey] = size;
      },
      onEnd: () => { HD.save(); document.querySelectorAll('.CodeMirror').forEach((c) => c.CodeMirror && c.CodeMirror.refresh()); },
    });

    urlCm = HD.lineEditor(urlHost, {
      value: req.url,
      placeholder: 'Enter URL or paste cURL',
      onEnter: () => send(),
      onChange: (v) => {
        req.url = v;
        HD.syncParamsFromUrl(req);
        updateCompare();
        checkDns();
        markDirty();
        renderReqTabs();
        if ((ui.reqTab || 'params') === 'params' && !reqPanel.contains(document.activeElement)) renderReqPanel();
        HD.renderTabBar();
      },
      onPaste: (text) => {
        if (!/^\s*curl\s/i.test(text)) return false;
        window.api.importCurl(text).then((parsed) => {
          Object.assign(req, parsed, { preRequestScript: req.preRequestScript, testScript: req.testScript, description: req.description, settings: req.settings });
          if (!draft.name || draft.name === 'Untitled Request') draft.name = parsed.url.replace(/^https?:\/\//, '').split('?')[0].slice(0, 60);
          markDirty();
          HD.renderActiveTab();
          HD.renderTabBar();
          HD.toast('Imported cURL command', 'success');
        }).catch((e) => HD.toast(`Could not parse cURL: ${e.message}`, 'error'));
        return true;
      },
    });

    renderReqTabs();
    renderReqPanel();
    S.resRenderers.set(tab.id, renderRes);
    renderRes();

    // ---- Send ---------------------------------------------------------------------------------

    // The app's settings with this request's own overrides.
    const requestSettings = () => {
      const g = S.ws.settings;
      const o = req.settings || {};
      const pick = (k) => (o[k] === undefined || o[k] === null ? g[k] : o[k]);
      return { ...g, followRedirects: pick('followRedirects'), verifySSL: pick('verifySSL'), sendCookies: pick('sendCookies'), timeout: o.timeout == null ? g.timeout : o.timeout, tunnelId: HD.tunnelIdFor(HD.activeEnvironment()) };
    };
    const chainFor = (chain) => chain.map((n) => ({ id: n.id, name: n.name, auth: n.auth, preRequestScript: n.preRequestScript, testScript: n.testScript, dependency: n.dependency, health: n.health }));

    // Sends the request to every healthy instance of the service in its URL and compares the answers.
    const compare = async () => {
      let target = comparable();
      if (!target || S.sending.get(tab.id)) return;
      // The instances as the registry knows them now, not as of the last sync.
      if (!target.dns) {
        const src = HD.discoverySources().find((x) => x.id === target.pool.sourceId);
        if (src && !(await HD.syncDiscovery(src, { silent: true }))) HD.toast(`Could not refresh ${src.name}; comparing the instances from its last sync`, 'warn', 6000);
        target = comparable();
        updateCompare();
        if (!target) { HD.toast('Fewer than two healthy instances are left after refreshing: nothing to compare', 'warn', 6000); return; }
      }
      const method = String(req.method || 'GET').toUpperCase();
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !(await HD.confirm(`Send to every ${target.dns ? 'address' : 'instance'}`,
        `This ${method} will be sent ${target.count} times, once to each ${target.dns ? 'address' : 'instance'} of ${target.service}, so whatever it changes is changed ${target.count} times.`,
        { okLabel: `Send ${target.count} times` }))) return;
      const { collection, chain } = context();
      const scopes = HD.scopesFor(collection);
      S.sending.set(tab.id, true);
      HD.renderTabBar();
      if (HD.currentTab() === tab) (S.resRenderers.get(tab.id) || renderRes)();
      let result;
      try {
        const out = await window.api.compareInstances({
          id: tab.id, request: HD.clone(req), chain: chainFor(chain), collection: collection ? HD.clone(collection) : null,
          scopes, settings: requestSettings(), info: { requestName: draft.name, requestId: tab.refId || tab.id }, variable: target.variable, dns: !!target.dns,
        });
        if (out.savedScopes) HD.applyScopes(scopes, out.savedScopes, collection);
        const base = out.results[out.comparison.baseline];
        result = { ...base, compare: { variable: out.variable, dns: out.dns, service: out.service, comparison: out.comparison, results: out.results, shown: out.comparison.baseline } };
        ui.resTab = 'compare';
      } catch (e) {
        result = { error: HD.cleanErr(e), tests: [] };
      }
      S.sending.delete(tab.id);
      S.responses.set(tab.id, result);
      HD.addHistory({
        name: `${draft.name} (compare)`, method: req.method, url: req.url, status: result.response ? result.response.status : null, time: Date.now(),
        duration: result.response ? result.response.time : null, request: HD.clone(req), collectionId: collection ? collection.id : null, requestId: tab.refId || null, error: result.error || null,
      });
      HD.renderTabBar();
      if (HD.currentTab() === tab) (S.resRenderers.get(tab.id) || renderRes)();
    };

    // `payloadIndex` sends with that payload ("Send with this"), whatever the payloads mode.
    const send = async (payloadIndex) => {
      HD.pinTab(tab); // its response would be lost if the next click replaced it
      if (S.sending.get(tab.id)) { window.api.cancel(tab.id); return; }
      if (!req.url.trim()) { HD.toast('Enter a request URL', 'warn'); return; }
      const { collection, chain } = context();
      const scopes = HD.scopesFor(collection);
      const settings = requestSettings();
      S.sending.set(tab.id, true);
      S.streams.set(tab.id, []);
      HD.renderTabBar();
      if (HD.currentTab() === tab) (S.resRenderers.get(tab.id) || renderRes)();
      let result;
      try {
        result = await window.api.send({
          id: tab.id,
          request: HD.clone(req),
          chain: chainFor(chain),
          collection: collection ? HD.clone(collection) : null,
          scopes,
          settings,
          info: { requestName: draft.name, requestId: tab.refId || tab.id, payloadIndex: Number.isInteger(payloadIndex) ? payloadIndex : undefined },
        });
      } catch (e) {
        result = { error: e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), tests: [] };
      }
      S.sending.delete(tab.id);
      S.streams.delete(tab.id);
      S.streamViews.delete(tab.id);
      for (const l of result.logs || []) HD.log(l.level, l.message, { request: draft.name });
      if (result.scopes) HD.applyScopes(scopes, result.scopes, collection);
      S.responses.set(tab.id, result);
      if (!result.skipped) { HD.recordVersion(tab, req, result); updateVersions(); }
      HD.addHistory({
        name: draft.name, method: req.method, url: result.sentRequest ? result.sentRequest.url : req.url,
        status: result.response ? result.response.status : null, time: Date.now(), duration: result.response ? result.response.time : null,
        request: HD.clone(req), collectionId: collection ? collection.id : null, requestId: tab.refId || null, error: result.error || null,
      });
      HD.renderTabBar();
      if (HD.currentTab() === tab) {
        (S.resRenderers.get(tab.id) || renderRes)();
        HD.refreshVarHighlights();
      }
      if (result.skipped) HD.toast('Request skipped by pm.execution.skipRequest()', 'info');
    };
    S.senders.set(tab.id, send);
    HD.trackEdits(tab);
  };

  function inheritedAuth(chain) {
    for (let i = chain.length - 1; i >= 0; i--) {
      const a = chain[i].auth;
      if (a && a.type && a.type !== 'inherit') return { auth: a, from: chain[i].name };
    }
    return { auth: { type: 'none' }, from: null };
  }

  // ---- Shared editors (also used by collection/folder views) --------------------------------

  HD.scriptEditor = (obj, field, snippets, onChange, help) => {
    const wrap = h('div.script-editor');
    const edHost = h('div.script-code');
    const side = h('div.script-snippets',
      h('div.snippets-help', help),
      h('div.snippets-title', 'Snippets'),
      snippets.map(([label, code]) => h('button.snippet', {
        type: 'button',
        onclick: () => {
          const cur = cm.getValue();
          cm.replaceRange((cur && !cur.endsWith('\n') ? '\n' : '') + code + '\n', CodeMirror.Pos(cm.lastLine()));
          cm.focus();
        },
      }, label)));
    wrap.append(edHost, side);
    const cm = HD.editor(edHost, { value: obj[field] || '', mode: 'javascript', onChange: (v) => { obj[field] = v; onChange(); } });
    return wrap;
  };

  HD.authEditor = (auth, { onChange, inheritFrom, allowInherit, scopes }) => {
    const root = h('div.auth-editor');
    const render = () => {
      HD.clear(root);
      const types = AUTH_TYPES.filter(([t]) => allowInherit || t !== 'inherit');
      const left = h('div.auth-type',
        h('label.field', h('span', 'Type'), HD.select(types, auth.type || 'none', (v) => { auth.type = v; render(); onChange(); })),
        h('div.muted.small', authHelp(auth.type)));
      const right = h('div.auth-fields');
      const t = auth.type || 'none';
      const cfg = (auth[t] = auth[t] || {});
      const field = (key, label, { type = 'text', placeholder = '', options, rerender } = {}) => h('label.field', h('span', label), options
        ? HD.select(options, cfg[key] || options[0][0], (v) => { cfg[key] = v; onChange(); if (rerender) render(); })
        : (type === 'password' ? HD.revealable : (x) => x)(h('input.input', { type, value: cfg[key] || '', placeholder, spellcheck: 'false', oninput: (e) => { cfg[key] = e.target.value; onChange(); } })));

      if (t === 'inherit') {
        const inh = inheritFrom ? inheritFrom() : { auth: { type: 'none' } };
        right.appendChild(h('div.info-box', inh.from
          ? `This request is using ${labelOf(inh.auth.type)} from "${inh.from}".`
          : 'This request is not inheriting any authorization helper. Save it to a collection and configure auth there.'));
      } else if (t === 'none') right.appendChild(h('div.info-box', 'This request does not use any authorization.'));
      else if (t === 'basic') right.append(field('username', 'Username'), field('password', 'Password', { type: 'password' }));
      else if (t === 'bearer') right.append(field('token', 'Token', { placeholder: '{{token}}' }));
      else if (t === 'digest') right.append(field('username', 'Username'), field('password', 'Password', { type: 'password' }), h('div.muted.small', 'The request is sent once to obtain the challenge, then retried with the digest response.'));
      else if (t === 'apikey') right.append(field('key', 'Key'), field('value', 'Value'), field('in', 'Add to', { options: [['header', 'Header'], ['query', 'Query Params']] }));
      else if (t === 'awsv4') right.append(field('accessKey', 'AccessKey'), field('secretKey', 'SecretKey', { type: 'password' }), field('region', 'AWS Region', { placeholder: 'us-east-1' }), field('service', 'Service Name', { placeholder: 'execute-api' }), field('sessionToken', 'Session Token'));
      else if (t === 'oauth2') {
        const grant = cfg.grantType || 'client_credentials';
        const signIn = ['authorization_code', 'authorization_code_with_pkce', 'implicit'].includes(grant);
        const cleanError = (e) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
        const store = (tok) => {
          cfg.accessToken = tok.access_token;
          if (tok.refresh_token) cfg.refreshToken = tok.refresh_token;
          cfg.tokenExpiresAt = tok.expires_in ? Date.now() + tok.expires_in * 1000 : '';
          if (tok.token_type && !cfg.headerPrefix) cfg.headerPrefix = /bearer/i.test(tok.token_type) ? 'Bearer' : tok.token_type;
          onChange();
          render();
          HD.toast(`Token received${tok.expires_in ? ` (expires in ${tok.expires_in >= 120 ? `${Math.round(tok.expires_in / 60)} minutes` : `${tok.expires_in} seconds`})` : ''}`, 'success');
        };
        const expiry = cfg.accessToken && cfg.tokenExpiresAt
          ? (cfg.tokenExpiresAt > Date.now() ? `Expires ${new Date(cfg.tokenExpiresAt).toLocaleString()}` : 'Expired')
          : null;
        const getToken = HD.button(signIn ? 'Sign In and Get Token' : 'Get New Access Token', async () => {
          const need = signIn ? [['authUrl', 'Auth URL'], ['callbackUrl', 'Callback URL'], ['clientId', 'Client ID']] : [['accessTokenUrl', 'Access Token URL']];
          if (grant !== 'implicit' && signIn) need.push(['accessTokenUrl', 'Access Token URL']);
          const missing = need.find(([k]) => !cfg[k]);
          if (missing) { HD.toast(`Enter the ${missing[1]}`, 'warn'); return; }
          getToken.disabled = true;
          if (signIn) HD.toast(cfg.useBrowser ? 'Finish signing in in your browser…' : 'Finish signing in in the window that opened…', 'info');
          try {
            store(await window.api.getOAuth2Token({ config: { ...cfg, grantType: grant }, scopes: scopes ? scopes() : {}, settings: S.ws.settings }));
          } catch (e) {
            HD.toast(cleanError(e), 'error', 6000);
          } finally { getToken.disabled = false; }
        }, { primary: true });
        right.append(...[
          field('accessToken', 'Access Token', { placeholder: 'Paste a token or get a new one below' }),
          expiry || cfg.refreshToken ? h('div.token-status',
            expiry ? h(`span${expiry === 'Expired' ? '.text-error' : '.muted'}`, expiry) : null,
            cfg.refreshToken ? HD.button('Refresh Token', async () => {
              try { store(await window.api.refreshOAuth2Token({ config: cfg, scopes: scopes ? scopes() : {}, settings: S.ws.settings })); } catch (e) { HD.toast(cleanError(e), 'error', 6000); }
            }, { small: true }) : null,
            HD.button('Clear Token', () => { cfg.accessToken = ''; cfg.refreshToken = ''; cfg.tokenExpiresAt = ''; onChange(); render(); }, { small: true, ghost: true })) : null,
          field('headerPrefix', 'Header Prefix', { placeholder: 'Bearer' }),
          field('addTo', 'Add token to', { options: [['header', 'Request Headers'], ['query', 'Query Params']] }),
          h('div.section-title', 'Configure New Token'),
          field('grantType', 'Grant Type', {
            rerender: true,
            options: [['authorization_code_with_pkce', 'Authorization Code (with PKCE)'], ['authorization_code', 'Authorization Code'], ['implicit', 'Implicit'], ['client_credentials', 'Client Credentials'], ['password', 'Password Credentials']],
          }),
          signIn ? field('authUrl', 'Auth URL', { placeholder: 'https://auth.example.com/authorize' }) : null,
          grant !== 'implicit' ? field('accessTokenUrl', 'Access Token URL', { placeholder: 'https://auth.example.com/oauth/token' }) : null,
          signIn ? field('callbackUrl', 'Callback URL', { placeholder: cfg.useBrowser ? 'http://127.0.0.1:8765/callback' : 'https://httpdash.com/oauth/callback' }) : null,
          signIn ? h('label.check-field', h('input', { type: 'checkbox', checked: !!cfg.useBrowser, onchange: (e) => { cfg.useBrowser = e.target.checked; onChange(); render(); } }),
            h('span', 'Sign in with my browser'), h('span.muted.small', cfg.useBrowser
              ? 'HttpDash listens on the callback URL, which must be on this computer with a port, e.g. http://127.0.0.1:8765/callback.'
              : 'Signs in in an HttpDash window. Any callback URL registered with the provider works; HttpDash catches the redirect.')) : null,
          field('clientId', 'Client ID'),
          grant !== 'implicit' ? field('clientSecret', grant === 'authorization_code_with_pkce' ? 'Client Secret (optional)' : 'Client Secret', { type: 'password' }) : null,
          grant === 'authorization_code_with_pkce' ? field('pkceMethod', 'Code Challenge Method', { options: [['S256', 'SHA-256'], ['plain', 'Plain']] }) : null,
          field('scope', 'Scope', { placeholder: 'e.g. openid profile read:orders' }),
          field('audience', 'Audience (optional)', { placeholder: 'e.g. https://api.example.com (Auth0)' }),
          grant === 'password' ? field('username', 'Username') : null,
          grant === 'password' ? field('password', 'Password', { type: 'password' }) : null,
          grant !== 'implicit' ? field('clientAuth', 'Client Authentication', { options: [['header', 'Send as Basic Auth header'], ['body', 'Send client credentials in body']] }) : null,
          h('div.oauth-actions', getToken,
            signIn && !cfg.useBrowser ? HD.button('Sign Out of Providers', async () => {
              await window.api.clearOAuth2Sessions();
              HD.toast('Signed out of every provider used in the sign-in window', 'success');
            }, { ghost: true, title: 'Clears cookies from the sign-in window, so the next sign-in asks for your account again' }) : null),
        ].filter(Boolean)); // hidden fields are null, which append() would show as text
      }
      root.append(left, right);
    };
    render();
    return root;
  };

  const labelOf = (t) => (AUTH_TYPES.find(([x]) => x === t) || [t, t])[1];
  function authHelp(t) {
    return {
      inherit: 'Uses the authorization of the nearest parent folder or collection.',
      none: '',
      basic: 'Sends an Authorization header with base64-encoded username:password.',
      bearer: 'Sends an "Authorization: Bearer <token>" header.',
      apikey: 'Sends a key/value pair as a header or query parameter.',
      digest: 'HTTP Digest authentication (MD5 / SHA-256, qop=auth).',
      oauth2: 'Sends an OAuth 2.0 access token. Get one by signing in (authorization code, with or without PKCE, or implicit) or with client credentials or a password.',
      awsv4: 'Signs the request with AWS Signature Version 4.',
    }[t] || '';
  }
})();
