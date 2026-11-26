'use strict';

const test = require('node:test');
const assert = require('node:assert');
const actuator = require('../src/core/actuator');
const { syncServiceCollections, findSpec, DEFAULT_PATHS } = require('../src/core/spec-collections');

const clone = (o) => JSON.parse(JSON.stringify(o));
const requests = (col) => {
  const out = [];
  const walk = (items, folder) => items.forEach((i) => (i.type === 'folder' ? walk(i.items, i.name) : out.push({ folder, name: i.name, method: i.request.method, url: i.request.url, item: i })));
  walk(col.items, '');
  return out;
};

const cond = (methods, patterns, extra = {}) => ({ consumes: [], headers: [], methods, params: [], patterns, produces: [], ...extra });
const mvc = (className, name, methods, patterns, extra) => ({
  handler: `${className}#${name}(Long)`, predicate: `{${methods.join(' || ')} [${patterns.join(', ')}]}`,
  details: { handlerMethod: { className, name, descriptor: '(Ljava/lang/Long;)V' }, requestMappingConditions: cond(methods, patterns, extra) },
});

// What Spring Boot 3 answers at /actuator/mappings for a small orders service.
const boot3 = {
  contexts: {
    orders: {
      mappings: {
        dispatcherServlets: {
          dispatcherServlet: [
            mvc('com.acme.orders.web.OrderController', 'listOrders', ['GET'], ['/orders']),
            mvc('com.acme.orders.web.OrderController', 'createOrder', ['POST'], ['/orders'], { consumes: [{ mediaType: 'application/json', negated: false }] }),
            mvc('com.acme.orders.web.OrderController', 'getOrderById', ['GET'], ['/orders/{id:[0-9]+}']),
            mvc('com.acme.orders.web.OrderController', 'cancelOrder', ['PUT', 'POST'], ['/orders/{id}/cancel']),
            mvc('com.acme.orders.web.LotRestController', 'search', ['GET'], ['/lots'], { params: [{ name: 'q', value: null, negated: false }, { name: 'debug', negated: true }], headers: [{ name: 'X-Plant', value: 'P1', negated: false }] }),
            mvc('com.acme.orders.web.PingController', 'ping', [], ['/ping', '/ping/']),
            // Spring's own: the error page, static resources, the actuator, springdoc.
            mvc('org.springframework.boot.autoconfigure.web.servlet.error.BasicErrorController', 'error', [], ['/error']),
            { handler: 'ResourceHttpRequestHandler [classpath [static/]]', predicate: '/**', details: null },
            { handler: 'Actuator web endpoint \'health\'', predicate: '{GET [/actuator/health], produces [application/json]}', details: { requestMappingConditions: cond(['GET'], ['/actuator/health']) } },
            mvc('org.springdoc.webmvc.api.OpenApiWebMvcResource', 'openapiJson', ['GET'], ['/v3/api-docs']),
            mvc('com.acme.orders.web.FileController', 'files', ['GET'], ['/files/**']),
          ],
        },
        servletFilters: [], servlets: [],
      },
      parentId: null,
    },
  },
};

test('a mappings listing is told apart from documents and other JSON', () => {
  assert.ok(actuator.isMappings(boot3));
  assert.ok(actuator.isMappings({ '{[/orders],methods=[GET]}': { bean: 'requestMappingHandlerMapping', method: 'public java.util.List com.acme.OrderController.list()' } }), 'Spring Boot 1');
  assert.ok(!actuator.isMappings({ openapi: '3.0.1', paths: {} }));
  assert.ok(!actuator.isMappings({ status: 'UP' }));
  assert.ok(!actuator.isMappings([]));
});

test('patterns: regex variables simplified, wildcards dropped', () => {
  assert.strictEqual(actuator.cleanPattern('/orders/{id:[0-9]+}'), '/orders/{id}');
  assert.strictEqual(actuator.cleanPattern('/ping/'), '/ping');
  assert.strictEqual(actuator.cleanPattern('/'), '/');
  assert.strictEqual(actuator.cleanPattern('/files/**'), null);
  assert.strictEqual(actuator.cleanPattern('/{*path}'), null);
  assert.deepStrictEqual(actuator.parsePredicate('{[/a || /b],methods=[GET || POST]}'), { methods: ['GET', 'POST'], patterns: ['/a', '/b'] });
  assert.deepStrictEqual(actuator.parsePredicate('(GET && /hello)'), { methods: ['GET'], patterns: ['/hello'] });
});

test('only the application\'s endpoints become operations, foldered by controller and named by method', () => {
  const doc = actuator.toOpenApi(boot3, { title: 'orders' });
  const ops = Object.entries(doc.paths).flatMap(([p, o]) => Object.keys(o).map((m) => `${m.toUpperCase()} ${p}`));
  assert.deepStrictEqual(ops, ['GET /lots', 'GET /orders', 'POST /orders', 'GET /orders/{id}', 'POST /orders/{id}/cancel', 'PUT /orders/{id}/cancel', 'GET /ping']);
  const get = doc.paths['/orders/{id}'].get;
  assert.deepStrictEqual(get.tags, ['Order']);
  assert.strictEqual(get.summary, 'Get order by id');
  assert.match(get.description, /OrderController#getOrderById/);
  assert.deepStrictEqual(get.parameters, [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }]);
  assert.ok(doc.paths['/orders'].post.requestBody.content['application/json']);
  const lots = doc.paths['/lots'].get;
  assert.deepStrictEqual(lots.tags, ['Lot'], 'RestController is dropped from the folder name');
  assert.deepStrictEqual(lots.parameters.map((p) => `${p.in}:${p.name}`), ['query:q', 'header:X-Plant'], 'negated conditions are left out');
  assert.match(doc.paths['/ping'].get.description, /any HTTP method/);
  assert.deepStrictEqual(actuator.toOpenApi(clone(boot3), { title: 'orders' }), doc, 'the same listing gives the same document');
});

test('WebFlux functional routes and Spring Boot 1 listings', () => {
  const flux = { contexts: { app: { mappings: { dispatcherHandlers: { webHandler: [
    { predicate: '(GET && /hello)', handler: 'com.acme.Routes$$Lambda/0x123@4567', details: { handlerFunction: { className: 'com.acme.Routes$$Lambda/0x123' } } },
  ] } } } } };
  assert.deepStrictEqual(Object.keys(actuator.toOpenApi(flux).paths), ['/hello']);
  assert.deepStrictEqual(actuator.toOpenApi(flux).paths['/hello'].get.tags, ['Routes']);
  const boot1 = {
    '{[/orders/{id}],methods=[GET]}': { bean: 'requestMappingHandlerMapping', method: 'public com.acme.Order com.acme.web.OrderController.get(java.lang.Long)' },
    '{[/error]}': { bean: 'requestMappingHandlerMapping', method: 'public org.springframework.http.ResponseEntity org.springframework.boot.autoconfigure.web.BasicErrorController.error(javax.servlet.http.HttpServletRequest)' },
    '{[/webjars/**]}': { bean: 'resourceHandlerMapping' },
  };
  const d1 = actuator.toOpenApi(boot1);
  assert.deepStrictEqual(Object.keys(d1.paths), ['/orders/{id}']);
  assert.strictEqual(d1.paths['/orders/{id}'].get.summary, 'Get');
});

test('a service with no document gets its collection from /actuator/mappings, kept in step on later syncs', async () => {
  assert.strictEqual(DEFAULT_PATHS[DEFAULT_PATHS.length - 1], '/actuator/mappings', 'tried after the document paths');
  let listing = clone(boot3);
  const fetchDoc = async (url) => {
    if (url === 'http://orders:8080/actuator/mappings') return clone(listing);
    if (url === 'http://cache:6379/actuator/mappings') return { contexts: { a: { mappings: { dispatcherServlets: { d: [] } } } } };
    throw new Error(`${url} returned 404 Not Found`);
  };
  const found = await findSpec('http://orders:8080', DEFAULT_PATHS, fetchDoc, { serviceName: 'orders' });
  assert.strictEqual(found.from, 'actuator');
  assert.strictEqual(found.url, 'http://orders:8080/actuator/mappings');
  const empty = await findSpec('http://cache:6379', DEFAULT_PATHS, fetchDoc, { serviceName: 'cache' });
  assert.ok(!empty.doc && /no API document or endpoint listing/.test(empty.error), 'a listing with none of the application\'s own endpoints is no collection');

  const services = [{ name: 'orders', url: 'http://orders:8080', variable: 'orders_url' }];
  const first = await syncServiceCollections({ services, paths: DEFAULT_PATHS, sourceId: 'eureka', fetchDoc });
  const [s] = first.specs;
  assert.strictEqual(s.status, 'synced');
  assert.strictEqual(s.from, 'actuator');
  assert.strictEqual(s.collection.name, 'orders');
  const reqs = requests(s.collection);
  assert.deepStrictEqual(reqs.find((r) => r.name === 'Get order by id'), { ...reqs.find((r) => r.name === 'Get order by id'), folder: 'Order', method: 'GET', url: '{{orders_url}}/orders/:id' });
  assert.strictEqual(reqs.length, 7);

  // Nothing changed: unchanged. A new endpoint: added, and the user's edits stay.
  const again = await syncServiceCollections({ services, collections: { orders: clone(s.collection) }, paths: DEFAULT_PATHS, sourceId: 'eureka', fetchDoc });
  assert.strictEqual(again.specs[0].status, 'unchanged');
  const edited = clone(s.collection);
  requests(edited).find((r) => r.name === 'List orders').item.request.testScript = 'pm.test("ok", () => {});';
  listing.contexts.orders.mappings.dispatcherServlets.dispatcherServlet.push(mvc('com.acme.orders.web.OrderController', 'deleteOrder', ['DELETE'], ['/orders/{id}']));
  const third = await syncServiceCollections({ services, collections: { orders: edited }, paths: DEFAULT_PATHS, sourceId: 'eureka', fetchDoc });
  assert.strictEqual(third.specs[0].status, 'synced');
  assert.deepStrictEqual(third.specs[0].requests.added, ['Delete order']);
  assert.match(requests(third.specs[0].collection).find((r) => r.name === 'List orders').item.request.testScript, /pm\.test/);
});
