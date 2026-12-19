import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';

// 每例一座独立内存门店，不读用户配置，不调用模型。口令只在闭包内用于登录。
async function shop(t) {
  const server = createApp({ key: '' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const closed = once(server, 'close');
    server.drain();
    server.closeAllConnections();
    await closed;
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const send = async (path, data, cookie = '', expected = 200) => {
    const headers = { origin: base, 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const res = await fetch(base + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers, body: JSON.stringify(data), signal: AbortSignal.timeout(5000),
    });
    assert.equal(res.status, expected, path);
    const value = await res.json();
    if (expected >= 400) assert.ok(typeof value.error === 'string' && value.error.length > 0);
    if (path === '/api/login' && expected === 200) {
      const set = res.headers.get('set-cookie');
      assert.ok(set?.includes('HttpOnly') && set.includes('SameSite=Strict'));
      return set.split(';')[0];
    }
    return value;
  };
  const { pins } = await send('/api/desk');
  const login = (role, credential = role, expected = 200) =>
    send('/api/login', { role, pin: pins[credential] }, '', expected);
  return { base, send, login };
}

const sample = () => ({
  table: '03', mode: '堂食', requestId: 'test-ticket-0001', version: 1,
  lines: [
    { id: '1', qty: 1, note: '免葱' },
    { id: '1', qty: 1, note: '正常' },
    { id: '3', qty: 1, note: '正常' },
  ],
});

test('HTTP · 未登录不可查后台或写菜单；店主和后厨分权；退出即失效', async t => {
  const { send, login } = await shop(t);
  const patch = { id: '1', price: 1900, version: 1 };
  const id = (await send('/api/orders', sample())).id;
  const change = { id, status: 'cooking' };
  await send('/api/staff?role=admin', undefined, '', 401);
  await send('/api/item', patch, '', 401);
  await send('/api/ack', { id }, '', 401);
  await send('/api/status', change, '', 401);
  await send('/api/login', { role: 'admin', pin: '' }, '', 401);
  await login('kitchen', 'admin', 401);
  const admin = await login('admin'), kitchen = await login('kitchen');
  await send('/api/staff?role=admin', undefined, kitchen, 401);
  await send('/api/staff?role=kitchen', undefined, admin, 401);
  await send('/api/item', patch, kitchen, 401);
  await send('/api/ack', { id }, admin, 401);
  await send('/api/status', change, admin, 401);
  assert.equal((await send('/api/menu')).version, 1);
  assert.equal((await send('/api/order?id=' + id)).ack, null);
  await send('/api/logout', { role: 'admin' }, admin);
  await send('/api/item', patch, admin, 401);
  assert.equal((await send('/api/staff?role=kitchen', undefined, kitchen)).orders.length, 1);
});

test('HTTP · 双击只产生一单；顾客查单、厨房首收回执、三步出餐、店主对账', async t => {
  const { send, login } = await shop(t);
  const kitchen = await login('kitchen'), admin = await login('admin');
  const payload = sample();
  const [a, b] = await Promise.all([send('/api/orders', payload), send('/api/orders', payload)]);
  assert.deepEqual(a, b);
  assert.equal(a.total, 3800);
  assert.equal(a.no, 'A001');
  assert.equal(a.ack, null);
  assert.equal(a.status, 'pending');
  assert.deepEqual(a.lines.map(x => x.note), ['免葱', '正常', '正常']);
  await send('/api/orders', { ...payload, table: '04' }, '', 409);
  await send('/api/order?id=' + a.no, undefined, '', 404);
  assert.deepEqual((await send('/api/staff?role=kitchen', undefined, kitchen)).orders, [a]);
  const ref = { id: a.id };
  const received = await send('/api/ack', ref, kitchen);
  assert.ok(received.ack >= a.created);
  assert.deepEqual(await send('/api/ack', ref, kitchen), received);
  await send('/api/status', { ...ref, status: 'done' }, kitchen, 409);
  for (const status of ['cooking', 'ready', 'done']) {
    const updated = await send('/api/status', { ...ref, status }, kitchen);
    assert.equal(updated.status, status);
    assert.deepEqual(await send('/api/order?id=' + a.id), updated);
  }
  const { orders, stats } = await send('/api/staff?role=admin', undefined, admin);
  assert.equal(stats.count, 1);
  assert.equal(stats.total, 3800);
  assert.equal(orders[0].status, 'done');
  assert.equal(orders[0].ack, received.ack);
});

test('HTTP · 20元旧购物车遇到改价和售罄，需重新核对后才按19元出票', async t => {
  const { send, login } = await shop(t);
  const admin = await login('admin');
  const old = sample();
  old.lines.splice(1, 1);
  const first = await send('/api/orders', old);
  assert.equal(first.total, 2000);
  const revised = await send('/api/item', { id: '1', price: 1900, version: 1 }, admin);
  await send('/api/item', { id: '3', sold: true, version: 1 }, admin, 409);
  const latest = await send('/api/item', { id: '3', sold: true, version: revised.version }, admin);
  const publicMenu = await send('/api/menu');
  assert.equal(publicMenu.version, latest.version);
  assert.equal(publicMenu.items.find(x => x.id === '1').price, 1900);
  assert.equal(publicMenu.items.find(x => x.id === '3').sold, true);
  assert.deepEqual(await send('/api/orders', old), first);
  const second = { ...old, requestId: 'test-ticket-0002', mode: '打包' };
  await send('/api/orders', second, '', 409);
  second.version = latest.version;
  await send('/api/orders', second, '', 409);
  second.lines = [old.lines[0]];
  const confirmed = await send('/api/orders', second);
  assert.equal(confirmed.total, 1900);
  assert.equal(confirmed.no, 'A002');
  assert.deepEqual(await send('/api/order?id=' + first.id), first);
});

test('HTTP · 本地助手仅建议，拒绝过期菜单，推荐避开售罄菜且不自动出票', async t => {
  const { send, login } = await shop(t);
  const admin = await login('admin');
  const ask = { mode: '堂食', version: 1, cart: [], text: '20元内能吃什么？' };
  const initial = await send('/api/suggest', ask);
  assert.equal(initial.source, 'local');
  assert.deepEqual(initial.lines.map(x => x.id), ['1', '3']);
  const menu = await send('/api/item', { id: '3', sold: true, version: 1 }, admin);
  await send('/api/suggest', ask, '', 409);
  const fresh = await send('/api/suggest', { ...ask, version: menu.version });
  assert.ok(fresh.lines.length > 0 && !fresh.lines.some(x => x.id === '3'));
  assert.equal((await send('/api/staff?role=admin', undefined, admin)).stats.count, 0);
});

test('HTTP · 本机桌码输出480像素PNG；不同桌码不相同，非法桌号拒绝', async t => {
  const { base, send } = await shop(t);
  const path = '/api/qr?base=' + encodeURIComponent(base) + '&table=';
  const qr = async desk => {
    const response = await fetch(base + path + desk, { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), 480);
    assert.equal(png.readUInt32BE(20), 480);
    return png;
  };
  assert.ok(!(await qr('01')).equals(await qr('12')));
  await send(path + '13', undefined, '', 400);
});

test('SSE · 菜单变更、后厨收单通知到达，客户端可拉取最新状态', async t => {
  const { base, send, login } = await shop(t);
  const admin = await login('admin');
  const response = await fetch(base + '/api/events', { signal: AbortSignal.timeout(5000) });
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  async function nextEvent() {
    for (;;) {
      const found = buffer.match(/^data: (\w+)\n\n/m);
      if (found) {
        buffer = buffer.slice(found.index + found[0].length);
        return found[1];
      }
      const { done, value } = await reader.read();
      assert.equal(done, false);
      buffer += value;
    }
  }
  try {
    assert.equal(await nextEvent(), 'init');
    const update = await send('/api/item', { id: '1', price: 1900, version: 1 }, admin);
    assert.equal(await nextEvent(), 'menu');
    assert.equal((await send('/api/menu')).version, update.version);
    const order = await send('/api/orders', { ...sample(), version: update.version });
    assert.equal(await nextEvent(), 'orders');
    assert.equal((await send('/api/order?id=' + order.id)).total, 4000);
  } finally { await reader.cancel(); }
});
