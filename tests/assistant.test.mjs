import test from 'node:test';
import assert from 'node:assert/strict';
import {suggest} from '../lib/assistant.mjs';

const menu = {version:1, items:[
  ['鱼籽炸酱面', '主食', 1800], ['芝麻热干面', '主食', 1200], ['五香卤蛋', '小吃', 200],
  ['鲜肉小馄饨', '主食', 1400], ['冰豆浆', '饮品', 400], ['凉拌黄瓜', '小吃', 600],
].map(([name,category,price], n) => ({
  id:String(n + 1), name, category, price, desc:'', sold:false, flavors:category === '主食',
}))};
const dish = (id, note = '正常', qty = 1) => ({id:String(id), note, qty});
const pair = [dish(1, '免葱'), dish(1), dish(3)];
const query = (text, cart = [], params = {}) => suggest({text, menu, cart, mode:'堂食', ...params});

test('预算和指定配菜：只看在售菜单，用分计算', async () => {
  for (const q of ['20元以内怎么搭？', '二十块能吃什么', '帮我选 · 20 元怎么搭？']) {
    const result = await query(q);
    assert.deepEqual(result.lines, [dish(1),dish(3)]);
    assert.match(result.reply, /20元/);
  }
  assert.deepEqual((await query('14 元以内，想吃卤蛋')).lines, [dish(2),dish(3)]);
  assert.equal((await query('13.99 元想吃卤蛋')).lines, null);
  const next = structuredClone(menu);
  next.items[0].price = 1899;
  next.items[2].sold = true;
  const result = await query('20元以内怎么搭？', [], {menu:next});
  assert.deepEqual(result.lines, [dish(1)]);
  assert.match(result.reply, /18\.99元/);
  assert.equal((await query('加个卤蛋', [], {menu:next})).lines, null);
  assert.equal((await query('全部打包', pair, {menu:next})).lines, null);
});

test('按人数或明确点餐，区分口味，准确生成 38 元草稿', async () => {
  let calls = 0;
  for (const q of ['两个人吃，预算40元，一碗不要葱，再加一个卤蛋', '两碗鱼籽面，一碗免葱，加个卤蛋',
    '两个人吃鱼籽面，预算四十块，一碗不要葱，再加个蛋',
    '2 碗鱼籽炸酱面，一碗免葱一碗正常，再加一颗五香卤蛋']) {
    const result = await query(q, [], {key:'fake', transport:async () => { calls++; }});
    assert.deepEqual(result.lines, pair);
    assert.equal(result.source, 'local');
    assert.match(result.reply, /38元/);
  }
  assert.equal(calls, 0);
});

test('店主修改菜名与上架新品后，不能继续将旧别名解析成原编号', async () => {
  const next = structuredClone(menu);
  next.items[0].name = '红烧牛肉面';
  next.items.push({...next.items[4], id:'17', name:'乌梅饮',price:555});
  assert.equal((await query('来碗鱼籽面', [], {menu:next})).lines, null);
  const result = await query('一碗红烧牛肉面少辣，来两杯乌梅饮，打包', [], {menu:next});
  assert.deepEqual(result.lines,[dish(1,'少辣'),dish(17,'正常',2)]);
  assert.equal(result.mode,'打包');
  assert.match(result.reply,/29\.1元/);
});

test('第二碗、打包、去蛋、便宜一点：按当前草稿改，不改原数组', async () => {
  const original = structuredClone(pair);
  let result = await query('第二碗换成热干面', original);
  assert.deepEqual(result.lines, [dish(1,'免葱'),dish(2),dish(3)]);
  assert.deepEqual(original, pair);
  assert.match(result.reply, /32元/);
  result = await query('全部打包', result.lines);
  assert.equal(result.mode,'打包');
  result = await query('不要卤蛋了', result.lines, {mode:result.mode});
  assert.deepEqual(result.lines,[dish(1,'免葱'),dish(2)]);
  assert.equal(result.mode, '打包');
  result = await query('还有没有便宜一点的', result.lines, {mode:result.mode});
  assert.deepEqual(result.lines,[dish(2,'免葱'),dish(2)]);
  assert.match(result.reply, /24元/);
  assert.equal((await query('第三碗换成热干面', pair)).lines, null);
  assert.deepEqual((await query('不要卤蛋了',[dish(3)])).lines, []);
});

test('单份口味、混合口味、继续加菜及数量限制', async () => {
  assert.deepEqual((await query('两碗热干面，一碗免葱，一碗少辣')).lines,[dish(2,'免葱'),dish(2,'少辣')]);
  assert.deepEqual((await query('第二碗免葱少辣',[dish(1,'正常',2)])).lines,[dish(1),dish(1,'免葱、少辣')]);
  assert.deepEqual((await query('再加两杯豆浆',pair)).lines,[...pair,dish(5,'正常',2)]);
  assert.equal((await query('帮我点100碗热干面')).lines, null);
  assert.equal((await query('加个卤蛋',[dish(3,'正常',99)])).lines, null);
  assert.equal((await query('豆浆免葱')).lines, null);
});

test('问价、菜单和健康、配料等疑问不改变草稿', async () => {
  const price = await query('鱼籽面多少钱？',pair);
  assert.equal(price.lines,null);
  assert.match(price.reply,/18元/);
  assert.match((await query('有哪些菜？')).reply,/鲜肉小馄饨/);
  for (const q of ['我对花生过敏，能吃热干面吗', '馄饨里含虾吗？', '卤蛋可以降糖吗？', '鱼籽面里有芝麻吗？']) {
    const result = await query(q,pair);
    assert.equal(result.lines,null,q);
    assert.match(result.reply,/店员/,q);
  }
});

const mood = '今天下班太累，想吃点家常的，顺便配一杯喝的，帮我挑挑';
const fake = 'TEST_ONLY_SECRET';
const response = (value, finish_reason = 'stop') => ({
  ok:true, json:async () => ({model:'kimi-k3.1-pro',choices:[{finish_reason,message:{content:JSON.stringify(value)}}]}),
});
test('开放式搭配：模型仅选 ID，单价、合计和用餐模式不由模型生成', async () => {
  const next = structuredClone(menu);
  next.items[0].sold = true;
  next.items[3].price = 1425;
  let config;
  const result = await query(mood, [], {key:fake, menu:next, mode:'打包', transport:async (_, request) => {
    config = request;
    return response({ids:['4','5']});
  }});
  assert.ok(config.signal);
  assert.equal(config.redirect,'error');
  assert.ok(!config.body.includes(fake) && !config.body.includes('鱼籽炸酱面'));
  assert.equal(result.source,'kimi');
  assert.deepEqual(result.lines,[dish(4),dish(5)]);
  assert.match(result.reply,/18\.25元/);
  assert.equal(result.mode, '打包');
  assert.ok(!JSON.stringify(result).includes(fake));
});

test('拒绝售罄、未知、重复、额外字段、截断、未授权或无效模型响应，不泄露上游信息', async () => {
  const next = structuredClone(menu);
  next.items[0].sold = true;
  for (const bad of [
    response({ids:['1']}), response({ids:['2','999']}), response({ids:['2','2']}),
    response({ids:['2'],price:1}), response({ids:['2'],reply:fake}), response({ids:[4]}),
    response({ids:['2','4']}), response({ids:['2']}, 'length'), {ok:false,status:401},
    {ok:true,json:async () => {throw Error(fake);}}, null,
  ]) {
    const result = await query(mood, [], {menu:next,key:fake,transport:async () => {
      if (!bad) throw new DOMException(fake,'TimeoutError');
      return bad;
    }});
    assert.equal(result.source, 'local');
    assert.equal(result.lines, null);
    assert.ok(!JSON.stringify(result).includes(fake));
  }
});
