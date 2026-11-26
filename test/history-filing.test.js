'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { plan, templatePath, normalizeBase, after } = require('../src/core/history-filing');

const req = (method, url, extra = {}) => ({ method, url, params: [], headers: [], pathVariables: [], body: { mode: 'none' }, ...extra });
// Newest first, as history keeps them.
const entry = (method, written, sent, status = 200, extra = {}) => ({ method, url: sent, request: req(method, written), status, ...extra });

const services = [
  { key: 'eureka:orders', service: 'orders', variable: 'orders_url', urls: ['http://10.0.1.5:8080', 'http://10.0.1.6:8080/', 'http://orders.svc:8080'] },
  { key: 'eureka:lots', service: 'lots', variable: 'lots_url', urls: ['http://10.0.1.5:9000/lots-api'] },
];

test('IDs become path variables named after the segment before them', () => {
  assert.deepStrictEqual(templatePath('/orders/42/lines/7'), { path: '/orders/:orderId/lines/:lineId', values: { orderId: '42', lineId: '7' } });
  assert.deepStrictEqual(templatePath('/categories/3f2504e0-4f89-11d3-9a0c-0305e82c3301'), { path: '/categories/:categoryId', values: { categoryId: '3f2504e0-4f89-11d3-9a0c-0305e82c3301' } });
  assert.deepStrictEqual(templatePath('/42/42'), { path: '/:id/:id2', values: { id: '42', id2: '42' } });
  assert.deepStrictEqual(templatePath('/orders/v2/status'), { path: '/orders/v2/status', values: {} });
  assert.deepStrictEqual(templatePath('/orders/42', ['orderId']), { path: '/orders/:orderId2', values: { orderId2: '42' } }, 'names the request already has are kept');
});

test('URLs are compared by origin and path prefix', () => {
  assert.strictEqual(normalizeBase('HTTP://Orders.SVC:8080/base/'), 'http://orders.svc:8080/base');
  assert.strictEqual(after('http://orders.svc:8080/base/x?y=1', 'http://orders.svc:8080/base'), '/x?y=1');
  assert.strictEqual(after('http://orders.svc:8080/basement', 'http://orders.svc:8080/base'), null, 'on a path boundary only');
  assert.strictEqual(after('http://other:8080/base', 'http://orders.svc:8080/base'), null);
});

test('history is filed by service, with the service variable, IDs templated and repeats merged', () => {
  const entries = [
    entry('GET', 'http://10.0.1.6:8080/orders/43', 'http://10.0.1.6:8080/orders/43'), // the same as 42, on another instance
    entry('GET', '{{orders_url}}/orders/42?expand=lines', 'http://10.0.1.5:8080/orders/42?expand=lines'),
    entry('POST', '{{orders_url}}/orders', 'http://10.0.1.5:8080/orders', 201),
    entry('GET', 'http://10.0.1.5:9000/lots-api/lots?q=A1', 'http://10.0.1.5:9000/lots-api/lots?q=A1'),
    entry('GET', 'http://10.0.1.5:9000/other', 'http://10.0.1.5:9000/other'), // same host, not under the lots service's path
    entry('GET', 'https://example.com/x', 'https://example.com/x'),
    entry('GET', '{{orders_url}}/nope', 'http://10.0.1.5:8080/nope', 404),
    entry('GET', '{{orders_url}}/down', 'http://10.0.1.5:8080/down', null, { error: 'ECONNREFUSED' }),
    entry('GET', '{{orders_url}}/orders', 'http://10.0.1.5:8080/orders', 200, { saved: true }),
  ];
  const out = plan({ entries, services, collections: {} });
  assert.strictEqual(out.unmatched, 2);
  assert.strictEqual(out.skipped, 3);
  const orders = out.plans.find((p) => p.service === 'orders');
  assert.deepStrictEqual(orders.add.map((a) => a.name), ['POST /orders', 'GET /orders/:orderId'], 'oldest first');
  assert.strictEqual(orders.already, 1, 'the call on the other instance repeats it');
  const get = orders.add[1].request;
  assert.strictEqual(get.url, '{{orders_url}}/orders/:orderId?expand=lines');
  assert.deepStrictEqual(get.pathVariables, [{ key: 'orderId', value: '42', enabled: true, description: '' }]);
  const lots = out.plans.find((p) => p.service === 'lots');
  assert.deepStrictEqual(lots.add.map((a) => [a.name, a.request.url]), [['GET /lots', '{{lots_url}}/lots?q=A1']]);
});

test('a request the collection already has is not added again', () => {
  const collection = { items: [{ type: 'folder', name: 'Order', items: [
    { type: 'request', name: 'Get order', request: req('GET', '{{orders_url}}/orders/:id') },
    { type: 'request', name: 'List', request: req('GET', '{{orders_url}}/orders?page=1') },
  ] }] };
  const entries = [
    entry('GET', '{{orders_url}}/orders/42', 'http://10.0.1.5:8080/orders/42'),
    entry('GET', '{{orders_url}}/orders', 'http://10.0.1.5:8080/orders'),
    entry('DELETE', '{{orders_url}}/orders/42', 'http://10.0.1.5:8080/orders/42', 204),
  ];
  const out = plan({ entries, services, collections: { 'eureka:orders': collection } });
  const orders = out.plans[0];
  assert.deepStrictEqual(orders.add.map((a) => a.name), ['DELETE /orders/:orderId']);
  assert.strictEqual(orders.already, 2);
});
