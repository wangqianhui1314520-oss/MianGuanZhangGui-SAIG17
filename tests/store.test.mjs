import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';

function open(t, path = ':memory:') {
  const store = new Store(path);
  t.after(() => store.close());
  return store;
}
function order(extra = {}) {
  return {
    version: 1, table: '01', mode: '堂食', requestId: 'check-create-001',
    lines: [
      { id: '1', qty: 1, note: '免葱' },
      { id: '1', qty: 1, note: '正常' },
      { id: '3', qty: 1 },
    ],
    ...extra,
  };
}
function finish(store, id) {
  store.ack(id);
  for (const state of ['cooking', 'ready', 'done']) store.advance(id, state);
}

test('默认菜单：分类、口味、分价；查询结果不共享引用', t => {
  const s = open(t);
  const menu = s.menu();
  assert.deepEqual(menu.items.map(x => x.price), [1800, 1200, 200, 1400, 400, 600]);
  assert.deepEqual(menu.items.filter(x => x.flavors).map(x => x.id), ['1', '2', '4']);
  assert.ok(menu.items.every(x => x.image === x.id && x.sold === false));
  menu.items[0].price = 1;
  assert.equal(s.menu().items[0].price, 1800);
  assert.deepEqual(s.stats(), { count: 0, total: 0, top: [] });
});

test('同菜不同口味逐行保存；服务端重算38元，无视客户端价格、金额及状态', t => {
  const s = open(t);
  const data = order({ total: 1, status: 'done', ack: 1 });
  data.lines[0].price = 1;
  data.lines[0].name = '来路不明的菜';
  const ticket = s.create(data);
  assert.match(ticket.id, /^[a-f0-9]{32}$/);
  assert.equal(ticket.no, 'A001');
  assert.equal(ticket.total, 3800);
  assert.equal(ticket.status, 'pending');
  assert.equal(ticket.ack, null);
  assert.ok(!('requestId' in ticket));
  assert.deepEqual(ticket.lines.map(x => [x.name, x.note, x.price]), [
    ['鱼籽炸酱面', '免葱', 1800], ['鱼籽炸酱面', '正常', 1800], ['五香卤蛋', '正常', 200],
  ]);
  assert.deepEqual(s.stats(), { count: 1, total: 3800, top: [{ name: '鱼籽炸酱面', qty: 2 }, { name: '五香卤蛋', qty: 1 }] });
  ticket.lines.length = 0;
  assert.equal(s.get(ticket.id).lines.length, 3);
});

test('改价+售罄：旧请求重试只返回原单，新提交需更新版本并移除售罄菜', t => {
  const s = open(t);
  const orig = s.create(order());
  const first = s.saveItem({ id: '1', version: 1, price: 1900 });
  assert.equal(first.version, 2);
  assert.throws(() => s.saveItem({ id: '3', version: 1, sold: true }), { status: 409 });
  const updated = s.saveItem({ id: '3', version: 2, sold: true });
  assert.equal(updated.version, 3);
  assert.deepEqual(s.create(order()), orig);
  assert.throws(() => s.create(order({ mode: '打包' })), { status: 409 });
  const changed = order({ requestId: 'check-create-002', mode: '打包', table: '12' });
  assert.throws(() => s.create(changed), { status: 409 });
  changed.version = 3;
  assert.throws(() => s.create(changed), { status: 409 });
  assert.deepEqual(s.orders(), [orig]);
  changed.lines = [{ id: '1', qty: 1, note: '免葱、少辣' }];
  const next = s.create(changed);
  assert.equal(next.total, 1900);
  assert.equal(next.no, 'A002');
  assert.equal(next.mode, '打包');
  assert.deepEqual(s.orders(), [next, orig]);
  assert.equal(s.stats().total, 5700);
  assert.equal(s.saveItem({ id: '3', sold: false, version: 3 }).items[2].sold, false);
});

test('新增和局部修改菜品；无效值、重名、非法编号不会更改菜单', t => {
  const s = open(t);
  const original = s.menu();
  for (const patch of [
    { id: 1 }, { id: '07' }, { name: ' ' }, { name: '卤'.repeat(25) }, { category: '未知' },
    { image: '../logo' }, { price: -10 }, { price: 0 }, { price: 2.2 }, { price: '10' },
    { desc: '<b>标签' }, { sold: 1 }, { flavors: 'true' }, { version: '1' },
  ]) assert.throws(() => s.saveItem({ version: 1, id: '1', ...patch }), { status: 400 });
  assert.throws(() => s.saveItem({ id: '99', version: 1, price: 1 }), { status: 404 });
  assert.throws(() => s.saveItem({ id: '2', version: 1, name: '鱼籽炸酱面' }), { status: 409 });
  assert.deepEqual(s.menu(), original);
  const added = s.saveItem({ version: 1, name: ' 热豆浆 ', price: 350, category: '饮品' }).items.at(-1);
  assert.deepEqual(added, { id: '7', name: '热豆浆', price: 350, category: '饮品', desc: '', sold: false, image: '5', flavors: false });
  assert.deepEqual(s.saveItem({ version: 2, id: '7', price: 360 }).items.at(-1), { ...added, price: 360 });
});

test('无效订单整单拒绝，不占取餐号，不写销量', t => {
  const s = open(t);
  for (const bad of [
    { table: '13' }, { table: 1 }, { table: '00' }, { table: '1' }, { mode: '外卖' },
    { lines: [] }, { lines: [null] }, { version: 0 }, { requestId: 'a' }, { requestId: 'x'.repeat(81) },
    { requestId: '../check-create-001' },
  ]) assert.throws(() => s.create(order(bad)), { status: 400 });
  for (const bad of [
    { id: 2 }, { qty: 0 }, { qty: -1 }, { qty: '2' }, { qty: 0.5 }, { qty: 99 },
    { note: '其他' }, { note: '少辣', id: '3' },
  ]) {
    assert.throws(() => s.create(order({ lines: [{ id: '2', qty: 1 }, { id: '1', qty: 1, ...bad }] })), { status: 400 });
  }
  assert.throws(() => s.create(order({ lines: [{ id: '8', qty: 1 }] })), { status: 404 });
  assert.throws(() => s.get('a'.repeat(32)), { status: 404 });
  assert.throws(() => s.ack('A001'), { status: 400 });
  assert.equal(s.stats().count, 0);
  assert.equal(s.create(order()).no, 'A001');
});

test('后厨回执以首次接收为准；推进可重试、禁止跳步和倒退', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 18, 5) });
  const s = open(t);
  const first = s.create(order());
  t.mock.timers.tick(2100);
  const received = s.ack(first.id);
  assert.equal(received.ack, first.created + 2100);
  t.mock.timers.tick(800);
  assert.deepEqual(s.ack(first.id), received);
  assert.throws(() => s.advance(first.id, 'wrong'), { status: 400 });
  assert.throws(() => s.advance(first.id, 'ready'), { status: 409 });
  for (const status of ['cooking', 'ready', 'done']) {
    const current = s.advance(first.id, status);
    assert.equal(current.status, status);
    assert.deepEqual(s.advance(first.id, status), current);
    assert.deepEqual(s.create(order()), current);
    assert.throws(() => s.advance(first.id, 'pending'), { status: 409 });
  }
  assert.equal(s.orders()[0].status, 'done');
});

test('北京时间跨日：保留在做订单、排除昨日完成，不复用活跃取餐号', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 18, 15, 59, 59) });
  const s = open(t);
  const active = s.create(order());
  const old = s.create(order({ requestId: 'check-create-002' }));
  finish(s, old.id);
  assert.equal(s.stats().count, 2);
  t.mock.timers.tick(1000);
  assert.deepEqual(s.orders(), [active]);
  assert.equal(s.stats().count, 0);
  const late = s.create(order({ requestId: 'check-create-003' }));
  assert.equal(late.no, 'A002');
  assert.equal(s.stats().count, 1);
  finish(s, active.id);
  finish(s, late.id);
  assert.deepEqual(s.orders().map(o => o.id), [late.id]);
  t.mock.timers.tick(86400000);
  assert.equal(s.create(order({ requestId: 'check-create-004' })).no, 'A001');
});

test('临时文件：两连接重试不重复出票，关库重开保留菜单和历史快照', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mian-store-'));
  const path = join(dir, 'orders.db');
  try {
    const a = new Store(path);
    let original;
    try {
      const b = new Store(path);
      try {
        original = a.create(order());
        assert.deepEqual(b.create(order()), original);
        b.saveItem({ id: '1', name: '招牌面', price: 1999, version: 1 });
        assert.throws(() => a.saveItem({ id: '2', price: 1000, version: 1 }), { status: 409 });
        a.ack(original.id);
        b.advance(original.id, 'cooking');
      } finally { b.close(); }
    } finally { a.close(); }
    const reopened = new Store(path);
    try {
      assert.equal(reopened.menu().items[0].name, '招牌面');
      assert.equal(reopened.stats().count, 1);
      const again = reopened.create(order());
      assert.equal(again.id, original.id);
      assert.deepEqual(again.lines, original.lines);
      assert.ok(again.ack >= original.created);
      assert.equal(again.status, 'cooking');
    } finally { reopened.close(); }
  } finally {
    for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
    rmdirSync(dir);
  }
});
