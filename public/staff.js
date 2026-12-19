'use strict'
const $ = id => document.getElementById(id)
const role = location.pathname.startsWith('/kitchen') ? 'kitchen' : 'admin'
const chef = role === 'kitchen'
const title = chef ? '后厨看板' : '店主后台'
const slots = {pending:'待制作', cooking:'制作中', ready:'待取餐', done:'已完成'}
const advance = {pending:'cooking', cooking:'ready', ready:'done'}
const actions = {pending:'开始制作', cooking:'制作完成', ready:'确认取餐'}
const photos = ['鱼籽炸酱面','芝麻热干面','五香卤蛋','鲜肉小馄饨','冰豆浆','凉拌黄瓜']
const icons = {
  pot:'M3 11h18v1a9 8 0 0 1-18 0zM8 21h8M7 8C5 6 9 5 7 3m5 5c-2-2 2-3 0-5m5 5c-2-2 2-3 0-5',
  phone:'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2ZM10 18h4',
  store:'M4 12v9h16v-9M2 9l2-6h16l2 6a3.33 3.33 0 0 1-6.66 0 3.34 3.34 0 0 1-6.68 0A3.33 3.33 0 0 1 2 9Zm7 12v-6h6v6',
  leave:'M11 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6M9 12h12m-5-5 5 5-5 5',
  bell:'M5 9a7 7 0 0 1 14 0c0 6 2 6 2 8H3c0-2 2-2 2-8Zm5 11q2 3 4 0',
  mute:'m3 3 18 18M7 7C5 10 6 14 3 17h14m-7 3q2 3 4 0m6-7c-1-2 1-10-8-10h-1',
  time:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM12 6v6l4 2',
  list:'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',
  book:'M3 4h7q2 0 2 2 0-2 2-2h7v15h-7q-2 0-2 2 0-2-2-2H3Zm9 2v15',
  qr:'M3 3h7v7H3Zm11 0h7v7h-7ZM3 14h7v7H3Zm11 0v3h3v4m4 0h-1m1-7v2m-7 5v-1',
  plus:'M4 12h16M12 4v16',
  edit:'M13 5H5q-2 0-2 2v12q0 2 2 2h12q2 0 2-2v-7m-9 3 4-1 8-8-4-4-8 8Z',
  print:'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zm11-3h1',
  close:'M5 5l14 14M19 5 5 19',
  check:'m4 12 5 5L20 6',
  arrow:'M4 12h16m-6-6 6 6-6 6',
  copy:'M9 9h12v12H9ZM15 5V3H3v12h2',
  receipt:'M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21Zm4 5h6m-6 4h6'
}
function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`
}
function esc(val) {
  const codes = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}
  return String(val ?? '').replace(/[&<>"']/g, c => codes[c])
}
const pad = n => String(n).padStart(2,'0')
const money = cents => '¥' + (Number(cents) / 100).toFixed(2).replace(/\.00$/,'')
function time(stamp, seconds=false) {
  const date = new Date(stamp)
  return `${pad(date.getHours())}:${pad(date.getMinutes())}${seconds ? ':' + pad(date.getSeconds()) : ''}`
}
const elapsed = ms => Math.max(0, Math.floor(ms / 1000))
function photo(n) {
  return `<span class="photo">${icon('pot')}${/^[1-6]$/.test(n) ? `<img src="/img/${n}.webp" alt="">` : ''}</span>`
}
document.addEventListener('error', event => {
  const img = event.target
  if (!(img instanceof HTMLImageElement)) return
  if (img.closest('.photo')) img.hidden = true
  if (img.closest('#preview')) toast('桌码生成失败，请检查门店地址。')
}, true)
document.title = title + ' · 陶仙居'
document.body.className = role
document.querySelector(`nav a[href="/${role}"]`).setAttribute('aria-current','page')
document.querySelectorAll('[data-icon]').forEach(el => el.insertAdjacentHTML('afterbegin',icon(el.dataset.icon)))
$('title').textContent = title
$('gateTitle').textContent = title + '登录'
$('pinLabel').textContent = (chef ? '后厨' : '店主') + '口令'
$('enter').textContent = '进入' + title
$('kitchenPanel').hidden = $('kitchenTools').hidden = !chef
$('adminPanel').hidden = $('adminTabs').hidden = chef

let data, source, session = 0, fetching = false, queued = false, online = false
let seen = new Set(), acking = new Set(), changing = new Set(), lastMenu = '', lastOrders = '', lastStats = ''
let activeTab = 'menu', table = '06', editing, audio, audible = false, toastTimer
function toast(message) {
  clearTimeout(toastTimer)
  $('toast').hidden = false
  $('toast').textContent = message
  toastTimer = setTimeout(() => { $('toast').hidden = true }, 3300)
}
function status(kind, message) {
  $('connection').className = kind
  $('connection').textContent = message
}
function signOut(error='') {
  session++
  source?.close()
  source = null
  data = null
  lastMenu = lastOrders = lastStats = ''
  seen.clear()
  acking.clear()
  changing.clear()
  online = audible = false
  document.querySelectorAll('dialog[open]').forEach(d => d.close())
  $('workspace').hidden = true
  for (const id of ['items','history','recordList','stats','preview','sheets','board','dishList','base']) $(id).replaceChildren()
  delete $('base').dataset.signature
  $('filter').value = ''
  $('dishList').hidden = true
  $('byDish').setAttribute('aria-expanded','false')
  document.body.classList.remove('printing')
  table = '06'
  tab('menu')
  $('itemForm').reset()
  $('accessForm').reset()
  $('gate').hidden = false
  $('logout').hidden = $('retry').hidden = $('warning').hidden = $('toast').hidden = true
  $('fields').hidden = false
  $('gateHint').textContent = chef ? '在门店电脑启动页查看后厨口令。登录后请保持看板在前台显示。' : '在门店电脑启动页查看店主口令，登录后可管理菜品、订单与桌码。'
  $('accessError').textContent = error
  status('', '未登录')
}
async function request(url, body) {
  const tick = session
  const options = body ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)} : {}
  let res, result
  try {
    res = await fetch(url,{...options,cache:'no-store',signal:AbortSignal.timeout?.(12000)})
    result = await res.json()
  } catch {
    throw new Error('连接门店失败，请检查网络后重试。')
  }
  if (!res.ok) {
    if (res.status === 401 && tick === session && url !== '/api/login') signOut(data ? '登录已失效，请重新登录。' : '')
    const err = new Error(result.error || '操作失败，请重试。')
    err.status = res.status
    throw err
  }
  return result
}
$('accessForm').addEventListener('submit',async event => {
  event.preventDefault()
  $('enter').disabled = true
  $('accessError').textContent = ''
  try {
    await request('/api/login',{role,pin:$('pin').value})
    $('pin').value = ''
    await refresh()
  } catch (e) {
    $('accessError').textContent = e.message
    $('pin').select()
  } finally { $('enter').disabled = false }
})
$('retry').onclick = () => refresh()
$('logout').onclick = async () => {
  $('logout').disabled = true
  try {
    await request('/api/logout',{role})
    signOut()
  } catch (e) { if (data) toast(e.message) }
  finally { $('logout').disabled = false }
}
async function refresh() {
  if (fetching) { queued = true; return }
  fetching = true
  const tick = session
  try {
    const next = await request('/api/staff?role=' + role)
    if (tick !== session) return
    const first = !data
    data = next
    online = true
    $('gate').hidden = true
    $('workspace').hidden = $('logout').hidden = false
    $('warning').hidden = true
    status('live','已连接')
    if (first && 'EventSource' in window) {
      source = new EventSource('/api/events')
      source.onmessage = () => { if (data) refresh() }
    }
    if (chef) drawKitchen(first)
    else drawAdmin()
    clock()
  } catch (e) {
    if (e.status === 401 || tick !== session) return
    online = false
    status('lost','连接中断')
    if (!data) {
      $('retry').hidden = false
      if (location.protocol === 'file:') {
        $('gateTitle').textContent = '未连接门店服务'
        $('gateHint').textContent = '请勿直接双击打开本文件：先双击「启动面馆掌柜.cmd」，再在浏览器访问 http://127.0.0.1:8721/admin（后厨 /kitchen）。'
      } else {
        $('gateHint').textContent = e.status ? e.message : '无法连接门店服务：请确认「启动面馆掌柜.cmd」已运行，然后点重试。'
      }
    } else {
      $('warning').hidden = false
      $('warning').textContent = '门店连接中断，当前为上次同步的内容。正在自动重连…'
    }
  } finally {
    fetching = false
    if (queued) { queued = false; if (data) refresh() }
  }
}
function clock() {
  if (!data) return
  const now = new Date()
  const date = `${now.getMonth()+1} 月 ${now.getDate()} 日  ·  星期${'日一二三四五六'[now.getDay()]}`
  $('date').textContent = date + (chef ? '   /   ' + time(now,true) : '   /   今日营业')
  if (!chef) return
  document.querySelectorAll('[data-since]').forEach(el => {
    const sec = elapsed(Date.now() - Number(el.dataset.since))
    const cooking=el.closest('.ticket')?.classList.contains('cooking')
    const remaining=600-sec, shown=cooking?Math.abs(remaining):sec
    const caption=cooking?(remaining>=0?'剩 ':'超 '):''
    el.querySelector('b').textContent = caption+`${pad(Math.floor(shown/60))}:${pad(shown%60)}`
    el.title=cooking?'出餐目标：下单后 10 分钟':'下单后已等待'
    el.classList.toggle('late',sec >= 600)
  })
}
function chime() {
  if (!audible || !audio) return
  for (const [index,frequency] of [784,1046.5].entries()) {
    const oscillator = audio.createOscillator(), gain = audio.createGain()
    const start = audio.currentTime + .18*index
    oscillator.frequency.value = frequency
    gain.gain.setValueAtTime(.001,start)
    gain.gain.exponentialRampToValueAtTime(.22,start+.025)
    gain.gain.exponentialRampToValueAtTime(.001,start+.5)
    oscillator.connect(gain).connect(audio.destination)
    oscillator.start(start)
    oscillator.stop(start+.6)
  }
}
function soundButton() {
  $('ring').setAttribute('aria-pressed',String(audible))
  $('ring').innerHTML = audible ? icon('bell')+'响铃已开' : icon('mute')+'开启响铃'
}
$('ring').onclick = async () => {
  try {
    if (!audible) {
      audio ||= new AudioContext()
      await audio.resume()
    }
    audible = !audible
    soundButton()
    chime()
  } catch { audible = false; soundButton(); toast('浏览器未允许声音，请检查设置。') }
}
function empty(text, hint='', image='receipt') {
  return `<div class="empty">${icon(image)}<b>${text}</b>${hint ? `<p>${hint}</p>` : ''}</div>`
}
const seat = order => order.mode === '堂食' ? esc(order.table)+' 桌' : esc(order.no)
const label = order => order.mode === '堂食' ? '单号 '+esc(order.no) : '取餐号'
const lightNotes = new Set(['正常','标准','默认','常规','正常口味','默认口味','无'])
function notes(value) {
  return value && !lightNotes.has(value.trim()) ? `<span class="note">${esc(value)}</span>` : ''
}
function ticket(order) {
  const tone = order.status
  return `<article class="ticket ${tone}" data-receipt="${esc(order.id)}">
    <div class="row spread">
      <div class="row"><strong class="seat">${seat(order)}</strong><span class="mode ${order.mode === '打包' ? 'pack':''}">${esc(order.mode)}</span></div>
      <span class="age" data-since="${Number(order.created)}" title="下单后已等待">${icon('time')}<b>00:00</b></span>
    </div>
    <div class="ticketNo">${label(order)}<span>·</span>${time(order.created)} 下单</div>
    <div class="meal">${order.lines.map(item=>`<div class="dish">
      <div class="row spread"><b>${esc(item.name)}</b><b class="qty">× ${Number(item.qty)}</b></div>${notes(item.note)}
    </div>`).join('')}</div>
    <div class="foot"><div>${order.lines.reduce((n,item) => n+Number(item.qty),0)} 份 · ${money(order.total)}</div>
    <button class="step" data-step="${esc(order.id)}" data-state="${tone}" ${changing.has(order.id) ? 'disabled':''}>${actions[tone]}${icon(tone==='ready'?'check':'arrow')}</button></div>
  </article>`
}
function drawKitchen(first) {
  if (first) soundButton()
  const waiting = data.orders.filter(o => Object.hasOwn(advance,o.status)).sort((a,b) => a.created-b.created)
  const updated = JSON.stringify(data.orders)
  if (updated !== lastOrders) {
    const newcomers = waiting.filter(o => o.status === 'pending' && !seen.has(o.id))
    waiting.forEach(o => seen.add(o.id))
    if (!first && newcomers.length) {
      toast(`${newcomers.length} 张新餐票 · ${newcomers.map(o=>o.mode === '堂食' ? o.table+' 桌' : o.no).slice(0,3).join('、')}`)
      chime()
    }
    if (first) {
      $('board').innerHTML = Object.keys(advance).map(tone => `<section class="column ${tone}" id="${tone}">
      <div class="coltitle"><h2>${icon(tone==='pending'?'receipt':tone==='cooking'?'pot':'bell')}${slots[tone]} <span></span></h2><small></small></div>
      <div class="stack"></div></section>`).join('')
    }
    const blanks = {pending:['暂无新单','收到新餐票后在这里显示'],cooking:['暂无制作中的餐品','点击「开始制作」接单'],ready:['暂无待取餐品','出餐后在这里核对取餐号']}
    for (const tone of Object.keys(advance)) {
      const queue = waiting.filter(o => o.status === tone)
      const column = $(tone)
      column.querySelector('h2 span').textContent = queue.length
      column.querySelector('small').textContent = queue.length ? `${queue.reduce((sum,o)=>sum+o.lines.reduce((n,l)=>n+l.qty,0),0)} 份` : ''
      const stamp = JSON.stringify(queue.map(o=>[o.id,o.status]))
      const stack = column.querySelector('.stack')
      if (stack.dataset.ids !== stamp) {
        stack.dataset.ids = stamp
        stack.innerHTML = queue.length ? queue.map(ticket).join('') : empty(...blanks[tone],tone==='pending'?'receipt':tone==='cooking'?'pot':'bell')
      }
    }
    $('archive').innerHTML = icon('time')+'已完成 '+data.orders.filter(o=>o.status==='done').length
    if (!$('dishList').hidden) byDish()
    if ($('record').open) records()
    lastOrders = updated
  }
  if (!document.hidden && waiting.some(o => !o.ack && !acking.has(o.id))) requestAnimationFrame(()=>requestAnimationFrame(acknowledge))
}
async function acknowledge() {
  if (!chef || !data || document.hidden || !online || $('workspace').hidden) return
  const rendered = new Set([...document.querySelectorAll('#board [data-receipt]')].map(el=>el.dataset.receipt))
  for (const o of data.orders) {
    if (o.ack || !rendered.has(String(o.id)) || acking.has(o.id)) continue
    acking.add(o.id)
    request('/api/ack',{id:o.id}).catch(()=>{}).finally(()=>acking.delete(o.id))
  }
}
$('board').onclick = async event => {
  const btn = event.target.closest('[data-step]')
  if (!btn || !data) return
  const order = data.orders.find(o => String(o.id)===btn.dataset.step)
  if (!order || order.status !== btn.dataset.state || changing.has(order.id)) return
  changing.add(order.id)
  btn.disabled = true
  try {
    await request('/api/status',{id:order.id,status:advance[order.status]})
    if (data && order.status === 'ready') toast(order.no+' 已取餐')
  } catch(e) { if (data) toast(e.message) }
  finally {
    changing.delete(order.id)
    if (data) {
      for (const other of document.querySelectorAll('[data-step]')) {
        if (other.dataset.step === btn.dataset.step) other.disabled = false
      }
      refresh()
    }
  }
}
function byDish() {
  const groups = new Map()
  for (const order of data.orders) {
    if (order.status !== 'pending' && order.status !== 'cooking') continue
    for (const item of order.lines) {
      if (!groups.has(item.name)) groups.set(item.name, {qty:0, rows:[]})
      const group = groups.get(item.name)
      group.qty += item.qty
      group.rows.push(`<div class="breakdown"><b>${seat(order)}</b> ${notes(item.note)}<small>${slots[order.status]}</small><b>×${Number(item.qty)}</b></div>`)
    }
  }
  $('dishList').innerHTML = `<div class="sectionbar"><h2>按菜汇总</h2><p>只计待制作和制作中，按下方餐票出餐。</p></div>` +
    (groups.size ? `<div class="groups">${[...groups.entries()].map(([name,group])=>`<div class="group"><div class="row spread"><b>${esc(name)}</b><strong>${group.qty} 份</strong></div>${group.rows.join('')}</div>`).join('')}</div>` : empty('暂无需要制作的餐品'))
}
$('byDish').onclick = () => {
  $('dishList').hidden = !$('dishList').hidden
  $('byDish').setAttribute('aria-expanded',String(!$('dishList').hidden))
  if (!$('dishList').hidden) byDish()
}
$('archive').onclick = () => { records(); $('record').showModal() }
$('filter').onchange = records
function records() {
  const filter = chef ? 'done' : $('filter').value
  const selected = data.orders.filter(o=>!filter || o.status === filter).sort((a,b)=>b.created-a.created)
  $(chef ? 'recordList' : 'history').innerHTML = selected.length ? selected.map(o=>{
    const stamp = new Date(o.created)
    const ack = o.ack ? `后厨已收 · ${Math.max(0,(o.ack-o.created)/1000).toFixed(1)} 秒` : '等待后厨回执'
    const tone = Object.hasOwn(slots,o.status) ? o.status : 'done'
    return `<article class="entry">
       <div class="when"><b>${esc(o.no)} · ${o.mode === '堂食' ? seat(o):'打包'}</b>
       <p>${stamp.getMonth()+1}/${stamp.getDate()} ${time(stamp,true)} 下单</p></div>
       <div class="contents">${o.lines.map(l=>`<span><b>${esc(l.name)} × ${Number(l.qty)}</b> ${notes(l.note)}<small>${money(l.price*l.qty)}</small></span>`).join('')}</div>
       <div class="state"><b class="tag ${tone}">${slots[tone]}</b><p>${ack}</p></div>
       <strong class="amount">${money(o.total)}</strong></article>`
  }).join('') : empty('暂无'+(slots[filter] || '')+'订单')
}
function drawAdmin() {
  const {menu,orders,stats,ai,bases} = data
  const signature = JSON.stringify([stats,ai])
  if (signature !== lastStats) {
    const top = stats.top[0]
    $('stats').innerHTML = `<div class="metric"><span>今日订单</span><strong>${Number(stats.count)} <small>单</small></strong></div>
      <div class="metric sales"><span>今日下单金额</span><strong>${money(stats.total)}</strong></div>
      <div class="metric star"><span>今日最畅销</span><strong>${top ? `${esc(top.name)} <small>${Number(top.qty)} 份</small>`:'暂无订单'}</strong></div>
      <div class="metric model"><span>智能点单</span><b><i></i>${ai?'AI 已配置':'本地推荐'}</b></div>`
    lastStats = signature
  }
  const menuStamp = JSON.stringify(menu)
  if (menuStamp !== lastMenu) {
    drawMenu()
    lastMenu = menuStamp
  }
  const orderStamp = JSON.stringify(orders)
  if (orderStamp !== lastOrders) {
    records()
    lastOrders = orderStamp
  }
  if ($('base').dataset.signature !== JSON.stringify(bases)) {
    const old = $('base').value
    const valid = bases.filter(s=>{
      try { const u = new URL(s); return /^https?:$/.test(u.protocol) && !u.username && !u.password }
      catch { return false }
    })
    $('base').innerHTML = valid.map(base=>`<option value="${esc(base)}">${esc(base)}</option>`).join('')
    if (valid.includes(old)) $('base').value = old
    $('base').dataset.signature = JSON.stringify(bases)
    if (activeTab === 'qr') preview()
  }
}
function drawMenu() {
  const {items,version} = data.menu
  const sold = items.filter(m=>m.sold).length
  $('menuCount').textContent = `${items.length-sold} 在售 · ${sold} 售罄`
  $('items').innerHTML = items.length ? items.map(m=>`<article class="item ${m.sold?'sold':''}" data-item="${esc(m.id)}" data-version="${Number(version)}">
    ${photo(m.image)}
    <div class="details"><div><b>${esc(m.name)}</b><small>${esc(m.category)}</small></div><p>${esc(m.desc || (m.flavors?'可选口味':''))}</p></div>
    <strong class="amount">${money(m.price)}</strong>
    <button class="switch" data-toggle role="switch" aria-checked="${!m.sold}" aria-label="${esc(m.name)}在售开关" title="点击${m.sold?'恢复在售':'标为售罄'}"><i></i>${m.sold?'售罄':'在售'}</button>
    <button data-edit aria-label="编辑${esc(m.name)}">${icon('edit')}编辑</button>
  </article>`).join('') : empty('菜单还没有菜品','点击「新增菜品」开始设置')
}
function tab(name) {
  activeTab = name
  for (const b of document.querySelectorAll('[data-tab]')) {
    $(b.dataset.tab+'Panel').hidden = b.dataset.tab !== name
    b.setAttribute('aria-pressed',String(b.dataset.tab===name))
  }
  if (name==='qr' && data) preview()
}
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = ()=>tab(b.dataset.tab))
$('items').onclick = async event => {
  const btn = event.target.closest('button')
  if (!btn || !data) return
  const row = btn.closest('[data-item]')
  const item = data.menu.items.find(m=>m.id===row.dataset.item)
  if (!item) return
  if (btn.hasAttribute('data-edit')) { edit(item); return }
  btn.disabled = true
  try {
    await request('/api/item',{id:item.id,sold:!item.sold,version:Number(row.dataset.version)})
    if (data) toast(item.name + (item.sold ? ' 已恢复在售' : ' 已标为售罄'))
  } catch (e) { if (data) toast(e.message) }
  finally { if (data) await refresh(); btn.disabled = false }
}
$('create').onclick = () => edit()
function edit(item) {
  editing = {id:item?.id,version:data.menu.version}
  $('editTitle').textContent = item ? '编辑菜品' : '新增菜品'
  $('save').textContent = item ? '保存修改' : '确认新增'
  $('name').value = item?.name || ''
  $('desc').value = item?.desc || ''
  $('price').value = item ? String(item.price / 100) : ''
  $('category').value = item?.category || '主食'
  $('sold').checked = Boolean(item?.sold)
  $('flavors').checked = item?.flavors ?? true
  $('photos').innerHTML = photos.map((title,i)=>`<label title="${title}"><input type="radio" name="photo" aria-label="${title}" value="${i+1}" ${String(i+1)===(item?.image || '1') ? 'checked':''}>${photo(i+1)}</label>`).join('')
  $('formError').textContent = ''
  $('editor').showModal()
  $('name').focus()
}
$('itemForm').onsubmit = async event => {
  event.preventDefault()
  const name = $('name').value.trim(), raw = $('price').value.trim()
  const price = Math.round(Number(raw)*100)
  const error = $('formError')
  if (!name) { error.textContent = '请填写菜品名称。'; $('name').focus(); return }
  if (!/^\d+(\.\d{1,2})?$/.test(raw) || price<1 || price>999999) {
    error.textContent = '单价为 0.01 至 9999.99 元，最多保留两位小数。'
    $('price').focus()
    return
  }
  $('save').disabled = true
  try {
    await request('/api/item',{...editing,name,price,category:$('category').value,desc:$('desc').value.trim().replace(/[\r\n\t]+/g,' '),
      image:$('itemForm').elements.photo.value || '1',flavors:$('flavors').checked,sold:$('sold').checked})
    $('editor').close()
    if (data) toast(name + (editing.id ? ' 已更新':' 已新增'))
  } catch (e) {
    error.textContent = e.message + (e.status===409?' 请关闭窗口，核对最新菜单后再编辑。':'')
  } finally { $('save').disabled = false; if (data) refresh() }
}
document.querySelectorAll('[data-close]').forEach(btn=>btn.onclick=()=>btn.closest('dialog').close())
const tableIds = Array.from({length:12},(_,i)=>pad(i+1))
function poster(n,base) {
  const qr = `/api/qr?table=${n}&base=${encodeURIComponent(base)}`
  return `<section class="poster">
    <div class="brand"><span class="seal">陶</span>陶仙居</div>
    <p>武汉 · 鱼籽炸酱面</p>
    <img src="${esc(qr)}" alt="${n} 桌点餐二维码">
    <strong>${n} 桌</strong><p>微信扫码点餐</p>
  </section>`
}
function guestURL() {
  return $('base').value.replace(/\/+$/,'')+'/?table='+table
}
function preview() {
  const base = $('base').value
  const local = base && ['127.0.0.1','localhost','[::1]'].includes(new URL(base).hostname)
  $('baseHint').textContent = !base ? '暂未获取点餐地址，请检查网络。' : local ? '当前地址仅限本机，手机扫码请切换为局域网地址。' : '使用局域网地址时，请让顾客手机连接门店同一网络。'
  $('baseHint').classList.toggle('error',!!local)
  $('printAll').disabled = !base
  $('tables').innerHTML = tableIds.map(n=>`<button type="button" data-table="${n}" aria-pressed="${table===n}">${n} 桌</button>`).join('')
  $('preview').innerHTML = !base ? empty('暂无可用地址','','qr') : `${poster(table,base)}
    <a href="${esc(guestURL())}" target="_blank" rel="noopener">${esc(guestURL())}</a>
    <div class="row wrap"><button id="copyUrl">${icon('copy')}复制链接</button>
    <button id="printOne" class="primary">${icon('print')}打印此桌</button></div>`
}
$('base').onchange = preview
$('tables').onclick = event => {
  const btn = event.target.closest('[data-table]')
  if (!btn) return
  table = btn.dataset.table
  preview()
  $('tables').querySelector('[aria-pressed=true]').focus({preventScroll:true})
}
$('preview').onclick = async event => {
  if (event.target.closest('#printOne')) printTables([table])
  if (event.target.closest('#copyUrl')) {
    try {
      await navigator.clipboard.writeText(guestURL())
      toast('已复制点餐链接')
    } catch {
      const range = document.createRange()
      range.selectNodeContents($('preview').querySelector('a'))
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      let copied = false
      try { copied = document.execCommand('copy') } catch {}
      toast(copied ? '已复制点餐链接':'已选中链接，可长按复制')
    }
  }
}
$('printAll').onclick = ()=>printTables(tableIds)
async function printTables(ids) {
  const base = $('base').value
  if (!base || $('printAll').disabled) return
  $('printAll').disabled = true
  const host = $('sheets')
  host.innerHTML = ids.map(n=>poster(n,base)).join('')
  try {
    await Promise.all([...host.querySelectorAll('img')].map(img=>img.decode()))
    if (!data || base !== $('base').value) return
    document.body.classList.add('printing')
    window.print()
  } catch { toast('有桌码未加载成功，请检查网络后重试。') }
  finally { $('printAll').disabled = !$('base').value }
}
window.addEventListener('afterprint',()=>{ document.body.classList.remove('printing'); $('sheets').replaceChildren() })
document.addEventListener('visibilitychange',()=>{ if (!document.hidden && data) refresh() })
window.addEventListener('online',()=>{ if (data) refresh() })
setInterval(()=>{ if (data) refresh() },3000)
setInterval(clock,1000)
tab('menu')
refresh()
