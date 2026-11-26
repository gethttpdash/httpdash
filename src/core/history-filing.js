'use strict';

/**
 * Files the requests you sent into the collections of the services discovery found, for services
 * with no API document to build them from. A history entry belongs to a service when its URL starts
 * with the service's variable ({{orders_url}}/...) or, as sent, with the service's URL or one of its
 * instances' (http://10.0.1.5:8080/...). It is saved with that part replaced by the variable, so
 * load balancing and traffic by instance apply to it like to the service's other requests.
 *
 * IDs in the path (numbers, UUIDs, long hex) become path variables, named after the segment before
 * them (/orders/42 is /orders/:orderId, with 42 as its value), so calls that differ only by an ID
 * file once. A request the collection already has (the same method on a path its URL matches,
 * {{orders_url}}/orders/:id included) isn't added again.
 */

const ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|[0-9a-f]{24})$/i;
// Answers that say the endpoint isn't there: not worth keeping.
const NOT_THERE = new Set([404, 405]);

const splitQuery = (url) => {
  const s = String(url || '');
  const h = s.indexOf('#');
  const noHash = h === -1 ? s : s.slice(0, h);
  const q = noHash.indexOf('?');
  return q === -1 ? { path: noHash, query: '' } : { path: noHash.slice(0, q), query: noHash.slice(q) };
};

// "http://Host:8080/base/" is "http://host:8080/base", to compare URLs by prefix.
function normalizeBase(url) {
  const m = /^(https?):\/\/([^/?#]+)(\/[^?#]*)?/i.exec(String(url || '').trim());
  if (!m) return null;
  return `${m[1].toLowerCase()}://${m[2].toLowerCase()}${(m[3] || '').replace(/\/+$/, '')}`;
}

/** The part of `url` after `base`, when `url` starts with it on a path boundary; null otherwise. */
function after(url, base) {
  const m = /^(https?):\/\/([^/?#]+)(.*)$/i.exec(String(url || '').trim());
  if (!m || !base) return null;
  const head = `${m[1].toLowerCase()}://${m[2].toLowerCase()}`;
  const full = head + m[3];
  if (!full.startsWith(base)) return null;
  const rest = full.slice(base.length);
  return rest === '' || /^[/?#]/.test(rest) ? rest : null;
}

// "orders" is "orderId", "categories" is "categoryId"; nothing usable before it is "id".
function idName(prev, taken) {
  let base = 'id';
  if (prev && /^[a-z][\w-]*$/i.test(prev) && !prev.startsWith(':') && !prev.startsWith('{{')) {
    const w = prev.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const one = /ies$/i.test(w) ? w.replace(/ies$/i, 'y') : /(ss|us)$/i.test(w) ? w : w.replace(/s$/i, '');
    base = `${one}Id`;
  }
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
  taken.add(name);
  return name;
}

/** "/orders/42/lines/7" is { path: "/orders/:orderId/lines/:lineId", values: { orderId: "42", lineId: "7" } }. */
function templatePath(path, existing = []) {
  const taken = new Set(existing);
  const values = {};
  const parts = String(path || '').split('/');
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg || !ID_SEGMENT.test(seg)) continue;
    const name = idName(parts[i - 1], taken);
    values[name] = seg;
    parts[i] = `:${name}`;
  }
  return { path: parts.join('/'), values };
}

// A saved request's URL as a pattern: {{orders_url}}/orders/:id matches /orders/42 (and /orders/:orderId).
function patternOf(url, variable) {
  const { path } = splitQuery(url);
  const prefix = `{{${variable}}}`;
  if (!path.startsWith(prefix)) return null;
  const rest = path.slice(prefix.length).replace(/\/+$/, '') || '/';
  const re = rest.split('/').map((seg) => (/^:[\w-]+$|^\{\{[^}]+\}\}$|^\{[^}]+\}$/.test(seg) ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/');
  return new RegExp(`^${re}$`);
}

const walk = (items, fn) => (items || []).forEach((it) => (it.type === 'folder' ? walk(it.items, fn) : fn(it)));

/**
 * Plans what to file.
 *   entries      history entries ({ method, url (as sent), request, status, error, saved }); saved
 *                ones (from a request in a collection) are left alone
 *   services     [{ key, service, variable, urls }]: urls are the service's URL and its instances'
 *   collections  { [key]: collection or null }
 * Returns { plans: [{ key, service, variable, add: [{ name, request }], already }], unmatched, skipped }:
 *   add        new requests (their `request` is ready to save), in history order, oldest first
 *   already    how many were in the collection already, or repeated another in this batch
 *   unmatched  entries that belong to no discovered service; skipped: saved ones, failed or 404/405
 */
function plan({ entries = [], services = [], collections = {} }) {
  const bases = [];
  for (const s of services) {
    for (const u of new Set((s.urls || []).map(normalizeBase).filter(Boolean))) bases.push({ s, base: u });
  }
  bases.sort((a, b) => b.base.length - a.base.length); // the most specific URL wins
  const plans = new Map();
  const planFor = (s) => {
    if (!plans.has(s.key)) {
      const patterns = [];
      walk((collections[s.key] || {}).items, (it) => {
        if (it.type !== 'request' || !it.request) return;
        const re = patternOf(it.request.url, s.variable);
        if (re) patterns.push({ method: String(it.request.method || 'GET').toUpperCase(), re });
      });
      plans.set(s.key, { key: s.key, service: s.service, variable: s.variable, add: [], already: 0, patterns, keys: new Set() });
    }
    return plans.get(s.key);
  };
  let unmatched = 0;
  let skipped = 0;
  // History is newest first; filing goes oldest first, so the collection reads in the order you worked.
  for (const e of [...entries].reverse()) {
    if (!e || !e.request || e.saved) { skipped++; continue; }
    if (e.error && !e.status) { skipped++; continue; }
    if (NOT_THERE.has(e.status)) { skipped++; continue; }
    const written = String(e.request.url || '').trim();
    let svc = null;
    let rest = null;
    for (const s of services) {
      const prefix = `{{${s.variable}}}`;
      if (written.startsWith(prefix) && (written.length === prefix.length || /^[/?#]/.test(written.slice(prefix.length)))) { svc = s; rest = written.slice(prefix.length); break; }
    }
    if (!svc) {
      for (const { s, base } of bases) {
        const r = after(written, base) ?? after(e.url, base);
        if (r != null) { svc = s; rest = r; break; }
      }
    }
    if (!svc) { unmatched++; continue; }
    const p = planFor(svc);
    const method = String(e.request.method || e.method || 'GET').toUpperCase();
    const { path, query } = splitQuery(rest);
    const cleanPath = path.replace(/\/+$/, '') || '/';
    const known = (e.request.pathVariables || []).map((v) => v.key);
    const t = templatePath(cleanPath, known);
    const key = `${method} ${t.path}`;
    if (p.keys.has(key) || p.patterns.some((x) => x.method === method && x.re.test(cleanPath))) { p.already++; continue; }
    p.keys.add(key);
    const request = JSON.parse(JSON.stringify(e.request));
    request.method = method;
    request.url = `{{${svc.variable}}}${t.path === '/' && !path ? '' : t.path}${query}`;
    request.pathVariables = [
      ...(request.pathVariables || []),
      ...Object.entries(t.values).map(([k, v]) => ({ key: k, value: v, enabled: true, description: '' })),
    ];
    p.add.push({ name: `${method} ${t.path}`, request });
  }
  return {
    plans: [...plans.values()].filter((x) => x.add.length || x.already).map(({ patterns, keys, ...rest }) => rest),
    unmatched, skipped,
  };
}

module.exports = { plan, templatePath, normalizeBase, after };
