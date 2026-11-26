'use strict';

/* Collection, folder, environment, globals and runner views. */
(() => {
  const { h } = HD;
  const S = HD.S;
  HD.views = HD.views || {};

  // An edit keeps a preview tab open.
  const touch = () => { HD.pinTab(HD.currentTab()); HD.save(); };

  // ---- Collection & folder ------------------------------------------------------------------

  const containerView = (tab, root, kind) => {
    const found = HD.find(tab.refId);
    if (!found) {
      root.appendChild(h('div.empty-state', `This ${kind} no longer exists.`));
      return;
    }
    const node = found.node;
    tab.ui = tab.ui || {};
    const ui = tab.ui;
    HD.variableInfo = () => HD.variableInfoFor(found.collection);

    const tabs = [
      { id: 'overview', label: 'Overview' },
      { id: 'auth', label: 'Authorization' },
      { id: 'pre', label: 'Pre-request Script', dot: !!(node.preRequestScript || '').trim() },
      { id: 'tests', label: 'Tests', dot: !!(node.testScript || '').trim() },
      { id: 'health', label: 'Health', dot: !!(node.health && node.health.mode === 'enabled') },
    ];
    if (kind === 'collection') tabs.push({ id: 'variables', label: 'Variables', badge: (node.variables || []).filter((v) => v.key).length || null }, { id: 'mock', label: 'Mock server' });

    const panel = h('div.req-panel');
    const strip = h('div');
    const renderStrip = () => HD.clear(strip).appendChild(HD.tabStrip(tabs, ui.sub || 'overview', (id) => { ui.sub = id; renderStrip(); renderPanel(); }));
    const renderPanel = () => {
      HD.clear(panel);
      const t = ui.sub || 'overview';
      if (t === 'overview') {
        panel.appendChild(h('div.panel-pad.overview',
          h('div.overview-stats',
            h('div.stat', h('div.stat-value', String(HD.countRequests(node))), h('div.stat-label', 'Requests')),
            h('div.stat', h('div.stat-value', String((node.items || []).filter((i) => i.type === 'folder').length)), h('div.stat-label', 'Folders')),
            h('div.stat', h('div.stat-value', HD.AUTH_TYPES.find(([x]) => x === (node.auth || {}).type)?.[1] || 'None'), h('div.stat-label', 'Authorization'))),
          h('label.field', h('span', 'Description'),
            h('textarea.input.docs-input', { value: node.description || '', placeholder: `Add a description for this ${kind}…`, oninput: (e) => { node.description = e.target.value; touch(); } })),
          h('div.button-row',
            HD.button(`Run ${kind}`, () => HD.openRunner(found.collection.id, kind === 'folder' ? node.id : null), { primary: true, icon: 'play' }),
            kind === 'collection' ? HD.button('Export', () => window.api.exportCollection(node), { icon: 'upload' }) : null,
            HD.button('Add request', () => { const r = HD.newRequestItem(); node.items.push(r); touch(); HD.renderSidebar(); HD.openRequest(r.id); }, { icon: 'plus' }),
            HD.button('Add folder', () => { node.items.push(HD.newFolder()); touch(); HD.renderSidebar(); renderPanel(); }, { icon: 'folder' }))));
      } else if (t === 'auth') {
        panel.appendChild(HD.authEditor(node.auth = node.auth || { type: kind === 'collection' ? 'none' : 'inherit' }, {
          onChange: () => { touch(); },
          allowInherit: kind === 'folder',
          inheritFrom: () => {
            const chain = [found.collection, ...found.parents];
            for (let i = chain.length - 1; i >= 0; i--) if (chain[i].auth && chain[i].auth.type !== 'inherit') return { auth: chain[i].auth, from: chain[i].name };
            return { auth: { type: 'none' }, from: null };
          },
          scopes: () => HD.scopesFor(found.collection),
        }));
        panel.appendChild(h('div.muted.small.panel-pad', `Requests set to "Inherit auth from parent" will use this ${kind}'s authorization.`));
        panel.appendChild(HD.dependencyEditor(node, { kind, collection: found.collection, parents: found.parents, selfId: null, onChange: touch }));
      } else if (t === 'pre') {
        panel.appendChild(HD.scriptEditor(node, 'preRequestScript', [
          ['Set an environment variable', "pm.environment.set('variable_key', 'variable_value');"],
          ['Add a header to every request', "pm.request.headers.upsert({ key: 'X-Request-Id', value: pm.variables.replaceIn('{{$guid}}') });"],
          ['Log request', "console.log(pm.info.requestName, pm.request.method, pm.request.url.toString());"],
        ], () => { touch(); renderStrip(); }, `This script runs before every request in this ${kind}.`));
      } else if (t === 'tests') {
        panel.appendChild(HD.scriptEditor(node, 'testScript', [
          ['Status code is 2xx', "pm.test('Status code is 2xx', () => {\n  pm.response.to.be.success;\n});"],
          ['Response time below 1s', "pm.test('Response time below 1s', () => {\n  pm.expect(pm.response.responseTime).to.be.below(1000);\n});"],
        ], () => { touch(); renderStrip(); }, `This script runs after every request in this ${kind}.`));
      } else if (t === 'health') {
        panel.appendChild(HD.healthEditor(node, {
          kind, collection: found.collection, parents: found.parents, onChange: () => { touch(); renderStrip(); },
          // A path is read on a request's host: the first request in this folder or collection.
          sample: () => {
            let first = null;
            HD.walk(node.items || [], (it, parents) => { if (!first && it.type === 'request') first = { it, parents }; });
            if (!first) return null;
            const above = kind === 'collection' ? [node] : [found.collection, ...found.parents, node];
            return { request: first.it.request, chain: [...above, ...first.parents].map((n) => ({ id: n.id, name: n.name, auth: n.auth })), settings: HD.S.ws.settings };
          },
        }));
      } else if (t === 'mock') {
        HD.renderMockPanel(panel, node);
      } else if (t === 'variables') {
        node.variables = node.variables || [];
        panel.appendChild(h('div.panel-pad', h('div.muted.small', 'Collection variables are available to every request in this collection. Environment variables override them.')));
        panel.appendChild(HD.kvTable({ rows: node.variables, secret: true, onChange: () => { touch(); HD.refreshVarHighlights(); } }));
      }
    };

    const title = HD.editableName(h('input.title-input', { 'aria-label': 'Name', value: node.name, spellcheck: 'false', oninput: (e) => { node.name = e.target.value; tab.title = node.name; touch(); HD.renderSidebar(); HD.renderTabBar(); } }));
    root.appendChild(h('div.container-view',
      h('div.req-header', h('div.breadcrumb', h('span.kind-label', kind === 'collection' ? 'Collection' : 'Folder'), found.parents.length || kind === 'folder' ? h('span.crumb', found.collection.name) : null, ...found.parents.map((p) => h('span.crumb', p.name)), title)),
      strip, panel));
    renderStrip();
    renderPanel();
  };

  HD.views.collection = (tab, root) => containerView(tab, root, 'collection');
  HD.views.folder = (tab, root) => containerView(tab, root, 'folder');

  // ---- Environments & globals -----------------------------------------------------------------

  HD.views.environment = (tab, root) => {
    const env = S.ws.environments.find((e) => e.id === tab.refId);
    if (!env) {
      root.appendChild(h('div.empty-state', 'This environment no longer exists.'));
      return;
    }
    HD.variableInfo = () => HD.variableInfoFor(null);
    const active = S.ws.activeEnvironmentId === env.id;
    tab.ui = tab.ui || {};
    // Variables, or the diagram of where its requests go (diagram.js).
    const page = tab.ui.envPage || 'variables';
    const pages = HD.tabStrip([{ id: 'variables', label: 'Variables' }, { id: 'diagram', label: 'Diagram' }], page, (id) => { tab.ui.envPage = id; HD.save(); HD.renderActiveTab(); });
    const header = h('div.req-header',
        h('div.breadcrumb', h('span.kind-label', 'Environment'), HD.editableName(h('input.title-input', { 'aria-label': 'Name', value: env.name, spellcheck: 'false', oninput: (e) => { env.name = e.target.value; tab.title = env.name; touch(); HD.renderSidebar(); HD.renderTabBar(); HD.renderEnvSelect(); } }))),
        h('div.req-header-actions',
          active ? h('span.pill', 'Active') : HD.button('Set active', () => { S.ws.activeEnvironmentId = env.id; touch(); HD.renderEnvSelect(); HD.renderSidebar(); HD.renderActiveTab(); }, { small: true }),
          HD.button('Export', () => window.api.exportEnvironment(env), { small: true, icon: 'upload' })));
    if (page === 'diagram') {
      root.appendChild(h('div.env-diagram-page', header, h('div.env-pages', pages), HD.envDiagram(tab, env)));
      return;
    }
    root.appendChild(h('div.container-view',
      header,
      h('div.env-pages', pages),
      HD.discoveryBannerFor(env),
      h('div.panel-pad.env-color-row',
        h('span.small', 'Color'),
        h('div.env-swatches', { role: 'radiogroup', 'aria-label': 'Environment color' }, HD.ENV_COLORS.map(([c, label]) => h(`button.env-swatch.env-${c || 'none'}`, {
          type: 'button', role: 'radio', title: label, 'aria-label': label, 'aria-checked': String((env.color || '') === c),
          class: (env.color || '') === c ? 'selected' : '',
          onclick: () => { if (c) env.color = c; else delete env.color; touch(); HD.renderEnvSelect(); HD.renderSidebar(); HD.renderActiveTab(); },
        }))),
        h('span.muted.small', 'While this environment is active, the top and bottom bars take a faint tint of it. Red for production is a good habit.')),
      HD.envTunnelRow(env, touch),
      h('div.panel-pad', h('div.muted.small', 'Reference variables with {{name}} in URLs, headers, bodies and auth fields. Mark sensitive values as "secret" to mask them.')),
      HD.kvTable({ rows: env.values, secret: true, onChange: () => { touch(); HD.refreshVarHighlights(); } })));
  };

  HD.views.globals = (tab, root) => {
    HD.variableInfo = () => HD.variableInfoFor(null);
    root.appendChild(h('div.container-view',
      h('div.req-header', h('div.breadcrumb', h('span.kind-label', 'Globals'), h('span.title-static', 'Global variables')),
        h('div.req-header-actions', HD.button('Export', () => window.api.exportGlobals(S.ws.globals), { small: true, icon: 'upload' }))),
      h('div.panel-pad', h('div.muted.small', 'Globals are available everywhere and have the lowest precedence: collection, environment and data variables override them.')),
      HD.kvTable({ rows: S.ws.globals, secret: true, onChange: () => { touch(); HD.refreshVarHighlights(); } })));
  };

  // ---- Runner -------------------------------------------------------------------------------

  const runs = new Map(); // tabId -> { results, summary, running, events }
  const starters = new Map(); // tabId -> the start function of that Runner tab's view
  let runningTab = null;
  // For the HttpDash API (ai.js): a Runner tab's run, and starting it as its Run button does.
  HD.runnerRun = (tabId) => runs.get(tabId) || null;
  HD.startRunnerTab = (tabId) => {
    const start = starters.get(tabId);
    if (!start) throw new Error('The Runner is not open');
    return start();
  };
  window.api.onRunnerEvent((evt) => {
    const run = runningTab && runs.get(runningTab);
    if (!run) return;
    if (evt.type === 'request-done') run.results.push(evt);
    if (evt.type === 'iteration') run.iteration = evt.iteration;
    if (evt.type === 'request-start') run.current = evt.name;
    if (evt.type === 'console') HD.log(evt.level, evt.message, { request: evt.name, runner: true });
    if (evt.type === 'done') run.summary = evt.summary;
    const tab = HD.currentTab();
    if (tab && tab.id === runningTab && run.rerender) run.rerender();
  });

  /**
   * The requests a run includes: the folder being run as a tree, with a checkbox on every request and
   * folder (a folder's checks or unchecks everything in it), a filter by name, method, URL or folder,
   * and All / None for what the filter shows. cfg.excluded holds the ids left out.
   */
  function requestPicker(cfg, col, runBtn) {
    const ui = (cfg.pickerUi = cfg.pickerUi || { collapsed: {} });
    ui.query = ui.query || { tokens: [], text: ui.filter || '' };
    const scope = col && cfg.folderId ? HD.find(cfg.folderId) : null;
    const items = col ? (scope && scope.node.items ? scope.node.items : col.items) : [];
    const all = [];
    HD.walk(items, (it, parents) => { if (it.type === 'request') all.push({ it, path: parents.map((p) => p.name).join(' / ') }); });
    const count = h('span.muted.small');
    const tree = h('div.runner-reqs', { role: 'tree' });
    const label = runBtn.querySelector('span');
    const q = () => HD.queryActive(ui.query);
    // The same search as the sidebar (tags, methods, URLs, names), and typed text also finds folders.
    const vars = HD.searchVars(col);
    const matches = (it, path) => !q() || HD.matchRequest(it, ui.query, { path: [path], vars });
    const included = (it) => !cfg.excluded[it.id];
    const set = (list, on) => { for (const it of list) { if (on) delete cfg.excluded[it.id]; else cfg.excluded[it.id] = true; } HD.save(); draw(); };
    // The requests below a folder that the filter shows.
    const shownIn = (folder, path) => {
      const out = [];
      HD.walk(folder.items || [], (it, parents) => {
        if (it.type === 'request' && matches(it, [path, ...parents.map((p) => p.name)].filter(Boolean).join(' / '))) out.push(it);
      });
      return out;
    };
    const draw = () => {
      HD.clear(tree);
      const rows = [];
      const walk = (list, path, depth) => {
        for (const it of list) {
          if (it.type === 'folder') {
            const inside = shownIn(it, path ? `${path} / ${it.name}` : it.name);
            if (!inside.length) continue;
            const on = inside.filter(included).length;
            const box = h('input', { type: 'checkbox', checked: on === inside.length, onchange: (e) => set(inside, e.target.checked) });
            box.indeterminate = on > 0 && on < inside.length;
            const open = !ui.collapsed[it.id] || !!q();
            rows.push(h('div.runner-folder', { role: 'treeitem', 'aria-expanded': String(open), style: `padding-left:${depth * 14}px` },
              h('button.runner-twisty', { type: 'button', title: open ? 'Collapse' : 'Expand', onclick: () => { ui.collapsed[it.id] = open; HD.save(); draw(); } }, HD.icon('chevron')),
              h('label.check', box, HD.icon('folder'), h('span.runner-req-name', it.name), h('span.muted.small', `${on}/${inside.length}`))));
            if (open) walk(it.items || [], path ? `${path} / ${it.name}` : it.name, depth + 1);
          } else if (it.type === 'request' && matches(it, path)) {
            rows.push(h('label.check.runner-req', { role: 'treeitem', style: `padding-left:${depth * 14 + 22}px`, title: it.request.url || '' },
              h('input', { type: 'checkbox', checked: included(it), onchange: (e) => set([it], e.target.checked) }),
              h(`span.method-tag.${HD.methodClass(it.request.method)}`, it.request.method.slice(0, 6)),
              h('span.runner-req-name', it.name),
              (it.request.tags || []).length ? h('span.tree-tags', it.request.tags.slice(0, 2).map((t) => h('span.tree-tag', t))) : null));
          }
        }
      };
      walk(items, '', 0);
      if (!rows.length) rows.push(h('div.muted.small.runner-none', all.length ? 'No request matches the filter.' : 'No requests here.'));
      tree.append(...rows);
      const n = all.filter(({ it }) => included(it)).length;
      count.textContent = `${n} of ${all.length} selected`;
      if (!runBtn.classList.contains('btn-danger')) {
        if (label && col) label.textContent = n === all.length ? `Run ${col.name}` : `Run ${n} request${n === 1 ? '' : 's'}`;
        runBtn.disabled = !col || !n;
      }
    };
    const shown = () => all.filter(({ it, path }) => matches(it, path)).map(({ it }) => it);
    const section = h('div.runner-picker',
      h('div.section-title', 'Requests', h('span.spacer'), count),
      h('div.runner-picker-bar',
        HD.searchBox({ query: ui.query, onChange: () => { HD.save(); draw(); }, placeholder: 'Filter: name, URL, method, tag or folder', className: 'runner-filter' }),
        HD.button('All', () => set(shown(), true), { ghost: true, small: true, title: 'Select the requests shown' }),
        HD.button('None', () => set(shown(), false), { ghost: true, small: true, title: 'Leave out the requests shown' })),
      tree);
    draw();
    return { section };
  }

  HD.views.runner = (tab, root) => {
    const cfg = (tab.runner = tab.runner || { iterations: 1, delay: 0, persist: true, stopOnFailure: false, useCookies: true, environmentId: S.ws.activeEnvironmentId, excluded: {} });
    cfg.excluded = cfg.excluded || {};
    if (!cfg.collectionId && S.ws.collections[0]) cfg.collectionId = S.ws.collections[0].id;
    // Its environment deleted since: the collection's own (its discovery source's), else the one selected, never a
    // silent "No environment" whose variables resolve to nothing. No environment chosen on purpose stays so.
    if (cfg.environmentId && !S.ws.environments.some((e) => e.id === cfg.environmentId)) {
      cfg.environmentId = HD.environmentForCollection(cfg.collectionId) || S.ws.activeEnvironmentId || null;
      HD.save();
    }
    const run = runs.get(tab.id) || { results: [] };
    runs.set(tab.id, run);
    HD.variableInfo = () => ({});

    const col = S.ws.collections.find((c) => c.id === cfg.collectionId);
    const left = h('div.runner-config');
    const right = h('div.runner-results');
    root.appendChild(h('div.runner-view', left, right));

    // Config.
    const folders = [];
    if (col) HD.walk(col.items, (it, parents) => { if (it.type === 'folder') folders.push([it.id, [...parents.map((p) => p.name), it.name].join(' / ')]); });
    const rerender = () => { HD.clear(root); HD.views.runner(tab, root); };
    const runBtn = run.running
      ? HD.button('Stop', () => window.api.stopRun(), { danger: true, icon: 'stop' })
      : HD.button(`Run ${col ? col.name : ''}`, () => start(), { primary: true, icon: 'play', disabled: !col });
    const picker = requestPicker(cfg, col, runBtn);
    left.append(
      h('div.section-title', 'Run configuration'),
      h('label.field', h('span', 'Collection'), HD.select([['', '— Select —'], ...S.ws.collections.map((c) => [c.id, c.name])], cfg.collectionId || '', (v) => { cfg.collectionId = v; cfg.folderId = null; cfg.excluded = {}; const own = HD.environmentForCollection(v); if (own) cfg.environmentId = own; HD.save(); rerender(); })),
      col ? h('label.field', h('span', 'Folder'), HD.select([['', 'Entire collection'], ...folders], cfg.folderId || '', (v) => { cfg.folderId = v || null; HD.save(); rerender(); })) : null,
      h('label.field', h('span', 'Environment'), HD.select([['', 'No environment'], ...S.ws.environments.map((e) => [e.id, e.name])], cfg.environmentId || '', (v) => { cfg.environmentId = v || null; HD.save(); })),
      h('div.field-row',
        h('label.field', h('span', 'Iterations'), h('input.input', { type: 'number', min: 1, value: cfg.iterations, oninput: (e) => { cfg.iterations = Math.max(1, Number(e.target.value) || 1); HD.save(); } })),
        h('label.field', { title: 'Waits this long before every request after the first, across iterations too' }, h('span', 'Gap between requests (ms)'), h('input.input', { type: 'number', min: 0, value: cfg.delay, oninput: (e) => { cfg.delay = Math.max(0, Number(e.target.value) || 0); HD.save(); } }))),
      h('label.field', h('span', 'Data file (CSV or JSON)'),
        h('div.button-row',
          HD.button(cfg.dataFile ? `${cfg.dataFile} (${(cfg.data || []).length} rows)` : 'Select file', async () => {
            const [f] = await window.api.openFile({ filters: [{ name: 'Data', extensions: ['csv', 'json'] }] });
            if (!f) return;
            try {
              const d = await window.api.readDataFile(f);
              cfg.dataFile = d.file;
              cfg.data = d.rows;
              cfg.iterations = d.rows.length || 1;
              HD.save();
              rerender();
            } catch (e) { HD.toast(`Could not read data file: ${e.message}`, 'error'); }
          }, { small: true, icon: 'file' }),
          cfg.dataFile ? HD.button('', () => { cfg.dataFile = null; cfg.data = null; HD.save(); rerender(); }, { icon: 'x', ghost: true, small: true, title: 'Remove data file' }) : null,
          cfg.data && cfg.data.length ? HD.button('Preview', () => previewData(cfg.data), { ghost: true, small: true }) : null)),
      h('label.check', h('input', { type: 'checkbox', checked: cfg.persist, onchange: (e) => { cfg.persist = e.target.checked; HD.save(); } }), 'Persist variable changes after the run'),
      h('label.check', h('input', { type: 'checkbox', checked: cfg.useCookies, onchange: (e) => { cfg.useCookies = e.target.checked; HD.save(); } }), 'Use the cookie jar'),
      h('label.check', h('input', { type: 'checkbox', checked: cfg.stopOnFailure, onchange: (e) => { cfg.stopOnFailure = e.target.checked; HD.save(); } }), 'Stop run on first failure'),
      picker.section,
      h('div.runner-start', runBtn));

    // Results.
    run.rerender = () => renderResults();
    const renderResults = () => {
      HD.clear(right);
      const results = run.results;
      const tests = results.flatMap((r) => r.tests);
      const passed = tests.filter((t) => t.passed && !t.skipped).length;
      const failed = tests.filter((t) => !t.passed).length;
      const errors = results.filter((r) => r.error).length;
      const avg = results.length ? Math.round(results.reduce((n, r) => n + r.time, 0) / results.length) : 0;
      // Passed and Failed count tests: a run whose requests have none shows neither.
      const tested = tests.length > 0;
      right.appendChild(h('div.runner-summary',
        h('div.stat', h('div.stat-value', String(results.length)), h('div.stat-label', 'Requests')),
        tested ? h('div.stat.pass', h('div.stat-value', String(passed)), h('div.stat-label', 'Passed')) : null,
        tested ? h('div.stat.fail', h('div.stat-value', String(failed)), h('div.stat-label', 'Failed')) : null,
        h('div.stat', h('div.stat-value', String(errors)), h('div.stat-label', 'Errors')),
        h('div.stat', h('div.stat-value', HD.formatMs(avg)), h('div.stat-label', 'Avg. response')),
        h('span.spacer'),
        results.length && !run.running ? HD.button('Export results', () => window.api.exportJson({ name: 'run-results.json', data: { collection: col && col.name, summary: run.summary, results } }), { small: true, icon: 'upload' }) : null));
      if (run.running) right.appendChild(h('div.runner-progress', h('div.spinner.small'), `Iteration ${(run.iteration || 0) + 1} — ${run.current || ''}`));
      if (run.summary && !run.running) {
        right.appendChild(h('div.runner-done', `Run ${run.summary.stopped ? 'stopped' : 'completed'} in ${HD.formatMs(run.summary.duration)} — ${run.summary.iterations} iteration(s).`));
      }
      if (run.summary && !run.running && run.summary.instances && run.summary.instances.length) {
        right.appendChild(h('details.runner-instances', { open: true }, h('summary', 'By instance'), HD.trafficTable(run.summary.instances)));
      }
      if (run.error) right.appendChild(h('div.test-script-error', run.error));
      // Without tests, the only thing to filter by is a request that couldn't be sent.
      const filters = tested ? [{ id: 'all', label: 'All' }, { id: 'passed', label: 'Passed' }, { id: 'failed', label: 'Failed' }]
        : errors ? [{ id: 'all', label: 'All' }, { id: 'failed', label: 'Errors' }] : [];
      const filter = tab.ui && filters.some((f) => f.id === tab.ui.filter) ? tab.ui.filter : 'all';
      if (filters.length) right.appendChild(h('div.body-toolbar', HD.tabStrip(filters, filter, (id) => { tab.ui = tab.ui || {}; tab.ui.filter = id; renderResults(); }, 'segmented')));
      const list = h('div.runner-list');
      let lastIt = -1;
      for (const r of results) {
        const ok = !r.error && r.tests.every((t) => t.passed);
        if (filter === 'passed' && !ok) continue;
        if (filter === 'failed' && ok) continue;
        if (r.iteration !== lastIt) { list.appendChild(h('div.runner-iter', `Iteration ${r.iteration + 1}`)); lastIt = r.iteration; }
        const row = h('div.runner-row', { class: ok ? '' : 'has-fail' },
          h('div.runner-row-head', { onclick: () => row.classList.toggle('open') },
            h(`span.method-tag.${HD.methodClass(r.method)}`, r.method),
            h('span.runner-req-name', r.name),
            r.payload ? h('span.pill.kept', { title: 'Payload' }, r.payload.name) : null,
            h('span.muted.small.ellipsis', r.url),
            h('span.spacer'),
            r.error ? h('span.text-error.small', r.error) : h(`span.${HD.statusClass(r.status)}`, `${r.status} ${r.statusText}`),
            h('span.muted.small', HD.formatMs(r.time)),
            h('span.muted.small', HD.formatBytes(r.size))),
          r.dependencyRuns && r.dependencyRuns.length ? h('div.runner-deps', HD.dependencyBanner(r.dependencyRuns)) : null,
          r.health ? h('div.runner-health', { class: r.health.ok ? '' : 'unhealthy' }, HD.icon('pulse'), h('span', `Health: ${HD.healthLine(r.health)}`)) : null,
          r.tests.length ? h('div.runner-tests', r.tests.map((t) => h('div.test-item.compact',
            h(`span.test-badge.${t.skipped ? 'skip' : t.passed ? 'pass' : 'fail'}`, t.skipped ? 'SKIP' : t.passed ? 'PASS' : 'FAIL'),
            h('span.test-name', t.name), t.error ? h('span.test-error', t.error) : null))) : null,
          h('div.runner-detail',
            r.sentRequest ? h('pre.timeline-body', [`${r.sentRequest.method} ${r.sentRequest.url}`, ...r.sentRequest.headers.map(([k, v]) => `${k}: ${v}`), r.sentRequest.bodyText ? `\n${r.sentRequest.bodyText}` : ''].join('\n')) : null,
            r.response ? h('pre.timeline-body', [...r.response.headers.map(([k, v]) => `${k}: ${v}`), '', (r.response.bodyText || '').slice(0, 20000)].join('\n')) : null));
        list.appendChild(row);
      }
      if (!results.length && !run.running) list.appendChild(h('div.empty-state.small', 'Configure the run on the left and press Run. Results appear here as each request completes.'));
      right.appendChild(list);
    };
    renderResults();

    const start = async () => {
      const c = S.ws.collections.find((x) => x.id === cfg.collectionId);
      if (!c) return;
      const env = S.ws.environments.find((e) => e.id === cfg.environmentId);
      const before = { globals: HD.listToObject(S.ws.globals), environment: env ? HD.listToObject(env.values) : {}, collection: HD.listToObject(c.variables) };
      run.results = [];
      run.summary = null;
      run.error = null;
      run.running = true;
      run.startedAt = Date.now();
      run.finishedAt = null;
      runningTab = tab.id;
      rerender();
      try {
        const summary = await window.api.runCollection({
          collection: HD.clone(c),
          excluded: Object.keys(cfg.excluded),
          folderId: cfg.folderId,
          // The environment's instance pools too, so load balancing and traffic apply to runs.
          scopes: { ...HD.clone(before), pools: HD.discoveryPools ? HD.discoveryPools(env) : null },
          iterations: cfg.iterations,
          data: cfg.data || null,
          delay: cfg.delay,
          stopOnFailure: cfg.stopOnFailure,
          useCookies: cfg.useCookies,
          settings: { ...S.ws.settings, tunnelId: HD.tunnelIdFor(env) },
        });
        // The returned summary is authoritative; the last progress event can arrive after the reply.
        run.results = summary.results;
        run.summary = { ...summary, results: undefined };
        if (cfg.persist) {
          let changed = HD.applyScope(S.ws.globals, before.globals, summary.scopes.globals);
          if (env) changed = HD.applyScope(env.values, before.environment, summary.scopes.environment) || changed;
          changed = HD.applyScope(c.variables, before.collection, summary.scopes.collection) || changed;
          if (changed) { HD.save(); HD.refreshVarHighlights(); }
        }
        HD.toast(`Run finished: ${summary.passed} passed, ${summary.failed} failed`, summary.failed ? 'warn' : 'success');
      } catch (e) {
        run.error = e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      }
      run.running = false;
      run.finishedAt = Date.now();
      runningTab = null;
      if (HD.currentTab() === tab) rerender();
    };
    starters.set(tab.id, start);
  };

  function previewData(rows) {
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    HD.modal({
      title: `Data preview (${rows.length} rows)`, width: 760,
      body: h('div.table-wrap.scroll', h('table.data-table', h('thead', h('tr', h('th', '#'), cols.map((c) => h('th', c)))),
        h('tbody', rows.slice(0, 500).map((r, i) => h('tr', h('td.muted', String(i + 1)), cols.map((c) => h('td.mono', typeof r[c] === 'object' ? JSON.stringify(r[c]) : String(r[c] == null ? '' : r[c])))))))),
    });
  }
})();
