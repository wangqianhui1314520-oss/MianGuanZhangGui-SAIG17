// Run from project root: node tests/three-screens.cjs (Playwright, jsqr and pngjs are dev-only).
const assert=require("node:assert/strict"),{chromium}=require('playwright')
const {PNG}=require('pngjs'),decode=require('jsqr'),fs=require('fs'),path=require('path')
const dir=process.env.TXJ_SHOTS||'临时截图'
const shot=async(page,name)=>{await page.waitForTimeout(240);await page.screenshot({path:path.join(dir,name+'.png'),fullPage:false})}
const has=(page,sel,str)=>page.waitForFunction(([s,t])=>document.querySelector(s)?.innerText.includes(t),[sel,str])
const act=(p,a)=>p.locator('[data-action="'+a+'"]').first().click()
;(async()=>{
const s=(await import('../server.mjs')).createApp({key:'',lan:true})
await new Promise(r=>s.listen(0,'0.0.0.0',r))
const origin='http://127.0.0.1:'+s.address().port
let browser,guest,admin,kitchen
try{
 const d=await (await fetch(origin+'/api/desk')).json()
 const qr=await (await fetch(origin+'/api/qr?table=06&base='+encodeURIComponent(d.bases[0]))).arrayBuffer()
 const png=PNG.sync.read(Buffer.from(qr)),url=decode(new Uint8ClampedArray(png.data),png.width,png.height).data
 assert.equal(url,d.bases[0]+'/?table=06')
 console.log('QR decode OK ·',url.includes('127.0.0.1')?'loopback':'LAN IP','· table 06')
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server']})
 const errors=[]
 async function open(route,role,viewport={width:1440,height:940}){
   const ctx=await browser.newContext({viewport,deviceScaleFactor:role?1:1.75,isMobile:!role,hasTouch:!role})
   const p=await ctx.newPage()
   p.setDefaultTimeout(6200);p.on('pageerror',e=>{errors.push(String(e));console.log('ERROR:',String(e))})
   await p.goto(route,{waitUntil:'domcontentloaded'})
   if(role){await p.locator('#pin').fill(d.pins[role]);await p.locator('#accessForm button[type=submit]').click();await p.waitForSelector('#workspace')}
   return p
 }
 fs.mkdirSync(dir,{recursive:true})
 kitchen=await open(origin+'/kitchen','kitchen')
 admin=await open(origin+'/admin','admin')
 const now=Date.now()
 guest=await open(url,null,{width:393,height:852})
 await guest.waitForSelector('.dish, .card')
 await shot(guest,'01-扫码点餐')
 await guest.locator('.helper .pills button').nth(1).click();await guest.waitForSelector('[data-action=use]')
 await has(guest,'.summary','¥38');await shot(guest,'02-智能配餐')
 await act(guest,'use');await has(guest,'#panel','¥38')
 assert.equal(await guest.locator('select').first().inputValue(),'免葱')
 await act(guest,'send')
 await has(kitchen,'#board','免葱');const elapsed=Date.now()-now
 await has(guest,'#order','后厨已收到');await has(guest,'#order','A001')
 await shot(guest,'03-顾客成交');await shot(kitchen,'04-后厨同号收单')
 console.log('mobile URL -> click 38 CNY draft -> confirm -> kitchen rendered:',elapsed,'ms; ack=A001')
 await kitchen.locator('#byDish').click();await shot(kitchen,'05-厨房汇总')
 for(const status of ['师傅正在做','可以取餐了','已取餐']){
   await kitchen.locator('[data-step]').first().click();await has(guest,'#order',status)
 }
 console.log('kitchen 3-step status returned to customer')
 await act(guest,'menu');await guest.locator('.helper .pills button').first().click();await act(guest,'use');await has(guest,'#panel','¥20')
 await admin.locator('[data-item="1"] [data-edit]').click();await admin.fill('#price','19');await admin.click('#save');await has(guest,'#panel .notice','¥19')
 await admin.locator('[data-item="3"] [data-toggle]').click();await has(guest,'#panel .notice','售罄')
 await has(guest,'#panel .money','¥19')
 await shot(guest,'06-改价重新确认');await shot(admin,'07-店主管理')
 await admin.locator('[data-tab=orders]').click();await shot(admin,'08-订单记录')
 const records=await admin.evaluate(async()=>await(await fetch('/api/staff?role=admin')).json())
 assert.equal(records.orders.length,1);assert.equal(records.orders[0].total,3800)
 console.log('menu stale 20 -> 19, no auto submit; old invoice stays 38')
 await kitchen.close();kitchen=null
 await act(guest,'send');await has(guest,'#order','等待后厨接收')
 await guest.reload({waitUntil:'domcontentloaded'});await has(guest,'#order','A002')
 kitchen=await open(origin+'/kitchen','kitchen');await has(kitchen,'#board','A002')
 await has(guest,'#order','后厨已收到');console.log('reopen kitchen after offline -> ACK A002 OK')
 await act(guest,'menu');await act(guest,'font');await guest.locator('#mode button').last().click();await guest.locator('#banner button').click();await act(guest,'review');await guest.locator('select').selectOption('少辣')
 let once=true;await guest.route('**/api/orders',async route=>{if(once){once=false;await route.fetch();return route.abort('failed')}await route.continue()})
 await act(guest,'send');await has(guest,'#panel','查询并重试原单');await act(guest,'send');await has(guest,'#order','A003');await has(kitchen,'#board','打包')
 const state=await admin.evaluate(async()=>await(await fetch('/api/staff?role=admin')).json())
 assert.equal(state.orders.length,3);assert.equal(state.stats.total,7600)
 console.log('large type · takeaway · server accepted but response dropped -> retry exactly one A003')
 await act(guest,'menu');await act(guest,'font')
 for(const width of [320,375,390,768,1024,1460]){
  await guest.setViewportSize({width,height:920})
  const overflow=()=>guest.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)
  assert((await overflow())<=1,'guest overflow '+width)
  await act(guest,'font');assert((await overflow())<=1,'large type overflow '+width);await act(guest,'font')
 }
 const pc=await browser.newPage({viewport:{width:1400,height:900}})
 await pc.goto(origin+'/?table=08',{waitUntil:'domcontentloaded'});await pc.waitForSelector('.card');await shot(pc,'09-桌面预览')
 await pc.goto(origin+'/start',{waitUntil:'domcontentloaded'});await pc.waitForSelector('#qr[src]')
 const pop=pc.waitForEvent('popup');await pc.click('[data-role=kitchen]');const staffPage=await pop;await staffPage.waitForSelector('#workspace',{timeout:5500});await staffPage.close()
 assert.deepEqual(errors,[]);console.log('responsive layout 6 widths, local shortcut login PASS')
} catch(e){for(const p of [guest,admin,kitchen])if(p&&!p.isClosed())await shot(p,'debug-'+(p===guest?'guest':p===kitchen?'kitchen':'admin')).catch(()=>{});throw e}
finally{if(browser)await browser.close();s.drain()}
})().catch(e=>{console.error(e.message,e.stack.split('\n').filter(x=>x.includes('three-screens')).slice(-2));process.exitCode=1})
