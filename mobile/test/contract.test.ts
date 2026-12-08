import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {ApiError, createApi, gatewayOrigin, type OrderInput} from '../src/api.ts';
import {submitOrder, type AttemptStore} from '../src/checkout.ts';

const draft: OrderInput = {request_id: 'ee526a20-12da-4f33-b700-a71917cfc132',
  product_id: 19, amount: 1, expected_price_fen: 2590};
const token = 'demo-bearer';
function memory(initial: OrderInput | null = null): AttemptStore {
  let value = initial;
  return {
    async load() { return value; },
    async save(input) { value = input; },
    async clear() { value = null; },
  };
}

test('HTTP smoke: catalog → product → login → place order → list and query order', async t => {
  const product = {product_id: 19, name: '示例商品', stock_available: 3, final_price_fen: 2590};
  const order = {order_id: 'FM #19', product_name: '示例商品', amount: 1, status_text: '待支付'};
  let writes = 0;
  const trace: string[] = [];
  const fixtureErrors: unknown[] = [];
  const server = createServer(async (req, res) => {
    const route = req.method + ' ' + req.url;
    trace.push(route);
    const json = (payload: unknown, status = 200) =>
      res.writeHead(status, {'Content-Type': 'application/json'}).end(JSON.stringify(payload));
    const ok = (data: unknown) => json({code: 'OK', message: 'success', data});
    try {
      if (route === 'GET /api/shop/catalog') return ok({items: [product]});
      if (route === 'GET /api/shop/products/detail?product_id=19') return ok({item: product, store_products: []});
      if (route === 'POST /api/auth/login') {
        assert.equal(JSON.parse((await Array.fromAsync(req)).join('')).phone, '13800000001');
        return json({access_token: token, user_id: 11});
      }
      assert.equal(req.headers.authorization, 'Bearer ' + token);
      if (route === 'POST /api/order/create') {
        assert.deepEqual(JSON.parse((await Array.fromAsync(req)).join('')), draft);
        assert.equal(req.headers['content-type'], 'application/json');
        writes++;
        return ok(order);
      }
      if (route === 'GET /api/orders') return ok({items: [order]});
      if (route === 'GET /api/orders/detail?order_id=FM%20%2319') return ok(order);
      return json({code: 'NOT_FOUND', message: 'unknown fixture route'}, 404);
    } catch (error) {
      fixtureErrors.push(error);
      return json({code: 'INTERNAL', message: 'fixture assertion failed'}, 500);
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const api = createApi('http://127.0.0.1:' + address.port);
  assert.equal((await api.catalog()).items[0]?.product_id, 19);
  assert.equal((await api.product(19)).item.final_price_fen, 2590);
  const session = await api.login('13800000001', 'fixture-password');
  const store = memory();
  const id = await submitOrder(api, session.access_token, store, draft);
  assert.equal(id, 'FM #19');
  assert.equal((await api.orders(session.access_token)).items[0]?.order_id, id);
  assert.equal((await api.order(session.access_token, id)).status_text, '待支付');
  assert.equal(await store.load(), null);
  assert.equal(writes, 1);
  assert.equal(trace.length, 6);
  assert.deepEqual(fixtureErrors, []);
});

test('timeout after server commit: confirm same request without sending another POST', async () => {
  const store = memory();
  const seen: OrderInput[] = [];
  const api = createApi('https://example.test', async (url, options) => {
    if (String(url).includes('/create')) {
      seen.push(JSON.parse(String(options?.body)));
      throw new TypeError('response lost');
    }
    assert.ok(String(url).endsWith(draft.request_id));
    return Response.json({code:'OK', message:'success', data:{request_id:draft.request_id, order_id:'existing'}});
  });
  await assert.rejects(submitOrder(api, token, store, draft), ApiError);
  assert.deepEqual(await store.load(), draft);
  assert.equal(await submitOrder(api, token, store), 'existing');
  assert.deepEqual(seen, [draft]);
  assert.equal(await store.load(), null);
});

test('unknown attempt is replayed with the original body and price', async () => {
  const store = memory(draft);
  const api = createApi('https://example.test', async (url, options) => {
    if (String(url).includes('/status')) {
      return Response.json({code:'OK', message:'success', data:{request_id:draft.request_id, status:'processing'}});
    }
    assert.deepEqual(JSON.parse(String(options?.body)), draft);
    return Response.json({code:'OK', message:'success', data:{order_id:'replayed'}});
  });
  const id = await submitOrder(api, token, store, {...draft, expected_price_fen: 3000});
  assert.equal(id, 'replayed');
});

test('stock conflict clears attempt; expired session and ambiguous 502 preserve it', async () => {
  for (const [status, code] of [[409, 'STOCK_INSUFFICIENT'], [401, 'UNAUTHORIZED'], [502, 'INTERNAL']] as const) {
    const store = memory();
    const api = createApi('https://example.test', async () =>
      Response.json({code, message:'rejected'}, {status}));
    await assert.rejects(submitOrder(api, token, store, draft),
      error => error instanceof ApiError && error.status === status && error.code === code);
    assert.deepEqual(await store.load(), status === 409 ? null : draft);
  }
});

test('an unreadable or unwritable checkout store does not send a POST', async () => {
  const store = memory();
  store.save = async () => { throw new Error('unavailable'); };
  let calls = 0;
  const api = createApi('https://example.test', async () => {
    calls++;
    return Response.json({});
  });
  await assert.rejects(submitOrder(api, token, store, draft), /unavailable/);
  assert.equal(calls, 0);
});

test('invalid gateway origin and malformed JSON do not produce fake success', async () => {
  assert.throws(() => gatewayOrigin('https://user:password@example.test'));
  assert.throws(() => gatewayOrigin('https://example.test/api'));
  const api = createApi('https://example.test', async () => new Response('<html>wrong port</html>'));
  await assert.rejects(api.catalog(), /JSON/);
});

test('aborts stalled requests', async () => {
  const api = createApi('https://example.test', async (_url, options) => {
    await new Promise<void>((_resolve, reject) =>
      options?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    throw new Error('unreachable');
  }, 5);
  await assert.rejects(api.catalog(), /超时/);
});
