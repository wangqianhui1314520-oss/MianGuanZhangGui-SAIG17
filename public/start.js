const $=id=>document.getElementById(id)
let desk
async function init(){
 try{
  desk=await (await fetch('/api/desk')).json()
  if(!desk.bases)throw Error('工作台只在服务电脑可用')
  $('ai').textContent='门店已连接　/　'+(desk.ai?'Kimi 已配置 · 本地助手可用':'本地助手可用')
  $('pins').textContent='后厨：'+desk.pins.kitchen+'　店主：'+desk.pins.admin
  for(const b of desk.bases)$('network').add(new Option(b===location.origin||b.includes('127.0.0.1')?'仅本机':b,b))
  for(let i=1;i<=12;i++){const t=String(i).padStart(2,'0');$('table').add(new Option(t+' 桌',t))}
  $('table').value='06'
  $('table').onchange=$('network').onchange=draw;draw()
 }catch(e){$('error').textContent=location.protocol==='file:'?'请勿直接双击打开本文件：先双击「启动面馆掌柜.cmd」，再在浏览器访问 http://127.0.0.1:8721/start 。':'无法连接门店服务：请确认「启动面馆掌柜.cmd」已运行，然后刷新本页。'}
}
function draw(){
 const t=$('table').value,b=$('network').value,local=b.includes('127.0.0.1')
 $('address').href=$('address').textContent=b+'/?table='+t
 $('label').textContent=t+' 桌 · '+(local?'本机预览':'微信扫码点餐')
 $('qr').src='/api/qr?table='+t+'&base='+encodeURIComponent(b)
 $('hint').textContent=local?'这个地址只有本机能打开。手机演示请启动局域网版并选择电脑的 Wi-Fi 地址。':'扫码后请核对桌号。若打不开，确认不是访客隔离网络，并检查电脑防火墙。'
}
$('go').onclick=()=>{if(location.protocol==='file:'){$('error').textContent='请先启动服务再打开顾客点餐页。';return}window.open('/?table='+$('table').value,'_blank','noopener')}
for(const b of document.querySelectorAll('[data-role]'))b.onclick=async()=>{
 if(!desk)return
 const role=b.dataset.role,w=window.open('about:blank','_blank')
 try{
   const r=await fetch('/api/local',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({gate:desk.gate,role})})
   if(!r.ok)throw Error()
   if(w){w.opener=null;w.location.replace('/'+role)}else location.href='/'+role
 }catch{if(w)w.close();$('error').textContent='服务已重启或失去连接，请刷新工作台。'}
}
if(location.protocol==='file:'){
 $('ai').textContent='未连接门店服务'
 $('error').textContent='请勿直接双击打开本文件：先双击「启动面馆掌柜.cmd」，再在浏览器访问 http://127.0.0.1:8721/start 。'
}else init()
