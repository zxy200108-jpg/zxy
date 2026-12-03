import {createInterface} from 'node:readline';
import {existsSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from '../multilive/playwright-core/index.mjs';
const input=createInterface({input:process.stdin}),line=await new Promise(resolve=>input.once('line',resolve)),config=JSON.parse(line);
const emit=(kind,data)=>process.stdout.write(JSON.stringify({kind,...data})+'\n');
let context,closing=false;
const stop=async()=>{if(closing)return;closing=true;await context?.close().catch(()=>{});process.exit(0);};
input.on('line',line=>{try{if(JSON.parse(line).action==='stop')stop();}catch{}});input.on('close',stop);
try{
 const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
 if(!executablePath)throw Error('未找到Edge或Chrome');
 await mkdir(config.profileDir,{recursive:true});
 context=await chromium.launchPersistentContext(config.profileDir,{executablePath,headless:false,viewport:{width:1050,height:780},args:['--mute-audio'],acceptDownloads:false});
 context.on('close',()=>{if(!closing){emit('status',{state:'closed',message:'登录窗口已关闭，可重新打开'});process.exit(0);}});
 const page=context.pages()[0]||await context.newPage();
 await page.goto('https://live.douyin.com/',{waitUntil:'domcontentloaded',timeout:60000});
 emit('status',{state:'waiting',message:'请在专用抖音窗口点击登录并扫码；成功后自动接入礼物'});
 const until=Date.now()+10*60*1000;
 while(Date.now()<until){
  const cookies=(await context.cookies(['https://live.douyin.com/','https://www.douyin.com/'])).filter(x=>x.domain==='douyin.com'||x.domain.endsWith('.douyin.com'));
  if(cookies.some(x=>['sessionid','sessionid_ss'].includes(x.name)&&x.value)){
   const chosen=new Map();for(const c of cookies)chosen.set(c.name,c.value);
   emit('credentials',{cookie:[...chosen].map(([k,v])=>k+'='+v).join('; ')});
   await new Promise(r=>setTimeout(r,800));await stop();
  }
  await new Promise(r=>setTimeout(r,1000));
 }
 emit('status',{state:'expired',message:'等待登录超时，请重新打开登录窗口'});await stop();
}catch{emit('status',{state:'error',message:'登录窗口未能打开，请检查网络或关闭已有专用登录窗口后重试'});await context?.close().catch(()=>{});process.exitCode=1;}
