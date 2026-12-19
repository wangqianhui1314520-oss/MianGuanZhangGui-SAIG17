import {createServer} from 'node:http'
import {readFileSync, mkdirSync} from 'node:fs'
import {join,extname,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {networkInterfaces,homedir} from 'node:os'
import {randomBytes,randomInt} from 'node:crypto'
import {Store} from './lib/store.mjs'
import {suggest} from './lib/assistant.mjs'
import {modelKey} from './lib/credentials.mjs'
import QR from './lib/qr.cjs'
const root=fileURLToPath(new URL('.',import.meta.url))
const rand=()=>randomBytes(24).toString('hex')
function fail(status,msg){throw Object.assign(new Error(msg),{status})}
const isTable=t=>/^(0[1-9]|1[0-2])$/.test(String(t))
const isIP=ip=>/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip)
const prefix='http://'
function lanAddresses(){
 const ips=Object.entries(networkInterfaces()).flatMap(([name,a])=>a.filter(i=>i.family==='IPv4'&&!i.internal&&isIP(i.address)).map(i=>({name,ip:i.address})))
 const score=x=>/virtual|vmware|vethernet|docker|tunnel|virtualbox/i.test(x.name)?3:/wi-fi|wlan|无线/i.test(x.name)?0:1
 return [...new Set(ips.sort((a,b)=>score(a)-score(b)).map(x=>x.ip))]
}
async function body(req){
 if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))fail(415,'请用点餐页面提交')
 let len=0,parts=[]; for await (const b of req){len+=b.length;if(len>24576)fail(413,'内容太长');parts.push(b)}
 try{const v=JSON.parse(Buffer.concat(parts).toString());if(v&&typeof v==='object'&&!Array.isArray(v))return v}catch{}
 fail(400,'请核对提交内容')
}
const files={'/':'index.html','/admin':'staff.html','/kitchen':'staff.html','/start':'start.html','/guest.js':'guest.js','/guest.css':'guest.css','/guest-domain.mjs':'guest-domain.mjs','/staff.js':'staff.js','/staff.css':'staff.css','/start.js':'start.js','/start.css':'start.css','/seal.svg':'seal.svg'}
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.webp':'image/webp','.svg':'image/svg+xml'}
export function createApp({dbPath=':memory:',key='',lan=false,publicBase=''}={}){
 const db=new Store(dbPath),clients=new Set(),sessions=new Map(),limits=new Map()
 let inflight=0
 const pin=()=>String(randomInt(100000,1000000)),pins={admin:pin(),kitchen:pin()}
 while(pins.admin===pins.kitchen)pins.kitchen=pin()
 const ips=lan?lanAddresses():[],gate=rand()
 const local=()=>prefix+'127.0.0.1:'+server.address().port
 const bases=()=>[...(publicBase?[publicBase]:[]),...ips.map(x=>prefix+x+':'+server.address().port),local()]
 const notify=kind=>{for(const c of clients)c.write('data: '+kind+'\n\n')}
 const timer=setInterval(()=>{for(const c of clients)c.write(': keepalive\n\n');for(const [k,v] of sessions)if(v.until<Date.now())sessions.delete(k);for(const [k,v] of limits)if(v.end<Date.now())limits.delete(k)},14000)
 timer.unref()
 function allow(k,limit,ms=60000){
   let v=limits.get(k);if(!v||v.end<Date.now()){v={n:0,end:Date.now()+ms};limits.set(k,v)}
   if(++v.n>limit)fail(429,'操作太频繁，请稍后重试')
 }
 const server=createServer(async(req,res)=>{
 const ip=(req.socket.remoteAddress||'').replace(/^::ffff:/,'')
 const loopback=ip==='127.0.0.1'||ip==='::1'
 const host=req.headers.host
 const localHost=host==='127.0.0.1:'+server.address().port||host==='localhost:'+server.address().port
 const desk=loopback&&localHost
 const end=(status,payload,type='application/json; charset=utf-8')=>{
   if(res.writableEnded)return
   res.writeHead(status,{'Content-Type':type});res.end(Buffer.isBuffer(payload)?payload:JSON.stringify(payload))
 }
 const ok=data=>end(200,data)
 const jar=Object.fromEntries((req.headers.cookie||'').split(';').map(x=>x.trim().split('=')))
 const token=role=>jar['txj17_'+role]
 const requireRole=role=>{
   const s=sessions.get(token(role));if(!s||s.role!==role||s.until<Date.now())fail(401,'请输入本机启动页上的登录码')
 }
 function login(role){
   if(!['admin','kitchen'].includes(role))fail(400,'入口不正确')
   const id=rand();sessions.delete(token(role));sessions.set(id,{role,until:Date.now()+12*3600000})
   res.setHeader('Set-Cookie','txj17_'+role+'='+id+'; HttpOnly; Path=/; SameSite=Strict; Max-Age=43200')
   ok({ok:true})
 }
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
 res.setHeader('Referrer-Policy','no-referrer')
 try{
   if(!loopback&&(!lan||!isIP(ip)))fail(403,'请连接门店网络')
   if(!localHost&&!bases().some(b=>new URL(b).host===host))fail(403,'请打开本机启动页上的网址')
   if(req.headers.origin&&req.headers.origin!==prefix+host&&req.headers.origin!==publicBase)fail(403,'请在本店页面操作')
   const u=new URL(req.url,local()),p=u.pathname,q=k=>u.searchParams.get(k)
   if((p==='/start'||p==='/api/desk'||p==='/api/local')&&!desk)fail(403,'请在服务电脑上打开本机入口')
   if(req.method==='GET'||req.method==='HEAD'){
     let file=Object.hasOwn(files,p)?files[p]:/^\/img\/[1-6]\.webp$/.test(p)?p.slice(1):null
     if(file){const data=readFileSync(join(root,'public',file));if(file.endsWith('.webp'))res.setHeader('Cache-Control','public,max-age=3600');return end(200,data,mime[extname(file)])}
     if(p==='/api/health')return ok({app:'txj17',ok:true,ai:!!key})
     if(p==='/api/desk')return ok({pins,gate,bases:bases(),ai:!!key,lan})
     if(p==='/api/menu')return ok({...db.menu(),ai:!!key})
     if(p==='/api/staff'){
       requireRole(q('role'))
       return ok({menu:db.menu(),orders:db.orders(),stats:db.stats(),bases:bases(),ai:!!key})
     }
     if(p==='/api/order'){
       const id=q('id');if(!/^[a-f0-9]{32}$/.test(id||''))fail(404,'未找到餐单')
       const item=db.get(id);if(!item)fail(404,'未找到餐单');return ok(item)
     }
     if(p==='/api/qr'){
       if(!desk)requireRole('admin')
       const base=q('base'),t=q('table')
       if(!isTable(t)||!bases().includes(base))fail(400,'请选择可用网络和桌号')
       const png=await QR.toBuffer(base+'/?table='+t,{errorCorrectionLevel:'M',width:480,margin:4,color:{dark:'#113b34'}})
       return end(200,png,'image/png')
     }
     if(p==='/api/events'){
       if(clients.size>=180)fail(503,'连接数过多')
       res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive','X-Accel-Buffering':'no'})
       res.write('retry: 2000\ndata: init\n\n');clients.add(res);res.on('close',()=>clients.delete(res));return
     }
   }
   if(req.method==='POST'){
     const b=await body(req)
     if(p==='/api/stop'&&desk&&b.gate===gate){ok({ok:true});setImmediate(()=>server.drain());return}
     if(p==='/api/local'){if(b.gate!==gate)fail(403,'刷新启动页重试');return login(b.role)}
     if(p==='/api/login'){
       if(!['admin','kitchen'].includes(b.role)||pins[b.role]!==b.pin){allow('login:'+ip,8);fail(401,'登录码不正确，请看服务电脑启动页')}
       return login(b.role)
     }
     if(p==='/api/logout'){
       requireRole(b.role);sessions.delete(token(b.role))
       res.setHeader('Set-Cookie','txj17_'+b.role+'=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0')
       return ok({ok:true})
     }
     if(p==='/api/item'){requireRole('admin');const m=db.saveItem(b);notify('menu');return ok(m)}
     if(p==='/api/orders'){allow('order:'+ip,60);const order=db.create(b);notify('orders');return ok(order)}
     if(p==='/api/ack'||p==='/api/status'){
       requireRole('kitchen')
       if(!/^[0-9a-f]{32}$/.test(b.id||''))fail(400,'餐票格式不正确')
       const order=p==='/api/ack'?db.ack(b.id):db.advance(b.id,b.status);notify('orders');return ok(order)
     }
     if(p==='/api/suggest'){
       allow('ask:'+ip,24)
       if(typeof b.text!=='string'||!b.text.trim()||b.text.length>160||!Array.isArray(b.cart)||b.cart.length>99||!['堂食','打包'].includes(b.mode))fail(400,'请简短描述想吃什么')
       if(/(?:\d[\s-]*){7,}|@|https?:|sk-[\w-]+/i.test(b.text))fail(400,'请只描述菜品、口味和预算，别填写联系方式')
       const menu=db.menu()
       if(menu.version!==b.version)fail(409,'菜单有变化，请重新问一次')
       const cart=b.cart.map(x=>{
          const food=menu.items.find(v=>v.id===x?.id)
          if(!food||food.sold||!Number.isInteger(x.qty)||x.qty<1||x.qty>99||!['正常','免葱','少辣','免葱、少辣'].includes(x.note))fail(400,'请先核对餐单')
          return {id:x.id,qty:x.qty,note:x.note}
       })
       const cloud=!!key&&b.cloud===true&&inflight<3
       if(cloud)inflight++
       try{
         const result=await suggest({menu,text:b.text.trim(),cart,mode:b.mode,key:cloud?key:''})
         if(db.menu().version!==menu.version)fail(409,'店主刚调整了菜单，请重新问一次')
         return ok({...result,version:menu.version})
       }finally{if(cloud)inflight--}
     }
   }
   fail(404,'未找到该入口')
 }catch(e){
   const known=Number.isInteger(e.status)&&e.status>=400&&e.status<500
   if(!known)console.error('Request failed:',e.code||e.name)
   if(!res.headersSent)end(known?e.status:500,{error:known?e.message:'服务暂时忙，请稍后重试'})
 }
 })
 server.once('close',()=>{clearInterval(timer);db.close()})
 server.drain=()=>{for(const c of clients)c.end();server.close()}
 return server
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const lan=process.argv.includes('--lan'),port=Number(process.env.TXJ_PORT||8721)
 const dataDir=process.env.TXJ_HOME||join(process.env.LOCALAPPDATA||homedir(),'SAIG','Taoxianju17')
 mkdirSync(dataDir,{recursive:true})
 const key=process.argv.includes('--offline')?'':modelKey()
 const app=createApp({dbPath:join(dataDir,'orders.sqlite'),lan,key})
 app.on('error',e=>{console.error(e.code==='EADDRINUSE'?'端口已在使用，请先检查是否已经启动。':e.message);process.exitCode=1})
 app.listen(port,lan?'0.0.0.0':'127.0.0.1',()=>console.log('陶仙居 · 面馆掌柜  |  http://127.0.0.1:'+port+'/start  |  '+(lan?'局域网':'本机')+'  |  '+(key?'Kimi + 本地':'本地助手')))
 for(const s of ['SIGTERM','SIGINT'])process.on(s,()=>app.drain())
}
