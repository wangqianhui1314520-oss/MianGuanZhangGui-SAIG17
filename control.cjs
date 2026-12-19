// Windows launcher: respect a previously running local instance.
const {execFile,spawn}=require('node:child_process')
const host='http://127.0.0.1:'+Number(process.env.TXJ_PORT||8721)
const command=process.argv[2]||'open'
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function online(){
 try{return (await (await fetch(host+'/api/health',{signal:AbortSignal.timeout(1200)})).json()).app==='txj17'}catch{return false}
}
function show(){
 console.log('Open: '+host+'/start')
 if(!process.env.TXJ_NO_OPEN&&process.platform==='win32')execFile('rundll32.exe',['url.dll,FileProtocolHandler',host+'/start'],{windowsHide:true},()=>{})
}
;(async()=>{
 if(command==='stop'){
   if(!await online()){console.log('Not running.');return}
   const info=await (await fetch(host+'/api/desk')).json()
   const r=await fetch(host+'/api/stop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({gate:info.gate})})
   if(!r.ok)throw Error('Stop failed')
   console.log('Shop closed. Saved orders are kept.');return
 }
 if(await online()){show();return}
 const args=command==='local'?['--offline']:['--lan']
 const child=spawn(process.execPath,['server.mjs',...args],{cwd:__dirname,stdio:'inherit',windowsHide:true})
 child.on('exit',c=>{process.exitCode=c||0})
 for(let i=0;i<50;i++){
   await wait(250)
   if(child.exitCode!==null)break
   if(await online()){show();return}
 }
 throw Error('Could not start. Check Node.js version and port.')
})().catch(e=>{console.error(e.message);process.exitCode=1})
