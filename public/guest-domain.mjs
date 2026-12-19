// 顾客端纯逻辑层：核价、菜单变更对账、餐票状态、问掌柜选项。
// 浏览器（type=module）与 node --test 共用同一份实现，界面层只负责渲染。
export const NOTES = ['正常', '免葱', '少辣', '免葱、少辣']
export const CATEGORIES = ['全部', '主食', '小吃', '饮品']
export const MODES = ['堂食', '打包']
export const MAX_QTY = 99
export const TARGET_SECONDS = 600

export const money = c => '¥' + (c % 100 ? (c / 100).toFixed(2) : c / 100)
export const food = (id, menu) => menu?.items.find(i => i.id === id)
export const cost = (lines, menu) => lines.reduce((s, x) => s + (food(x.id, menu)?.price || 0) * x.qty, 0)
export const count = lines => lines.reduce((s, x) => s + x.qty, 0)
export const tableValid = t => /^(0[1-9]|1[0-2])$/.test(String(t))

// 餐票五态：0 等待接收 / 1 已收到 / 2 制作中 / 3 可取餐 / 4 已取餐
export const STATUS_TITLE = ['等待后厨接收', '后厨已收到', '师傅正在做', '可以取餐了', '已取餐']
export const STATUS_TEXT = [
  '餐单已保存，请不要重复下单。',
  '厨房屏已显示餐票，稍等片刻。',
  '面正在准备中。',
  '请核对取餐号，到柜台取餐。',
  '谢谢光临，欢迎下次再来。',
]
export const statusIndex = o => o.status === 'done' ? 4 : o.status === 'ready' ? 3 : o.status === 'cooking' ? 2 : o.ack ? 1 : 0

// 制作中目标倒计时：从下单起十分钟，超时不自动完单（只展示，不改状态）。
export const countdownLeft = (created, now = Date.now()) =>
  Math.max(0, TARGET_SECONDS - Math.floor((now - created) / 1000))
export const mmss = s => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0')

// 菜单版本变化时对购物车逐行对账：售罄/改名/口味开关变化要移除或提示，改价只提示。
export function menuDiff(oldMenu, nextMenu, cart) {
  const diffs = []
  const kept = cart.filter(x => {
    const old = food(x.id, oldMenu), fresh = food(x.id, nextMenu)
    if (!old || !fresh || fresh.sold) { diffs.push((old?.name || '菜品') + '已售罄或下架，已移除'); return false }
    if (old.name !== fresh.name) { diffs.push(old.name + '已改为' + fresh.name + '，请重新选择'); return false }
    if (old.price !== fresh.price) diffs.push(fresh.name + '：' + money(old.price) + ' → ' + money(fresh.price))
    if (!fresh.flavors && x.note !== '正常') { diffs.push(fresh.name + '已调整口味选项，请重新选择'); return false }
    return true
  })
  return { cart: kept, diffs }
}

// 变更提示保留最早一次的合计起点，去重后追加本次差异与新合计。
export function changeText(prevChange, diffs, before, after) {
  if (!diffs.length) return prevChange
  const start = prevChange.match(/合计 (¥[0-9.]+) →/)?.[1] || money(before)
  const last = prevChange.split('\n').filter(x => x && !x.startsWith('合计 '))
  return [...new Set([...last, ...diffs]), '合计 ' + start + ' → ' + money(after) + '，请重新核对。'].join('\n')
}
export const stripTotal = change => change.split('\n').filter(x => !x.startsWith('合计 ')).join('\n')

// 问掌柜的 follow-up 选项：只基于当前建议 draft 与在售菜单推导。
export function chatOptions(draft, menu) {
  if (!draft) return ['菜单有什么？', '14元想吃卤蛋', '两个人吃，预算40元，一碗不要葱，再加一个卤蛋']
  const main = draft.lines.filter(x => food(x.id, menu)?.category === '主食')
  const howMany = count(main), opts = []
  if (howMany > 1 && menu.items.some(x => x.name === '芝麻热干面' && !x.sold)) opts.push('第二碗换成热干面')
  else if (howMany) opts.push('便宜一点')
  if (draft.lines.some(x => food(x.id, menu)?.name === '五香卤蛋')) opts.push('不要卤蛋了')
  else if (draft.lines.some(x => food(x.id, menu)?.name === '冰豆浆')) opts.push('不要豆浆了')
  if (draft.lines.length) opts.push(draft.mode === '打包' ? '改为堂食' : '全部打包')
  return opts
}