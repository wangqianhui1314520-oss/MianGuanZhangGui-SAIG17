import test from 'node:test'
import assert from 'node:assert/strict'
import {
  money, cost, count, tableValid, statusIndex, countdownLeft, mmss,
  menuDiff, changeText, stripTotal, chatOptions, NOTES, TARGET_SECONDS,
} from '../public/guest-domain.mjs'

const menu = (items, version = 1) => ({ version, items })
const dish = (id, over = {}) => ({ id, name: '菜' + id, category: '主食', desc: '', price: 1000, sold: false, image: '1', flavors: true, ...over })

test('money 整数分显示：整元不带小数，非整元两位', () => {
  assert.equal(money(3800), '¥38')
  assert.equal(money(1950), '¥19.50')
  assert.equal(money(0), '¥0')
})

test('cost/count 按行数量累加，未知菜品不计价', () => {
  const m = menu([dish('1', { price: 1800 }), dish('3', { price: 200, flavors: false })])
  const lines = [{ id: '1', qty: 2, note: '免葱' }, { id: '3', qty: 1, note: '正常' }, { id: '9', qty: 4, note: '正常' }]
  assert.equal(cost(lines, m), 3800)
  assert.equal(count(lines), 7)
})

test('桌号只接受 01–12', () => {
  assert.ok(tableValid('06')); assert.ok(tableValid('12'))
  assert.ok(!tableValid('00')); assert.ok(!tableValid('13')); assert.ok(!tableValid('6')); assert.ok(!tableValid(null))
})

test('餐票状态索引：ack 区分等待与已收到，status 优先', () => {
  assert.equal(statusIndex({ status: 'pending', ack: null }), 0)
  assert.equal(statusIndex({ status: 'pending', ack: 123 }), 1)
  assert.equal(statusIndex({ status: 'cooking', ack: 123 }), 2)
  assert.equal(statusIndex({ status: 'ready', ack: 123 }), 3)
  assert.equal(statusIndex({ status: 'done', ack: 123 }), 4)
})

test('倒计时从下单起十分钟，超时归零且不越界', () => {
  const t0 = 1_700_000_000_000
  assert.equal(countdownLeft(t0, t0), TARGET_SECONDS)
  assert.equal(countdownLeft(t0, t0 + 90_000), 510)
  assert.equal(countdownLeft(t0, t0 + 700_000), 0)
  assert.equal(mmss(510), '08:30'); assert.equal(mmss(0), '00:00')
})

test('菜单对账：售罄与改名移除，改价与口味关闭保留但提示', () => {
  const old = menu([dish('1', { price: 1800 }), dish('2'), dish('3'), dish('4')])
  const next = menu([
    dish('1', { price: 1900 }),
    dish('2', { name: '新名字' }),
    dish('3', { sold: true }),
    dish('4', { flavors: false }),
  ], 2)
  const cart = [
    { id: '1', qty: 1, note: '正常' }, { id: '2', qty: 1, note: '正常' },
    { id: '3', qty: 1, note: '正常' }, { id: '4', qty: 1, note: '免葱' },
    { id: '5', qty: 1, note: '正常' },
  ]
  const { cart: kept, diffs } = menuDiff(old, next, cart)
  assert.deepEqual(kept.map(x => x.id), ['1'])
  assert.ok(diffs.some(d => d.includes('菜1：¥18 → ¥19')))
  assert.ok(diffs.some(d => d.includes('已改为新名字')))
  assert.ok(diffs.some(d => d.includes('菜3已售罄或下架')))
  assert.ok(diffs.some(d => d.includes('已调整口味选项')))
  assert.ok(diffs.some(d => d.includes('菜品已售罄或下架')))
})

test('变更提示保留最早合计起点并去重', () => {
  const first = changeText('', ['菜1：¥18 → ¥19'], 3800, 3900)
  assert.ok(first.endsWith('合计 ¥38 → ¥39，请重新核对。'))
  const second = changeText(first, ['菜1：¥18 → ¥19', '菜3已售罄或下架，已移除'], 3900, 2000)
  assert.ok(second.includes('合计 ¥38 → ¥20，请重新核对。'))
  assert.equal(second.split('菜1：¥18 → ¥19').length, 2)
  assert.equal(stripTotal(second).includes('合计'), false)
  assert.equal(changeText(first, [], 1, 2), first)
})

test('问掌柜选项：无建议给三个示例，有建议按主食碗数与菜品推导', () => {
  const m = menu([dish('1', { name: '鱼籽炸酱面' }), dish('2', { name: '芝麻热干面' }), dish('3', { name: '五香卤蛋', category: '小吃', flavors: false })])
  assert.deepEqual(chatOptions(null, m), ['菜单有什么？', '14元想吃卤蛋', '两个人吃，预算40元，一碗不要葱，再加一个卤蛋'])
  const draft = { mode: '堂食', lines: [{ id: '1', qty: 2, note: '免葱' }, { id: '3', qty: 1, note: '正常' }] }
  const opts = chatOptions(draft, m)
  assert.ok(opts.includes('第二碗换成热干面'))
  assert.ok(opts.includes('不要卤蛋了'))
  assert.ok(opts.includes('全部打包'))
  const one = chatOptions({ mode: '打包', lines: [{ id: '1', qty: 1, note: '正常' }] }, m)
  assert.ok(one.includes('便宜一点')); assert.ok(one.includes('改为堂食'))
  const soldOut = chatOptions(draft, menu([dish('1', { name: '鱼籽炸酱面' }), dish('2', { name: '芝麻热干面', sold: true }), dish('3', { name: '五香卤蛋', category: '小吃', flavors: false })]))
  assert.ok(!soldOut.includes('第二碗换成热干面')); assert.ok(soldOut.includes('便宜一点'))
})

test('口味选项与服务器校验集一致', () => {
  assert.deepEqual(NOTES, ['正常', '免葱', '少辣', '免葱、少辣'])
})