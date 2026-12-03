import {createInterface} from 'node:readline';
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {chromium} from '../multilive/playwright-core/index.mjs';
import {RoomIdentity} from '../../lib/room-identity.mjs';
import {grabEvent,domEvent,loopbackWebSocket} from '../../lib/grab-events.mjs';
const control=createInterface({input:process.stdin});const config=JSON.parse(await new Promise(r=>control.once('line',r)));
const emit=(kind,data={})=>process.stdout.write(JSON.stringify({kind,...data})+'\n');
let context,decoder,socket,ending=false,confirmed=false,retry,health,frames=0,events=0,roomId='',webRoomId='',login=false,roomTitle='',lastFrame=0,protocol,pageReady=false,channelOpen=false,observerReady=false,offline=false,lastLogin=null;
function status(state,message){emit('status',{state,message,transport:config.captureMode});}
const stop=async()=>{if(ending)return;ending=true;clearTimeout(retry);clearInterval(health);try{socket?.close();decoder?.stdin.end();decoder?.kill();}catch{}await context?.close().catch(()=>{});process.exit(0);};
control.on('line',line=>{try{const action=JSON.parse(line).action;if(action==='stop')stop();else if(action==='focus')context?.pages().at(-1)?.bringToFront().catch(()=>{});}catch{}});control.on('close',stop);process.on('SIGTERM',stop);process.on('SIGINT',stop);
function report(event){
 events++;lastFrame=Date.now();if(!confirmed){confirmed=true;status('connected',(config.captureMode==='grab'?'本机弹幕服务':'抖音浏览器')+'已收到平台事件；礼物需单独验证');}emit('event',{event:{...event,room:event.room||roomId||config.room}});
}
function sendFrame(payload,polling=false){if(ending||!decoder||decoder.stdin.destroyed)return;const b=Buffer.isBuffer(payload)?payload:Buffer.from(payload);if(!b.length||b.length>4*1024*1024)return;frames++;lastFrame=Date.now();if(decoder.stdin.writableLength>8*1024*1024){emit('warning',{message:'平台数据过密，解码队列已满'});return;}decoder.stdin.write(JSON.stringify({payload:b.toString('base64'),polling,room:roomId||config.room})+'\n');}
function watch(page){
 page.on('websocket',ws=>{let u;try{u=new URL(ws.url());}catch{return;}if(!u.hostname.endsWith('.douyin.com')||!u.pathname.includes('/webcast/im/'))return;channelOpen=true;if(config.captureMode!=='dom'&&!confirmed)status('waiting','平台消息通道已打开，等待接收消息；登录状态单独显示');roomId=u.searchParams.get('room_id')||roomId;ws.on('framereceived',f=>sendFrame(f.payload));ws.on('close',()=>{channelOpen=false;if(config.captureMode==='dom')return;confirmed=false;status('waiting','网页通道暂时关闭，等待网页自动重连或轮询；不会要求重复登录');});});
 page.on('response',async response=>{try{const u=new URL(response.url());if(!u.hostname.endsWith('.douyin.com')||!u.pathname.includes('/webcast/im/fetch/'))return;roomId=u.searchParams.get('room_id')||roomId;const b=await response.body();sendFrame(b,true);}catch{}});
 page.on('domcontentloaded',async()=>{try{roomTitle=(await page.title()).slice(0,100);const u=new URL(page.url());if(u.hostname==='live.douyin.com'&&/^\/\d+\/?$/.test(u.pathname))webRoomId=u.pathname.split('/')[1];}catch{}});
}
// DOM fallback is an explicit separate mode. Never run it beside protocol capture,
// because the same gift can be represented by unrelated IDs on the two streams.
function observeChat(){
 if(window.__fishObserver)return;window.__fishObserver=true;const seen=new WeakMap(),nodeIds=new WeakMap(),pending=new Map();
 const selector='.webcast-chatroom___item,[class*="webcast-chatroom"][class*="item"]';
 const initial=[...document.querySelectorAll(selector)];for(const node of initial)seen.set(node,node.textContent);
 const collect=node=>{if(!node)return;const el=node.nodeType===1?node:node.parentElement;if(!el)return;const candidates=el.matches?.(selector)?[el]:[...(el.querySelectorAll?.(selector)||[])];const parent=el.closest?.(selector);if(parent&&!candidates.includes(parent))candidates.push(parent);for(const item of candidates){clearTimeout(pending.get(item));pending.set(item,setTimeout(()=>{pending.delete(item);const copy=item.cloneNode(true);for(const img of copy.querySelectorAll('img'))img.replaceWith(document.createTextNode(img.alt||img.title||''));const text=(copy.textContent||'').replace(/\s+/g,' ').trim();if(!text||text===seen.get(item))return;seen.set(item,text);const type=(item.getAttribute('data-message-type')||item.getAttribute('data-type')||'').toLowerCase();const giftNode=item.querySelector('[data-gift-id],[data-e2e=gift-message]');const kind=type==='gift'||type==='5'||item.matches('[data-e2e=gift-message]')||giftNode?'gift':type==='chat'||type==='comment'?'comment':'';const name=item.querySelector('[data-e2e=user-name],[data-e2e=message-user-name]')?.textContent?.trim()||'';window.fishDomEvent({text,kind,name,id:nodeIds.get(item)||(()=>{const id=item.getAttribute('data-id')||item.getAttribute('data-msg-id')||crypto.randomUUID();nodeIds.set(item,id);return id;})()}).catch(()=>{});},120));}};
 new MutationObserver(ms=>{for(const m of ms){if(m.type==='characterData')collect(m.target);for(const n of m.addedNodes)collect(n);}}).observe(document.body,{childList:true,subtree:true,characterData:true});
}
try{
 if(config.captureMode==='grab'){
  const endpoint=loopbackWebSocket(config.grabUrl);let failures=0;const identity=new RoomIdentity({webRoomId:config.room,ownerUserId:config.ownerUserId,ownerSecUid:config.ownerSecUid});
  const connect=()=>{if(ending)return;status('connecting','正在连接本机弹幕服务 '+endpoint);socket=new WebSocket(endpoint);socket.onopen=()=>{failures=0;status('connecting','本机服务已连接，等待目标直播间事件');};socket.onmessage=message=>{try{if(typeof message.data!=='string'||message.data.length>2*1024*1024)return;frames++;const e=grabEvent(message.data);if(!e)return;if(!identity.accept(e)){emit('warning',{message:identity.reason});emit('identity',{identity:identity.view()});return;}emit('identity',{identity:identity.view()});roomId=e.room||roomId;webRoomId=e.webRoomId||webRoomId;report(e);}catch{emit('warning',{message:'本机弹幕消息格式无法解析，请检查服务协议版本'});}};socket.onerror=()=>{};socket.onclose=()=>{confirmed=false;status('reconnecting','本机弹幕服务已断开，正在重试');retry=setTimeout(connect,Math.min(15000,1000*2**Math.min(failures++,4)));};};connect();
 }else{
  const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);if(!executablePath)throw Error('未找到Edge或Chrome');
  const profile=path.join(config.dataDir,'douyin-collector-profile');
  if(config.captureMode!=='dom'){
  decoder=spawn(config.python,[path.join(import.meta.dirname,'decode.py')],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  const lines=createInterface({input:decoder.stdout});lines.on('line',line=>{try{const m=JSON.parse(line);if(m.kind==='event'&&config.captureMode!=='dom')report(m.event);else if(m.kind==='health'){protocol=m.protocol;if(!confirmed&&Object.keys(protocol?.methods||{}).length){confirmed=true;status('connected','平台消息已到达；礼物接收按独立计数验证');}}else if(m.kind==='warning')emit('warning',{message:m.message});}catch{}});let decoderError='';decoder.stderr.on('data',b=>{decoderError=(decoderError+b.toString()).slice(-2000);});decoder.on('error',error=>{if(!ending){status('error','解码进程无法启动：'+(error.code||'未知错误'));stop();}});decoder.stdin.on('error',()=>{});decoder.on('exit',()=>{if(!ending){status('error',decoderError.includes('ModuleNotFoundError')?'解码模块未加载，请更新修复版':'平台消息解码进程异常退出，请重新连接');stop();}});
  }
  status('connecting','正在打开抖音专用窗口；如需登录请扫码，窗口请保持打开');
  context=await chromium.launchPersistentContext(profile,{executablePath,headless:false,viewport:{width:1060,height:760},args:['--mute-audio'],acceptDownloads:false});
  context.on('close',()=>{if(!ending){status('disconnected','采集窗口已关闭，请重新连接');stop();}});
  context.pages().forEach(watch);context.on('page',watch);
  if(config.cookie){const cookies=config.cookie.split(';').map(v=>{const at=v.indexOf('=');return at<1?null:{name:v.slice(0,at).trim(),value:v.slice(at+1),domain:'.douyin.com',path:'/',secure:true};}).filter(Boolean);await context.addCookies(cookies);}
  if(config.captureMode==='dom'){await context.exposeBinding('fishDomEvent',(_,data)=>{const e=domEvent(data.text,{id:data.id,room:roomId||config.room,kind:data.kind||'',name:data.name||'',giftName:data.giftName||'',count:data.count||0});if(e){if(e.type==='gift'){e.combo=true;e.groupId='dom:'+data.id;e.id=data.id+':'+e.repeatCount;}report(e);}});await context.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{window.dispatchEvent(new Event('fish-dom-ready'));}));context.on('page',p=>p.on('domcontentloaded',()=>p.evaluate(observeChat).catch(()=>{})));}
  const page=context.pages()[0]||await context.newPage();if(config.captureMode==='dom')page.on('domcontentloaded',()=>page.evaluate(observeChat).catch(()=>{}));
  const url=/^\d+$/.test(config.room)?'https://live.douyin.com/'+config.room:config.room;await page.goto(url,{waitUntil:'domcontentloaded',timeout:60000});pageReady=true;roomTitle=(await page.title()).slice(0,100);const roomText=await page.locator('body').innerText().catch(()=> '');offline=roomText.split(String.fromCharCode(10)).some(x=>x.trim()==='直播已结束'||x.trim()==='暂未开播');if(offline)status('offline','当前页面显示直播已结束；开播后刷新采集窗口');if(config.captureMode==='dom'){await page.evaluate(observeChat);observerReady=await page.evaluate(()=>window.__fishObserver===true);}if(!offline&&!confirmed)status('waiting',config.captureMode==='dom'?'聊天区监听已就绪，等待新增消息；登录不等于已经收到消息':'直播间网页已打开，等待平台消息；登录状态单独显示');
 }
 health=setInterval(async()=>{if(ending)return;try{if(context){const cookies=await context.cookies('https://live.douyin.com/');login=cookies.some(c=>['sessionid','sessionid_ss'].includes(c.name)&&c.value);if(login!==lastLogin){lastLogin=login;if(!offline&&!confirmed)status('waiting',login?'已登录，正在等待直播间消息，无需再次扫码':'采集窗口已打开；如页面要求登录，请在此窗口完成一次扫码');}}}catch{}emit('health',{protocol:{...(protocol||{}),roomId:roomId||protocol?.roomId||''},collector:{mode:config.captureMode,frames,events,lastFrame,authenticated:login,pageReady,channelOpen,observerReady,offline,roomTitle,webRoomId}});},3000);await new Promise(()=>{});
}catch(error){status('error',String(error.message).includes('未找到')?error.message:'采集窗口或弹幕服务启动失败，请关闭重复专用窗口并重试');await stop();}
