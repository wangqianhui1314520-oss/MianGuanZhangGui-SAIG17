// 顾客端界面层：只负责渲染与事件，纯逻辑在 guest-domain.mjs（与 node --test 共用）。
// 设计语言：菜单纸 / 木桌汤色 / 印泥朱红；选餐→核对→取餐 步骤章贯穿；大字为一等主题。
import {
  NOTES, CATEGORIES, MODES, MAX_QTY, money, food, cost, count, tableValid,
  STATUS_TITLE, STATUS_TEXT, statusIndex, countdownLeft, mmss,
  menuDiff, changeText, stripTotal, chatOptions,
} from './guest-domain.mjs'

const $ = id => document.getElementById(id)
const esc = v => String(v ?? '').replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]))
const table = new URLSearchParams(location.search).get('table') ?? '06'
const storage = 'txj17:' + table
function load() { try { return JSON.parse(sessionStorage.getItem(storage)) || {} } catch { return {} } }
const saved = load()
let mode = saved.mode || '堂食', cart = saved.cart || [], pending = saved.pending || null, receipt = saved.receipt || null
let menu = saved.menu || null, change = saved.change || '', category = '全部', showTicket = !!receipt && !saved.shopping
let pane = '', timer, waiting = false, answering = false, draft = null, hist = [], cloud = false, chatId = 0, cdTimer = null
function save() { try { sessionStorage.setItem(storage, JSON.stringify({ mode, cart, pending, receipt, menu, change, shopping: !showTicket })) } catch {} }
const currentTable = () => mode === '堂食' ? table + ' 桌' : '打包'
const countCart = () => count(cart)
const img = x => '<img alt="" src="/img/' + Number(x.image) + '.webp">'
const ICON = {
  plus: '<svg class="ic" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M228,128a12,12,0,0,1-12,12H140v76a12,12,0,0,1-24,0V140H40a12,12,0,0,1,0-24h76V40a12,12,0,0,1,24,0v76h76A12,12,0,0,1,228,128Z"/></svg>',
  minus: '<svg class="ic" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M228,128a12,12,0,0,1-12,12H40a12,12,0,0,1,0-24H216A12,12,0,0,1,228,128Z"/></svg>',
  check: '<svg class="ic" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z"/></svg>',
  timer: '<svg class="ic" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M128,44a96,96,0,1,0,96,96A96.11,96.11,0,0,0,128,44Zm0,168a72,72,0,1,1,72-72A72.08,72.08,0,0,1,128,212ZM164.49,99.51a12,12,0,0,1,0,17l-28,28a12,12,0,0,1-17-17l28-28A12,12,0,0,1,164.49,99.51ZM92,16A12,12,0,0,1,104,4h48a12,12,0,0,1,0,24H104A12,12,0,0,1,92,16Z"/></svg>',
  bell: '<svg class="ic" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M225.29,165.93C216.61,151,212,129.57,212,104a84,84,0,0,0-168,0c0,25.58-4.59,47-13.27,61.93A20.08,20.08,0,0,0,30.66,186,19.77,19.77,0,0,0,48,196H84.18a44,44,0,0,0,87.64,0H208a19.77,19.77,0,0,0,17.31-10A20.08,20.08,0,0,0,225.29,165.93ZM128,212a20,20,0,0,1-19.6-16h39.2A20,20,0,0,1,128,212ZM54.66,172C63.51,154,68,131.14,68,104a60,60,0,0,1,120,0c0,27.13,4.48,50,13.33,68Z"/></svg>',
  chat: '<svg class="ic" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M120,128a16,16,0,1,1-16-16A16,16,0,0,1,120,128Zm32-16a16,16,0,1,0,16,16A16,16,0,0,0,152,112Zm84,16A108,108,0,0,1,78.77,224.15L46.34,235A20,20,0,0,1,21,209.66l10.81-32.43A108,108,0,1,1,236,128Zm-24,0A84,84,0,1,0,55.27,170.06a12,12,0,0,1,1,9.81l-9.93,29.79,29.79-9.93a12.1,12.1,0,0,1,3.8-.62,12,12,0,0,1,6,1.62A84,84,0,0,0,212,128Z"/></svg>',
}
function toast(text) {
  const el = $('toast'); ($('sheet').open ? $('sheet') : document.body).append(el); el.textContent = text; el.hidden = false
  clearTimeout(timer); timer = setTimeout(() => el.hidden = true, 3000)
}
function openPane(type, title, content) {
  pane = type; $('title').textContent = title; $('panel').innerHTML = content
  if (!$('sheet').open) $('sheet').showModal()
  $('sheet').scrollTop = 0
  paintSteps()
}
function closePane() { if (pending) return; if (pane === 'chat') window.speechSynthesis?.cancel(); pane = ''; $('sheet').close(); paintSteps() }
$('sheet').addEventListener('cancel', e => { e.preventDefault(); closePane() })
function errorMsg(e) { return e.status ? e.message : '网络暂时断开，请检查连接后重试。' }
async function call(url, data) {
  const ctrl = new AbortController(), id = setTimeout(() => ctrl.abort(), url === '/api/suggest' ? 26000 : 7000)
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store', ...(data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}) })
    const result = await r.json()
    if (!r.ok) throw Object.assign(new Error(result.error || '请稍后再试'), { status: r.status })
    return result
  } finally { clearTimeout(id) }
}
function connection(ok) { $('net').hidden = ok; $('net').textContent = ok ? '' : '网络暂时断开 · 正在重新连接，餐单会保留。' }
let reading = false, queued = false
async function refresh() {
  if (reading) { queued = true; return }
  reading = true
  try {
    const next = await call('/api/menu')
    if (!menu || next.version !== menu.version || next.ai !== menu.ai || $('catalog').hidden && !showTicket) {
      let diffs = []
      if (menu && menu.version !== next.version) {
        const before = cost(cart, menu)
        const res = menuDiff(menu, next, cart)
        cart = res.cart; diffs = res.diffs
        if (diffs.length) change = changeText(change, diffs, before, cost(cart, next))
        if (pane === 'chat') { chatId++; draft = null; answering = false; hist.push({ text: '菜单刚有变化，请重新问一次。' }) }
      }
      menu = next; save(); paint()
      if (!pending) { if (pane === 'review') review(); if (pane === 'chat') renderChat() }
    }
    $('loading').hidden = true
    if (receipt && receipt.status !== 'done') {
      const id = receipt.id
      try {
        const fresh = await call('/api/order?id=' + encodeURIComponent(id))
        if (receipt?.id === id && (receipt.status !== fresh.status || receipt.ack !== fresh.ack)) { receipt = fresh; save(); paint() }
      } catch (e) { if (e.status === 404) { receipt = null; showTicket = false; save(); paint() } else throw e }
    }
    connection(true)
  } catch { connection(false) } finally { reading = false; if (queued) { queued = false; refresh() } }
}
const btn = (a, label, cl = '', attr = '') => '<button class="' + cl + '" data-action="' + a + '" ' + attr + '>' + label + '</button>'
const modes = () => MODES.map(m => btn('mode', m, '', 'data-val="' + m + '" aria-pressed="' + (m === mode) + '"')).join('')
function paintSteps() {
  const idx = showTicket ? 2 : (pane === 'review' || pane === 'pending') ? 1 : 0
  document.querySelectorAll('#steps .step').forEach((s, i) => {
    s.classList.toggle('on', i === idx)
    s.classList.toggle('done', i < idx || (showTicket && i < 2))
    s.querySelector('.dot').innerHTML = (i < idx || (showTicket && i < 2)) ? ICON.check : String(i + 1)
  })
  $('ln1').classList.toggle('done', idx >= 1)
  $('ln2').classList.toggle('done', idx >= 2)
}
function paint() {
  if (!menu) return
  $('table').textContent = currentTable()
  $('order').hidden = !showTicket; $('catalog').hidden = showTicket; $('checkout').hidden = showTicket
  paintSteps()
  if (showTicket) { renderTicket(); return }
  clearInterval(cdTimer); cdTimer = null
  const hero = menu.items.find(x => !x.sold)
  $('banner').innerHTML = hero
    ? '<div class="hero">' + img(hero) + '<div class="scrim"></div><div class="txt"><div><div class="meta">今日现做 · 售完即止</div><h1 class="serif">' + esc(hero.name) + '</h1><p>' + esc(hero.desc) + '</p><div class="pr num">' + money(hero.price) + '</div></div>' + btn('add', ICON.plus, 'add', 'data-id="' + hero.id + '" aria-label="加一份' + esc(hero.name) + '"') + '</div></div>'
    : '<div class="hero empty"><h1>今天已售完</h1><p>请向店员确认供应情况。</p></div>'
  $('engine').textContent = menu.ai ? '本地 + Kimi' : '本地助手'
  $('mode').innerHTML = modes()
  $('tabs').innerHTML = CATEGORIES.map(c => btn('cat', c, 'chip', 'data-val="' + c + '" aria-pressed="' + (category === c) + '"')).join('')
  $('diff').hidden = !change; $('diff').textContent = change
  $('recent').hidden = !receipt
  if (receipt) $('recent').innerHTML = btn('ticket', '上次餐票 · ' + esc(receipt.no) + '　查看进度 →', 'recent')
  $('dishes').innerHTML = menu.items.filter(x => category === '全部' || x.category === category).map(x => {
    const n = count(cart.filter(c => c.id === x.id))
    return '<article data-food="' + x.id + '" class="card dish' + (x.sold ? ' sold' : '') + '">' + img(x) + '<div class="copy"><h3>' + esc(x.name) + '</h3><p>' + esc(x.desc) + '</p><div class="bottom"><span class="money num">' + money(x.price) + '</span>' + btn('add', x.sold ? '已售罄' : n ? '已选 ' + n + '　＋' : '＋ 加一份', 'add', 'data-id="' + x.id + '" aria-label="加一份' + esc(x.name) + '" ' + (x.sold ? 'disabled' : '')) + '</div></div></article>'
  }).join('') || '<p class="empty-note">这个分类暂时没有菜品。</p>'
  $('checkout').innerHTML = '<div class="pay"><div class="info">' + (cart.length ? '<span class="ct">' + countCart() + ' 份</span><strong class="tt num serif">' + money(cost(cart, menu)) + '</strong>' : '<small>选好餐，再核对口味</small>') + '</div>' + btn('review', cart.length ? '核对餐单 →' : '还没选餐', 'cta', cart.length ? '' : 'disabled') + '</div>'
}
function invalidate() { hist = []; draft = null; answering = false; chatId++ }
function altered() { invalidate(); if (change) change = stripTotal(change); save(); paint(); if (pane === 'review') review() }
function review() {
  if (pending) return pendingPage()
  const rows = cart.map((x, i) => {
    const item = food(x.id, menu), attr = 'data-i="' + i + '"'
    const sel = item.flavors ? '<select aria-label="' + esc(item.name) + '口味" ' + attr + '>' + NOTES.map(v => '<option ' + (v === x.note ? 'selected' : '') + '>' + v + '</option>').join('') + '</select>' : ''
    return '<div class="line"><div class="hd"><strong>' + esc(item.name) + '</strong>' + sel + '<small class="up num">单价 ' + money(item.price) + '</small></div><div class="qty"><div class="stepper">' + btn('minus', ICON.minus, '', attr + ' aria-label="减一份"') + '<b class="num">' + x.qty + '</b>' + btn('plus', ICON.plus, 'plus', attr + ' aria-label="加一份"') + '</div><b class="money num">' + money(item.price * x.qty) + '</b></div></div>'
  }).join('')
  openPane('review', '核对餐单', '<div class="row between"><strong class="serif">' + currentTable() + '</strong><div class="seg">' + modes() + '</div></div>' + (change ? '<div class="notice">' + esc(change) + '</div>' : '') + rows + (cart.length ? '<div class="sum"><div class="row between"><b>共 ' + countCart() + ' 份</b><strong class="money num serif">' + money(cost(cart, menu)) + '</strong></div><small>每份可分别选口味 · 到店结算，不会在线扣款</small></div>' : '<p>餐单空了，回菜单看看吧。</p>') + '<div class="actions">' + btn('close', '继续选餐', 'secondary') + (cart.length ? btn('send', change ? '确认新餐单' : '确认下单', 'primary') : '') + '</div>')
}
function pendingPage() {
  openPane('pending', '正在核对订单', '<p>' + (waiting ? '正在提交，请稍候…' : '还没收到服务器的确认。请用原单号重试，避免重复下单。') + '</p>' + (!waiting ? btn('send', '查询并重试原单', 'block primary') : ''))
  $('sheet').querySelector('.close').hidden = true
}
async function submit() {
  if (waiting || !pending && !cart.length) return
  if (!pending) {
    const requestId = Array.from(crypto.getRandomValues(new Uint8Array(20)), x => x.toString(16).padStart(2, '0')).join('')
    pending = { mode, table, version: menu.version, lines: cart.map(x => ({ ...x })), requestId }
  }
  waiting = true; save(); pendingPage()
  try {
    const ticket = await call('/api/orders', pending)
    receipt = ticket; pending = null; cart = []; showTicket = true; change = ''; invalidate(); save()
    $('sheet').querySelector('.close').hidden = false; closePane(); paint(); window.scrollTo(0, 0); refresh()
  } catch (e) {
    if (e.status && e.status < 500 && e.status !== 429) {
      pending = null; $('sheet').querySelector('.close').hidden = false
      change = change || e.message; save(); review(); await refresh()
    }
  } finally { waiting = false; if (pending) pendingPage() }
}
function renderTicket() {
  if (!receipt) return
  const o = receipt, index = statusIndex(o)
  clearInterval(cdTimer)
  const seal = '<img class="seal stamp" src="/seal.svg" alt="陶仙居印">'
  const tl = [0, 1, 2, 3, 4].map(i => {
    const st = i < index ? 'done' : i === index ? 'now' : 'wait'
    const cd = i === 2 && index === 2 ? '<span class="cd num" id="cd">' + mmss(countdownLeft(o.created)) + '</span>' : ''
    return '<li class="' + st + '"><span class="nd">' + (st === 'done' ? ICON.check : st === 'now' ? ICON.timer : ICON.bell) + '</span><span><span class="tt">' + STATUS_TITLE[i] + '</span><br><span class="ss">' + STATUS_TEXT[i] + '</span></span>' + cd + '</li>'
  }).join('')
  $('order').innerHTML = '<section class="receipt"><div class="ticket"><div class="hd"><div><small>取餐号</small><div class="number serif num">' + esc(o.no) + '</div></div>' + seal + '<b>' + (o.mode === '堂食' ? o.table + ' 桌 · ' : '') + o.mode + '</b></div><div class="status" role="status"><h2 class="serif">' + STATUS_TITLE[index] + '</h2><p>' + STATUS_TEXT[index] + '</p></div><ul class="tl">' + tl + '</ul>' + o.lines.map(x => '<div class="ticketline"><div>' + esc(x.name) + '<small>' + esc(x.note) + ' × ' + x.qty + '</small></div><b class="num">' + money(x.price * x.qty) + '</b></div>').join('') + '<div class="ticketline total"><b>到店结算</b><b class="money num serif">' + money(o.total) + '</b></div><small>下单时间 ' + new Date(o.created).toLocaleString('zh-CN', { hour12: false }) + ' · 超时不自动完单</small></div>' + btn('menu', '返回菜单', 'primary block') + '</section>'
  if (index === 2) cdTimer = setInterval(() => { const el = $('cd'); if (el) el.textContent = mmss(countdownLeft(o.created)); else clearInterval(cdTimer) }, 1000)
}
function renderChat() {
  const prompt = $('question')?.value || ''
  const draftUI = draft ? '<div class="summary"><b class="serif">建议餐单 · ' + draft.mode + '</b>' + draft.lines.map(x => '<div class="row between"><span>' + esc(food(x.id, menu).name) + (x.note === '正常' ? '' : ' · ' + x.note) + ' × ' + x.qty + '</span><strong class="num">' + money(food(x.id, menu).price * x.qty) + '</strong></div>').join('') + '<strong class="money num serif">合计 ' + money(cost(draft.lines, menu)) + '</strong>' + btn('use', cart.length ? '替换当前餐单并核对' : '采用建议，去核对', 'primary block', answering ? 'disabled' : '') + '</div>' : ''
  openPane('chat', 'AI 面馆掌柜', '<div id="conversation">' + (hist.length ? hist.map(h => '<div class="bubble ' + (h.me ? 'user' : 'bot') + '">' + esc(h.text) + (h.source ? '<small>　· ' + esc(h.source === 'kimi' ? 'Kimi' : '本地') + '</small>' : '') + '</div>').join('') : '<div class="bubble bot">告诉我几位、预算和口味，也可以问菜单。先出建议，你确认后才下单。</div>') + (answering ? '<div class="bubble bot typing"><i></i><i></i><i></i></div>' : '') + '</div><div class="pills">' + chatOptions(draft, menu).map(t => btn('quick', t, 'chip', 'data-q="' + t + '" ' + (answering ? 'disabled' : ''))).join('') + '</div><form id="prompt"><input id="question" aria-label="点餐问题" maxlength="160" autocomplete="off" placeholder="说说你想吃什么…" required>' + btn('ask', '发送', 'primary', answering ? 'disabled' : '') + '</form>' + (menu.ai ? '<label id="cloud-label"><input type="checkbox" id="cloud" ' + (cloud ? 'checked' : '') + '>允许 Kimi 处理开放式推荐（发送该句和在售菜单）</label>' : '<small>本地菜单助手 · 支持预算、口味和改单</small>') + draftUI + (hist.length ? btn('clear', '重新问', 'link') : ''))
  if (menu.ai) {
    const creative = document.createElement('button')
    creative.type = 'button'; creative.className = 'secondary block'; creative.textContent = '请掌柜搭一份家常饭和饮品'
    creative.hidden = !cloud; creative.disabled = answering
    creative.onclick = () => ask('今天下班太累，想吃点家常的，顺便配一杯喝的，帮我挑挑')
    $('cloud-label').after(creative); $('cloud').onchange = () => { creative.hidden = !$('cloud').checked }
  }
  const last = hist.filter(h => !h.me).at(-1)
  if (last && 'speechSynthesis' in window && !answering) {
    const read = document.createElement('button')
    read.type = 'button'; read.className = 'link'; read.textContent = '朗读回复'
    read.onclick = () => {
      speechSynthesis.cancel()
      const say = new SpeechSynthesisUtterance(last.text)
      say.lang = 'zh-CN'; say.rate = 0.94; say.onerror = e => { if (!['interrupted', 'canceled'].includes(e.error)) toast('此设备暂未提供中文语音，请查看文字建议。') }
      speechSynthesis.speak(say)
    }
    $('panel').append(read)
  }
  $('question').value = prompt
  $('prompt').onsubmit = e => { e.preventDefault(); ask($('question').value) }
  $('conversation').scrollTop = $('conversation').scrollHeight
}
async function ask(text) {
  text = text.trim(); if (answering || !text) return
  if ($('question')) $('question').value = ''
  hist.push({ me: true, text }); answering = true; renderChat()
  const id = ++chatId
  try {
    const r = await call('/api/suggest', { text, mode: draft?.mode || mode, cart: draft ? draft.lines : cart, version: menu.version, cloud })
    if (id !== chatId) return
    if (r.version !== menu.version) throw new Error('stale')
    hist.push({ text: r.reply, source: r.source })
    if (Array.isArray(r.lines)) draft = { lines: r.lines, mode: r.mode }
  } catch (e) { if (id === chatId) { hist.push({ text: errorMsg(e) }); if (e.status === 409) refresh() } }
  finally {
    if (id === chatId) { answering = false; if (pane === 'chat') { renderChat(); if (draft) $('sheet').scrollTop = $('sheet').scrollHeight } }
  }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]'); if (!b || b.disabled || !menu) return
  const { action, id, q, val, i } = b.dataset
  if (pending && action !== 'send') return
  switch (action) {
    case 'font': $('font').textContent = document.body.classList.toggle('large') ? '标准字' : '大字版'; break
    case 'mode': mode = val; altered(); break
    case 'cat': category = val; paint(); break
    case 'add': if (countCart() >= MAX_QTY) return toast('每单最多 99 份'); if (!food(id, menu)?.sold) { cart.push({ id, qty: 1, note: '正常' }); altered(); toast('已加 ' + food(id, menu).name + ' · ' + money(cost(cart, menu))) } break
    case 'review': review(); break
    case 'close': closePane(); break
    case 'minus': if (--cart[i].qty <= 0) cart.splice(+i, 1); altered(); break
    case 'plus': if (countCart() >= MAX_QTY) return toast('每单最多 99 份'); cart[i].qty++; altered(); break
    case 'send': submit(); break
    case 'chat': renderChat(); break
    case 'quick': if (pane !== 'chat') invalidate(); ask(q); break
    case 'use': if (draft && !answering) { cart = draft.lines.map(x => ({ ...x })); mode = draft.mode; altered(); review() } break
    case 'clear': invalidate(); renderChat(); break
    case 'menu': case 'ticket': showTicket = action === 'ticket'; save(); paint(); window.scrollTo(0, 0); refresh(); break
  }
})
document.addEventListener('change', e => {
  if (e.target.matches('select[data-i]')) { cart[e.target.dataset.i].note = e.target.value; altered() }
  if (e.target.id === 'cloud') cloud = e.target.checked
})
if (!tableValid(table)) $('loading').textContent = '桌号无效，请重新扫描桌上的二维码。'
else {
  if (menu) { paint(); $('loading').hidden = true }
  if (pending) pendingPage()
  refresh()
  if (window.EventSource) {
    const events = new EventSource('/api/events')
    events.onmessage = e => { if (e.data !== 'orders' || receipt) refresh() }
  }
  setInterval(() => { if (!document.hidden) refresh() }, 4000)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh() })
}