import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const seed = [
  ['鱼籽炸酱面', '主食', '鱼籽搭配炸酱，拌匀再吃', 1800, 1],
  ['芝麻热干面', '主食', '芝麻酱拌面，趁热拌开', 1200, 1],
  ['五香卤蛋', '小吃', '卤制鸡蛋，每份一枚', 200, 0],
  ['鲜肉小馄饨', '主食', '鲜肉馅小馄饨，带汤', 1400, 1],
  ['冰豆浆', '饮品', '冰镇豆浆，每份一杯', 400, 0],
  ['凉拌黄瓜', '小吃', '现拌黄瓜，每份一碟', 600, 0],
];
const stages = ['pending', 'cooking', 'ready', 'done'];
const notes = ['正常', '免葱', '少辣', '免葱、少辣'];
const categoryImage = new Map([['主食', '1'], ['小吃', '6'], ['饮品', '5']]);
const dayMs = 86400000;
const offset = 8 * 3600000;
const dayStart = now => Math.floor((now + offset) / dayMs) * dayMs - offset;

function check(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
function object(o) {
  check(o !== null && typeof o === 'object' && !Array.isArray(o), '请提交有效的数据');
}
function itemId(id) {
  check(typeof id === 'string' && /^[1-9]\d{0,11}$/.test(id), '菜品编号无效');
  return id;
}
function ticketId(id) {
  check(typeof id === 'string' && /^[a-f0-9]{32}$/.test(id), '订单编号无效');
  return id;
}
function clean(value, label, limit) {
  check(typeof value === 'string' && !/[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(value), label + '含有无效字符');
  value = value.trim().normalize('NFC');
  check([...value].length <= limit, label + '最多' + limit + '个字');
  return value;
}
function validVersion(version) {
  check(Number.isSafeInteger(version) && version > 0, '菜单版本无效，请刷新');
}
function lineInput(lines) {
  check(Array.isArray(lines) && lines.length >= 1 && lines.length <= 99, '请核对购物车中的菜品数量');
  const result = [];
  let count = 0;
  for (const line of lines) {
    object(line);
    const { id, qty, note = '正常' } = line;
    itemId(id);
    check(Number.isInteger(qty) && qty > 0 && qty <= 99, '每行菜品数量应为1至99份');
    check(notes.includes(note), '请选择菜单提供的口味');
    count += qty;
    check(count <= 99, '每单最多99份，请分开下单');
    result.push({ id, qty, note });
  }
  return result;
}

// 订单 API 只返回成交快照，不向客户端暴露内部流水号、请求号或请求体。
function ticket(row) {
  check(row, '没有找到这张订单', 404);
  return {
    id: row.id, no: 'A' + String(row.number).padStart(3, '0'),
    table: row.desk, mode: row.mode, created: row.created, ack: row.ack,
    status: row.status, total: row.total, lines: JSON.parse(row.lines),
  };
}

export class Store {
  #db;
  constructor(dbPath) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    const db = this.#db = new DatabaseSync(dbPath);
    try {
      db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
      this.#atomic(() => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS settings (
            singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
            version INTEGER NOT NULL CHECK(version > 0)
          ) STRICT;
          CREATE TABLE IF NOT EXISTS dishes (
            id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
            category TEXT NOT NULL, description TEXT NOT NULL, price INTEGER NOT NULL CHECK(price > 0),
            sold INTEGER NOT NULL, image TEXT NOT NULL, flavors INTEGER NOT NULL
          ) STRICT;
          CREATE TABLE IF NOT EXISTS tickets (
            seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
            request_id TEXT NOT NULL UNIQUE, request_body TEXT NOT NULL,
            day INTEGER NOT NULL, number INTEGER NOT NULL,
            desk TEXT NOT NULL, mode TEXT NOT NULL, created INTEGER NOT NULL, ack INTEGER,
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','cooking','ready','done')),
            total INTEGER NOT NULL CHECK(total > 0), lines TEXT NOT NULL CHECK(json_valid(lines)),
            UNIQUE(day,number)
          ) STRICT;
          CREATE UNIQUE INDEX IF NOT EXISTS active_no ON tickets(number) WHERE status <> 'done';
        `);
        if (db.prepare('INSERT OR IGNORE INTO settings VALUES (1,1)').run().changes) {
          const add = db.prepare('INSERT INTO dishes VALUES (?,?,?,?,?,0,?,?)');
          seed.forEach(([name, category, desc, price, flavors], i) =>
            add.run(i + 1, name, category, desc, price, String(i + 1), flavors));
        }
      });
    } catch (err) {
      db.close();
      throw err;
    }
  }

  // 在校验版本、检查请求号、取号之前获取写锁，避免第二个进程同时出单或改价。
  #atomic(work) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.#db.exec('COMMIT');
      return result;
    } catch (err) {
      // 较早版本的 node:sqlite 没有 isTransaction 属性，报错时同样需要释放事务。
      if (this.#db.isTransaction !== false) this.#db.exec('ROLLBACK');
      throw err;
    }
  }

  menu() {
    // 单次查询确保版本与明细来自同一个快照。
    const rows = this.#db.prepare(`SELECT version, id, name, category, description AS 'desc',
      price, sold, image, flavors FROM settings CROSS JOIN dishes ORDER BY id`).all();
    const items = rows.map(({ id, name, category, desc, price, sold, image, flavors }) =>
      ({ id: String(id), name, category, desc, price, sold: Boolean(sold), image, flavors: Boolean(flavors) }));
    return { version: rows[0].version, items };
  }

  saveItem(patch) {
    object(patch);
    validVersion(patch.version);
    return this.#atomic(() => {
      const menu = this.menu();
      check(menu.version === patch.version, '菜单已变化，请刷新后再编辑', 409);
      const adding = patch.id === undefined || patch.id === '';
      const id = adding ? String(Number(menu.items.at(-1).id) + 1) : itemId(patch.id);
      const current = menu.items.find(d => d.id === id);
      check(adding || current, '菜品不存在', 404);
      const { name: rawName, category = '主食', desc: rawDesc = '', price,
        sold = false, image = categoryImage.get(category), flavors = false } = { ...current, ...patch };
      const name = clean(rawName, '菜名', 24);
      const desc = clean(typeof rawDesc === 'string' ? rawDesc.replace(/[\r\n]+/g, ' ') : rawDesc, '简介', 80);
      check(name.length, '请填写菜名');
      check(!menu.items.some(d => d.id !== id && d.name === name), '该菜名已经存在', 409);
      check(categoryImage.has(category), '请从主食、小吃、饮品中选择分类');
      check(Number.isInteger(price) && price >= 1 && price <= 999999, '价格应为0.01至9999.99元，最多两位小数');
      check(typeof sold === 'boolean' && typeof flavors === 'boolean', '菜品状态无效');
      check(typeof image === 'string' && /^[1-6]$/.test(image), '请选择菜单中的图片');
      const data = [name, category, desc, price, Number(sold), image, Number(flavors), Number(id)];
      const query = adding
        ? 'INSERT INTO dishes(name,category,description,price,sold,image,flavors,id) VALUES(?,?,?,?,?,?,?,?)'
        : 'UPDATE dishes SET name=?,category=?,description=?,price=?,sold=?,image=?,flavors=? WHERE id=?';
      this.#db.prepare(query).run(...data);
      this.#db.exec('UPDATE settings SET version=version+1');
      return this.menu();
    });
  }

  create(input) {
    object(input);
    const { version, table, mode, requestId } = input;
    validVersion(version);
    check(typeof table === 'string' && /^(0[1-9]|1[0-2])$/.test(table), '请重新扫描桌码');
    check(mode === '堂食' || mode === '打包', '请选择堂食或打包');
    check(typeof requestId === 'string' && /^[a-zA-Z0-9_-]{16,80}$/.test(requestId), '请求编号无效');
    const lines = lineInput(input.lines);
    const body = JSON.stringify({ version, table, mode, lines });
    return this.#atomic(() => {
      // 先处理重复提交：第一次已成交但客户断网，重试时即使现已售罄也应返回原票。
      const previous = this.#db.prepare('SELECT * FROM tickets WHERE request_id=?').get(requestId);
      if (previous) {
        check(previous.request_body === body, '请求编号已用于其他订单，请重新核对', 409);
        return ticket(previous);
      }
      const menu = this.menu();
      check(menu.version === version, '菜单已更新，请重新核对价格和在售菜品', 409);
      let total = 0;
      const snapshot = lines.map(({ id, qty, note }) => {
        const dish = menu.items.find(d => d.id === id);
        check(dish, '菜品不存在，请重新选餐', 404);
        check(!dish.sold, dish.name + '已售罄，请重新选餐', 409);
        check(dish.flavors || note === '正常', dish.name + '不支持选择口味');
        total += dish.price * qty;
        return { id, name: dish.name, qty, note, price: dish.price };
      });
      const now = Date.now();
      const day = dayStart(now);
      let { number } = this.#db.prepare('SELECT coalesce(max(number),0)+1 AS number FROM tickets WHERE day=?').get(day);
      const active = this.#db.prepare("SELECT 1 FROM tickets WHERE number=? AND status<>'done'");
      while (active.get(number)) number++;
      const id = randomBytes(16).toString('hex');
      this.#db.prepare(`INSERT INTO tickets
        (id,request_id,request_body,day,number,desk,mode,created,total,lines)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id, requestId, body, day, number, table, mode, now, total, JSON.stringify(snapshot));
      return this.get(id);
    });
  }

  get(id) {
    return ticket(this.#db.prepare('SELECT * FROM tickets WHERE id=?').get(ticketId(id)));
  }

  ack(id) {
    return this.#atomic(() => {
      this.#db.prepare('UPDATE tickets SET ack=max(created,?) WHERE id=? AND ack IS NULL').run(Date.now(), ticketId(id));
      return this.get(id);
    });
  }

  advance(id, status) {
    check(stages.includes(status), '订单状态无效');
    return this.#atomic(() => {
      const old = this.get(id);
      if (old.status === status) return old;
      check(stages.indexOf(status) === stages.indexOf(old.status) + 1, '订单状态已变更，请按顺序操作', 409);
      this.#db.prepare('UPDATE tickets SET status=? WHERE id=?').run(status, id);
      return this.get(id);
    });
  }

  orders() {
    return this.#db.prepare("SELECT * FROM tickets WHERE status<>'done' OR day=? ORDER BY seq DESC")
      .all(dayStart(Date.now())).map(ticket);
  }

  stats() {
    const orders = this.#db.prepare('SELECT total,lines FROM tickets WHERE day=? ORDER BY seq').all(dayStart(Date.now()));
    const sums = new Map();
    let total = 0;
    for (const order of orders) {
      total += order.total;
      for (const { name, qty } of JSON.parse(order.lines)) sums.set(name, (sums.get(name) ?? 0) + qty);
    }
    const top = [...sums].map(([name, qty]) => ({ name, qty })).sort((a, b) => b.qty - a.qty);
    return { count: orders.length, total, top };
  }

  close() { this.#db.close(); }
}
