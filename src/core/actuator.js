'use strict';

/**
 * Spring Boot services that publish no OpenAPI document still list their endpoints at
 * /actuator/mappings (Spring Boot 2 and 3; /mappings in Spring Boot 1). This turns that listing into
 * a small OpenAPI document, so a service's collection is built and kept in step exactly as from a
 * real document (spec-collections.js, openapi-sync.js).
 *
 * Only the application's own handlers are kept: Spring's (the error page, static resources, the
 * actuator itself) and the documentation libraries' are left out. Each controller becomes a folder,
 * each method a request named after it, and path variables, required query parameters and headers
 * the mapping asks for are filled in. Bodies are left empty ({}): the listing has no schemas.
 */

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE'];
const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);
// Handlers that aren't the application's: Spring itself, and the API documentation libraries.
const FRAMEWORK = /^(org\.springframework\.|org\.springdoc\.|springfox\.|io\.swagger\.|de\.codecentric\.boot\.admin\.)/;

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** True for what /actuator/mappings answers (Spring Boot 2 and 3), or /mappings in Spring Boot 1. */
function isMappings(doc) {
  if (!isObject(doc)) return false;
  if (isObject(doc.contexts)) return Object.values(doc.contexts).some((c) => isObject(c) && isObject(c.mappings));
  const keys = Object.keys(doc);
  return keys.length > 0 && keys.some((k) => /^\{\[\//.test(k)) && keys.every((k) => /^\{.*\}$/.test(k));
}

// "{id:[0-9]+}" is "{id}"; a catch-all ("{*path}") or a wildcard ("/**") is no endpoint to call.
const cleanPattern = (p) => {
  const s = String(p || '').trim().replace(/\{([A-Za-z_][\w.-]*):[^}]*\}/g, '{$1}');
  if (!s.startsWith('/') || s.includes('*')) return null;
  return s.length > 1 ? s.replace(/\/+$/, '') : s;
};

// Reads methods and patterns out of a predicate or a Spring Boot 1 key:
// "{GET [/orders/{id}], produces [application/json]}", "{[/orders/{id}],methods=[GET || POST]}", "(GET && /orders)".
function parsePredicate(text) {
  const s = String(text || '');
  const methods = [...new Set((s.match(/\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE)\b/g) || []))];
  const patterns = [];
  const bracketed = s.match(/\[([^\]]*)\]/g) || [];
  for (const b of bracketed) for (const part of b.slice(1, -1).split(/\s*(?:\|\||,)\s*/)) if (part.trim().startsWith('/')) patterns.push(part.trim());
  if (!patterns.length) for (const m of s.matchAll(/(?:^|[\s(])(\/[^\s)&|,\]]*)/g)) patterns.push(m[1]);
  return { methods, patterns };
}

// "com.acme.orders.web.OrderController" from Spring Boot 1's "public ... com.acme.orders.web.OrderController.get(java.lang.Long)".
const classOfSignature = (sig) => {
  const m = /([\w.$]+)\.([\w$]+)\(/.exec(String(sig || ''));
  return m ? { className: m[1], name: m[2] } : null;
};

/** The application's endpoints in a mappings listing: [{ className, method, httpMethods, patterns, params, headers, consumes }]. */
function endpoints(doc) {
  const out = [];
  const add = (e) => {
    if (!e || !e.className || FRAMEWORK.test(e.className)) return;
    out.push(e);
  };
  if (isObject(doc.contexts)) {
    for (const ctx of Object.values(doc.contexts)) {
      const m = (ctx && ctx.mappings) || {};
      const groups = [...Object.values(m.dispatcherServlets || {}), ...Object.values(m.dispatcherHandlers || {})];
      for (const list of groups) {
        for (const entry of Array.isArray(list) ? list : []) {
          const d = entry.details || {};
          const hm = d.handlerMethod || null;
          const hf = d.handlerFunction || null;
          // Without a handler method or function it is Spring's own: a resource handler, an actuator endpoint.
          if (!hm && !hf) continue;
          const c = d.requestMappingConditions;
          const parsed = parsePredicate(entry.predicate);
          const neg = (x) => x && x.negated;
          add({
            className: hm ? hm.className : String(hf.className || '').replace(/\$\$Lambda.*$/, '').replace(/\$.*$/, ''),
            method: hm ? hm.name : '',
            httpMethods: c && c.methods ? c.methods : parsed.methods,
            patterns: c && c.patterns ? c.patterns : parsed.patterns,
            params: c ? (c.params || []).filter((x) => !neg(x)).map((x) => ({ name: x.name, value: x.value || '' })) : [],
            headers: c ? (c.headers || []).filter((x) => !neg(x)).map((x) => ({ name: x.name, value: x.value || '' })) : [],
            consumes: c ? (c.consumes || []).filter((x) => !neg(x)).map((x) => x.mediaType) : [],
          });
        }
      }
    }
    return out;
  }
  // Spring Boot 1: { "{[/orders/{id}],methods=[GET]}": { bean, method: "public ... OrderController.get(...)" } }.
  for (const [key, v] of Object.entries(doc)) {
    const sig = classOfSignature(v && v.method);
    if (!sig) continue;
    const parsed = parsePredicate(key);
    const kv = (label) => {
      const m = new RegExp(`${label}=\\[([^\\]]*)\\]`).exec(key);
      return m ? m[1].split(/\s*\|\|\s*/).filter((x) => x && !x.startsWith('!')) : [];
    };
    const pairs = (list) => list.map((x) => { const [name, ...rest] = x.split('='); return { name: name.trim(), value: rest.join('=').trim() }; });
    add({ className: sig.className, method: sig.name, httpMethods: parsed.methods, patterns: parsed.patterns, params: pairs(kv('params')), headers: pairs(kv('headers')), consumes: kv('consumes') });
  }
  return out;
}

// "PurchaseOrderController" is "Purchase order"; "getOrderById" is "Get order by id".
const words = (s) => String(s || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
const sentence = (s) => { const w = words(s).toLowerCase(); return w ? w[0].toUpperCase() + w.slice(1) : ''; };
const simpleName = (className) => String(className || '').split('.').pop().split('$')[0];
function folderName(className) {
  const n = simpleName(className).replace(/(Rest)?(Controller|Resource|Endpoint|Handler|Api|Router)$/, '') || simpleName(className);
  return sentence(n) || 'Endpoints';
}

/**
 * An OpenAPI 3 document for a mappings listing. The order is fixed (by path, then method), so the
 * same endpoints always give the same document, and a sync with nothing new changes nothing.
 */
function toOpenApi(doc, { title } = {}) {
  const paths = {};
  const seen = new Set();
  const ops = [];
  for (const e of endpoints(doc)) {
    const methods = (e.httpMethods || []).map((m) => String(m).toUpperCase()).filter((m) => METHODS.includes(m));
    for (const raw of e.patterns || []) {
      const path = cleanPattern(raw);
      if (!path) continue;
      // No method in the mapping means any method answers; GET is the one to try.
      for (const m of methods.length ? methods : ['GET']) {
        const key = `${m} ${path}`;
        if (seen.has(key)) continue;
        seen.add(key);
        ops.push({ path, method: m, e, anyMethod: !methods.length });
      }
    }
  }
  ops.sort((a, b) => (a.path === b.path ? METHODS.indexOf(a.method) - METHODS.indexOf(b.method) : a.path < b.path ? -1 : 1));
  for (const { path, method, e, anyMethod } of ops) {
    const parameters = [
      ...[...path.matchAll(/\{([^}]+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } })),
      ...e.params.filter((p) => p.name).map((p) => ({ name: p.name, in: 'query', required: true, schema: { type: 'string' }, ...(p.value ? { example: p.value } : {}) })),
      ...e.headers.filter((h) => h.name).map((h) => ({ name: h.name, in: 'header', required: true, schema: { type: 'string' }, ...(h.value ? { example: h.value } : {}) })),
    ];
    const handler = `${simpleName(e.className)}${e.method ? `#${e.method}` : ''}`;
    const op = {
      tags: [folderName(e.className)],
      summary: e.method ? sentence(e.method) : `${method} ${path}`,
      description: `Handled by ${handler} (${e.className}).${anyMethod ? ' The mapping accepts any HTTP method.' : ''}`,
      responses: { 200: { description: 'OK' } },
    };
    if (parameters.length) op.parameters = parameters;
    const consumes = e.consumes || [];
    const form = consumes.find((c) => /x-www-form-urlencoded|multipart\/form-data/.test(c));
    if (form) op.requestBody = { content: { [form]: { schema: { type: 'object' } } } };
    else if (consumes.some((c) => /json/.test(c)) || (BODY_METHODS.has(method) && !consumes.length)) op.requestBody = { content: { 'application/json': { example: {} } } };
    else if (consumes.length) op.requestBody = { content: { [consumes[0]]: { example: '' } } };
    (paths[path] = paths[path] || {})[method.toLowerCase()] = op;
  }
  return {
    openapi: '3.0.3',
    info: { title: title || '', version: 'actuator', description: 'Built from the service\'s Spring Boot /actuator/mappings: it publishes no API document.' },
    paths,
  };
}

module.exports = { isMappings, toOpenApi, endpoints, parsePredicate, cleanPattern };
