import {renderLiveUpgrade} from './live-upgrade-panel.js';
import {renderGiftMenu} from './gift-menu.js';
import {renderProgramPanel} from './program-panel.js?v=20261111-programfix1';
import {renderOrientationPanel} from './orientation-panel.js';
import {renderSnackPanel} from './snack-panel.js?v=20261111-programfix1';
import {renderLLM} from './llm-panel.js?v=20261111-programfix1';
import {renderReplyPersona} from './reply-persona-panel.js?v=20261111-programfix1';
import {renderIdlePanel} from './idle-panel.js?v=20261111-programfix1';
import {renderExpressionMap} from './expression-map-panel.js';
import {renderPlatformEvents} from './platform-event-panel.js';
import {renderPlatform} from './douyin-panel.js?v=20261111-programfix1';
import {renderDual} from './dual-panel.js?v=20261111-programfix1';
import {initSafetyPanel,renderSafety} from './safety-panel.js?v=20261111-programfix1';
initSafetyPanel();
import {initLoungeAvatarPanel,renderLoungeAvatarPanel} from './lounge-avatar-panel.js';
initLoungeAvatarPanel();
import {initCloudVoicePanel,renderCloudVoice} from './cloud-voice-panel.js?v=20261111-programfix1';
import {initSubtitlePosition,renderSubtitlePosition} from './subtitle-position.js';
import { $, number, modes, post, connect, Speaker } from './shared.js?v=20261111-programfix1';
let autoSoundTried=false;
let latest, toastTimer, lastLogId = -1, configLoaded = false;
const pageNames = { control: ['直播工作台', '今天，也要开心打工。', '把场景交给小澜，把直播节奏留在你手里。'], rules: ['玩法与人设', '她的一天，由你设定。', '把工作节奏、工资和互动概率，调整成你喜欢的样子。'], logs: ['互动记录', '每一次互动，都有记录。', '看看这间小小的办公室，刚刚发生了什么。'], guide: ['开播指南', '把小办公室，搬进直播间。', '先跑通本地互动，再把画面交给 OBS。'], disclaimer: ['使用范围与免责声明', '开播前，请先看清授权边界。', '个人学习与自用测试范围、素材权利和商业使用责任说明。'] };
const fields = [ ['title','直播标题','text'], ['characterName','角色名字','text'], ['target','目标工资','number',100,1000000,1], ['workSeconds','每轮工作时长 / 秒','number',5,600,1], ['reward','每轮工资 / token','number',1,10000,1], ['penalty','被抓扣薪 / token','number',0,10000,1], ['slackSeconds','摸鱼时长 / 秒','number',2,60,1], ['caughtSeconds','被抓动作 / 秒','number',1,30,1], ['stunSeconds','棒锤眩晕 / 秒','number',2,20,1], ['heartSeconds','比心动作 / 秒','number',2,15,1], ['visitSeconds','领导到访 / 秒','number',4,15,1], ['smashSeconds','砸电脑动作 / 秒','number',2,10,.1], ['commentChance','弹幕诱发摸鱼概率 / 0～1','number',0,1,.05], ['patrolMinSeconds','巡查最短间隔 / 秒','number',5,3600,1], ['patrolMaxSeconds','巡查最长间隔 / 秒','number',5,3600,1], ['boostMultiplier','点赞加速倍率','number',1,5,.1], ['boostSeconds','加速持续时间 / 秒','number',2,300,1], ['likesPerBoost','触发加速所需点赞','number',1,10000,1], ['speechRate','语速 / -5～5','number',-5,5,1], ['volume','音量 / 0～1','number',0,1,.05] ];
for (const [name,label,type,min,max,step] of fields) {
  const field = document.createElement('label'); field.textContent = label;
  const input = document.createElement('input'); input.name = name; input.type = type; input.required = true;
  if(type === 'number') { input.min = min; input.max = max; input.step = step; } else input.maxLength = 24;
  field.append(input); $('config-fields').append(field);
}
function toast(message, error = false) { $('toast').textContent = message; $('toast').classList.toggle('error', error); $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 4500); }
function showPage(name) {
  if(!pageNames[name]) return;
  document.querySelectorAll('.page').forEach(page => page.hidden = page.id !== 'page-' + name);
  document.querySelectorAll('.nav').forEach(button => { button.classList.toggle('active',button.dataset.page === name); button.setAttribute('aria-current',button.dataset.page === name ? 'page' : 'false'); });
  const [label,title,description] = pageNames[name]; $('page-name').textContent=label; $('page-title').textContent=title; $('page-description').textContent=description;
  if(name==='rules' && latest) fillConfig(latest.config);
  history.replaceState(null,'','#'+name);
}
document.querySelectorAll('[data-page],[data-nav]').forEach(button=>button.addEventListener('click',()=>showPage(button.dataset.page||button.dataset.nav)));
showPage(location.hash.slice(1)||'control');
function fillConfig(config) { for(const [key,value] of Object.entries(config)) { const input=$('config-form').elements.namedItem(key); if(input) input.type==='checkbox'?input.checked=value:input.value=value; } }
function renderLogs(container, logs) {
  container.replaceChildren();
  const icons={system:'↻',reward:'＋',like:'♡',comment:'≋',gift:'✧',slack:'☕',patrol:'⌕',caught:'!',goal:'✦',error:'!'};
  for(const log of logs) {
    const row=document.createElement('div');row.className='event-row';
    const icon=document.createElement('span');icon.className='event-icon '+log.kind;icon.textContent=icons[log.kind]||'·';
    const content=document.createElement('div'),title=document.createElement('b'),detail=document.createElement('p'),time=document.createElement('time');
    title.textContent=(log.source==='test'?'[离线联调] ':'')+log.title;detail.textContent=log.detail;time.textContent=new Date(log.at).toLocaleTimeString('zh-CN',{hour12:false});time.dateTime=log.at;
    content.append(title,detail);row.append(icon,content,time);container.append(row);
  }
}
const speaker=new Speaker((enabled,message)=>{ $('audio-toggle').textContent=enabled?'关闭声音':'开启声音';$('audio-status').textContent=enabled?'播放权在本页':'声音已关闭';$('audio-status').title=message;if(enabled)$('audio-status').textContent=message;if(!enabled && !['语音已关闭','声音已关闭'].includes(message))toast(message,true); });
initCloudVoicePanel({preview:input=>speaker.preview(undefined,input)});
initSubtitlePosition();
const speechQueueStatus=document.createElement('p');speechQueueStatus.id='speech-queue-status';speechQueueStatus.setAttribute('role','status');speechQueueStatus.style.cssText='font-size:12px;color:#607458;line-height:1.8';document.querySelector('.audio-row').after(speechQueueStatus);
connect(data=>{
  latest=data;renderLiveUpgrade(data);renderProgramPanel(data);renderOrientationPanel(data.config);renderExpressionMap(data);renderPlatformEvents(data);renderIdlePanel(data);renderSnackPanel(data);renderReplyPersona(data);const {state:s,config:c,system}=data;renderPlatform(system);renderLLM(system.replies,{running:s.running,playerActive:system.playerActive});renderDual(data);renderGiftMenu(data);renderCloudVoice(system.voice.cloud);renderSubtitlePosition(c);renderLoungeAvatarPanel(data);renderSafety(data);
  $('salary').textContent=number(s.salary);$('target').textContent='/ '+number(c.target);$('salary-track').style.width=s.goalRatio*100+'%';$('cycles').textContent=s.cycles;$('work-rule').textContent=`每轮 ${c.workSeconds} 秒 · 工资 +${c.reward}`;
  $('interactions').textContent=number(s.likes+s.comments+s.gifts);$('counts').textContent=`${number(s.likes)} 点赞 · ${s.comments} 弹幕 · ${s.gifts} 礼物`;
  const program=c.sceneTheme==='program'&&s.broadcastMode!=='lounge',snack=['snack','program'].includes(c.sceneTheme)&&s.broadcastMode!=='lounge';$('mode').textContent=s.running?(s.mode==='working'?(program?'节目单营业中':snack?'零食铺营业中':s.broadcastMode==='lounge'?'海底聊天点歌':modes[s.mode]):modes[s.mode]):'已暂停';$('mode-detail').textContent=program?'节目单 · 礼物触发表演 · 观众排行':snack?'陪伴聊天 · 互动加餐':s.broadcastMode==='lounge'?'打工进度冻结，欢迎弹幕聊天和点歌':s.running?`剩余 ${Math.ceil(s.remaining)} 秒${s.boostRemaining>0?' · 加速 ×'+s.speed:''}`:'点击开始工作，继续这一班';
  $('start').disabled=s.running;$('start').textContent=snack?(s.elapsed>0?'▶ 继续营业':'▶ 开始营业'):(s.elapsed>0?'▶ 继续工作':'▶ 开始工作');$('pause').disabled=!s.running;
  $('session-clock').textContent=new Date(s.elapsed*1000).toISOString().slice(11,19);
  $('patrol-note').textContent=program?'节目演完自动回到聊天，礼物连击仅触发一次。':snack?'零食已备好，等你来聊天。':s.broadcastMode==='lounge'?'聊天点歌中，工资和巡查已冻结':c.autoPatrol?`自动巡查 · 约 ${Math.ceil(s.patrolRemaining)} 秒后领导来访`:'自动巡查已关闭 · 可手动触发';
  document.querySelectorAll('[data-action="slack"],[data-action="patrol"]').forEach(b=>{b.disabled=snack||s.broadcastMode==='lounge';b.hidden=snack;});
  $('like-rule').textContent=program?('每'+data.program.likeStep+'个赞触发节目彩蛋'):snack?'每250个赞，加一碗白饭':`每 ${c.likesPerBoost} 个赞，触发 ${c.boostSeconds} 秒加速`;
  $('voice-detail').textContent=system.systemSpeechFallback?.active?system.systemSpeechFallback.message:system.voice.message;$('audio-toggle').disabled=false;
  if(document.activeElement!==$('voice-name'))$('voice-name').value=c.voiceName;document.querySelectorAll('.voice-card').forEach(card=>card.classList.toggle('selected',card.dataset.voice===c.voiceName));
  if(document.activeElement!==$('voice-pitch'))$('voice-pitch').value=c.voicePitch;$('pitch-value').textContent=(c.voicePitch>=0?'+':'')+c.voicePitch+' Hz';
  if(document.activeElement!==$('keyboard-enabled'))$('keyboard-enabled').checked=c.keyboardEnabled;
  if(document.activeElement!==$('keyboard-volume'))$('keyboard-volume').value=c.keyboardVolume;$('keyboard-volume-value').textContent=Math.round(c.keyboardVolume*100)+'%';
  if(document.activeElement!==$('music-volume'))$('music-volume').value=c.musicVolume??.8;$('music-volume-value').textContent=Math.round((c.musicVolume??.8)*100)+'%';
  if(document.activeElement!==$('keyboard-speech-level'))$('keyboard-speech-level').value=c.keyboardSpeechLevel??1;$('keyboard-speech-level-value').textContent=Math.round((c.keyboardSpeechLevel??1)*100)+'%';
  if(document.activeElement!==$('volume'))$('volume').value=c.volume;$('volume-value').textContent=Math.round(c.volume*100)+'%';
  if(!configLoaded){fillConfig(c);configLoaded=true;}
  if(data.logs[0]?.id!==lastLogId){lastLogId=data.logs[0]?.id;renderLogs($('recent-events'),data.logs.slice(0,4));renderLogs($('all-events'),data.logs);}
  if(system.persistenceError) { $('connection').textContent='存档异常';$('connection').classList.add('offline');$('connection').title=system.persistenceError; }
  renderSceneControls(data);if(c.workGameEnabled===false&&!snack&&s.broadcastMode!=='lounge'){$('mode').textContent=s.running?'办公室聊天中':'已暂停';$('mode-detail').textContent='打工互动剧已关闭 · 工资和巡查冻结';$('start').textContent=s.elapsed>0?'▶ 继续营业':'▶ 开始营业';$('patrol-note').textContent='打工互动剧已关闭，可在玩法与人设中开启。';$('like-rule').textContent='感谢观众点赞';document.querySelectorAll('[data-action=slack],[data-action=patrol]').forEach(b=>b.disabled=true);}speaker.update(data);if(!autoSoundTried&&s.running&&!system.playerActive){autoSoundTried=true;speaker.enable().catch(error=>{$('audio-status').textContent='请点击开启声音';$('audio-status').title=error.message;});}
  speechQueueStatus.textContent=speaker.enabled?'本页语音：'+(speaker.busy?'正在播报或准备声音':'等待新互动')+' · 已播 '+speaker.speechPlayed+' · 待播 '+speaker.queue.length+' · 失败 '+speaker.speechFailed+' · 超时或满队跳过 '+speaker.speechDropped+(speaker.lastSpeechError?' · 最近失败：'+speaker.lastSpeechError:'')+(s.mode==='dancing'?' · 跳舞原声结束后继续回复':''):'本页未开启声音；若OBS负责声音，请在OBS场景页查看播放状态。';
},connected=>{ $('connection').replaceChildren();const dot=document.createElement('i');$('connection').append(dot,connected?'本机已连接':'连接中断 · 正在重试');$('connection').classList.toggle('offline',!connected);speaker.connection(connected); });
async function command(action){try{await post('/api/command',{action});}catch(error){toast(error.message,true);}}
$('salary-form').onsubmit=async e=>{e.preventDefault();try{const value=Number($('salary-input').value);await post('/api/command',{action:'set-salary',value});$('salary-edit-status').textContent='工资已修改为 '+number(value)+'，本轮进度保留';}catch(error){$('salary-edit-status').textContent=error.message;}};
$('salary-zero').onclick=async()=>{try{await post('/api/command',{action:'set-salary',value:0});$('salary-input').value=0;$('salary-edit-status').textContent='工资已清零，本轮进度保留';}catch(error){$('salary-edit-status').textContent=error.message;}};
$('start').onclick=()=>{if(!speaker.enabled&&!latest?.system.playerActive){autoSoundTried=true;speaker.enable().catch(error=>toast(error.message,true));}else if(speaker.needsGesture)speaker.recover().catch(error=>toast(error.message,true));return command('start');};$('pause').onclick=()=>command('pause');document.querySelectorAll('[data-action]').forEach(button=>button.onclick=()=>command(button.dataset.action));
$('reset').onclick=()=>$('reset-dialog').showModal();$('cancel-reset').onclick=()=>$('reset-dialog').close();$('confirm-reset').onclick=async()=>{speaker.cancel();await command('reset');$('reset-dialog').close();};
async function event(data){await post('/api/events',{...data,name:$('viewer').value||'摸鱼搭子',id:crypto.randomUUID(),source:'local'});}
$('like').onclick=()=>event({type:'like',count:10}).catch(error=>toast(error.message,true));
document.querySelectorAll('[data-gift]').forEach(button=>button.onclick=()=>event({type:'gift',gift:button.dataset.gift,count:1}).catch(error=>toast(error.message,true)));
$('comment-form').onsubmit=async e=>{e.preventDefault();try{await event({type:'comment',text:$('comment').value});$('comment').value='';}catch(error){toast(error.message,true);}};
$('config-form').onsubmit=async e=>{e.preventDefault();const config={};for(const [name,,type]of fields){const input=e.currentTarget.elements.namedItem(name);config[name]=type==='number'?Number(input.value):input.value;}config.autoPatrol=e.currentTarget.elements.namedItem('autoPatrol').checked;config.workGameEnabled=e.currentTarget.elements.namedItem('workGameEnabled').checked;try{await post('/api/config',config);toast('玩法设置已保存');}catch(error){toast(error.message,true);}};
$('volume').oninput=()=>$('volume-value').textContent=Math.round($('volume').value*100)+'%';$('volume').onchange=()=>post('/api/config',{volume:Number($('volume').value)}).catch(error=>toast(error.message,true));
$('audio-toggle').onclick=async()=>{if(speaker.enabled)speaker.disable();else try{await speaker.enable();}catch(error){toast(error.message,true);}};
$('voice-name').onchange=()=>post('/api/config',{voiceName:$('voice-name').value}).catch(error=>toast(error.message,true));
$('voice-pitch').oninput=()=>{const value=Number($('voice-pitch').value);$('pitch-value').textContent=(value>=0?'+':'')+value+' Hz';};
$('voice-pitch').onchange=()=>post('/api/config',{voicePitch:Number($('voice-pitch').value)}).catch(error=>toast(error.message,true));
$('voice-preview').onclick=async()=>{const button=$('voice-preview');button.disabled=true;button.textContent='试听中…';try{await speaker.preview();}catch(error){toast(error.message,true);}finally{button.disabled=false;button.textContent='▷ 试听音色';}};
$('keyboard-enabled').onchange=()=>post('/api/config',{keyboardEnabled:$('keyboard-enabled').checked}).catch(error=>toast(error.message,true));
$('keyboard-volume').oninput=()=>$('keyboard-volume-value').textContent=Math.round($('keyboard-volume').value*100)+'%';
$('keyboard-volume').onchange=()=>post('/api/config',{keyboardVolume:Number($('keyboard-volume').value)}).catch(error=>toast(error.message,true));
const sceneUrl=location.origin+'/scene.html?audio=1';document.querySelectorAll('.scene-url').forEach(item=>item.textContent=sceneUrl);$('copy-scene').onclick=async()=>{try{await navigator.clipboard.writeText(sceneUrl);toast('场景地址已复制');}catch{toast('场景地址：'+sceneUrl);}};

async function loadVoiceLibrary(){
 try{
  const response=await fetch('/api/voices');if(!response.ok)throw new Error('音色库加载失败');const {voices}=await response.json();$('voice-name').replaceChildren();
  for(const voice of voices){
   const option=document.createElement('option');option.value=voice.id;option.textContent=voice.name+' · '+voice.label;$('voice-name').append(option);
   const card=document.createElement('div');card.className='voice-card';card.dataset.voice=voice.id;
   const title=document.createElement('b');title.textContent=voice.name;const description=document.createElement('small');description.textContent=voice.label;
   const controls=document.createElement('div'),preview=document.createElement('button'),apply=document.createElement('button');preview.type=apply.type='button';preview.textContent='▷ 试听';apply.textContent='应用音色';apply.className='apply';
   preview.onclick=async()=>{preview.disabled=true;preview.textContent='试听中…';$('voice-library-status').textContent='正在试听 '+voice.name+'，不改变当前音色';try{await speaker.preview(voice.id);$('voice-library-status').textContent=voice.name+' 试听结束，喜欢可点应用';}catch(error){$('voice-library-status').textContent=error.message;}finally{preview.disabled=false;preview.textContent='▷ 试听';}};
   apply.onclick=async()=>{try{await post('/api/config',{voiceName:voice.id,voicePitch:0,speechRate:0});$('voice-library-status').textContent='已应用 '+voice.name+' · 原始音调、正常语速';}catch(error){$('voice-library-status').textContent=error.message;}};
   controls.append(preview,apply);card.append(title,description,controls);$('voice-cards').append(card);
  }
  if(latest)$('voice-name').value=latest.config.voiceName;$('voice-library-status').textContent='共 '+voices.length+' 种中文音色，点击试听后选择';
 }catch(error){$('voice-library-status').textContent=error.message;}
}
loadVoiceLibrary();

for(const [id,key] of [['music-volume','musicVolume'],['keyboard-speech-level','keyboardSpeechLevel']]){$(id).oninput=()=>$(id+'-value').textContent=Math.round(Number($(id).value)*100)+'%';$(id).onchange=()=>post('/api/config',{[key]:Number($(id).value)}).catch(error=>toast(error.message,true));}
$('audio-recover').onclick=async()=>{try{await speaker.recover();toast('音频已恢复，键盘与舞蹈按当前进度继续');}catch(error){toast(error.message,true);}};

function renderSceneControls(data){
 const program=data.config.sceneTheme==='program'&&data.state.broadcastMode!=='lounge',snack=['snack','program'].includes(data.config.sceneTheme)&&data.state.broadcastMode!=='lounge',lounge=data.state.broadcastMode==='lounge';
 const gameOff=!snack&&!lounge&&data.config.workGameEnabled===false;
 const labels=program?{beer:'节目单绑定礼物',candy:'节目单绑定礼物',sunglasses:'节目单绑定礼物'}:{beer:gameOff?'点名感谢':snack?'投喂加餐':lounge?'暖心感谢':'领导巡查',candy:gameOff?'点名感谢':snack?'敲头＋翻牌':'敲头眩晕',sunglasses:gameOff?'点名感谢':snack||lounge?'快乐跳舞':'砸电脑＋跳舞'};
 for(const [key,label]of Object.entries(labels)){
  const input=$('map-'+key),parent=input?.closest('label');if(parent&&parent.firstChild?.nodeType===3)parent.firstChild.textContent=({beer:'🍺 ',candy:'🍭 ',sunglasses:'😎 '})[key]+label;
  const gift=document.querySelector('[data-gift="'+key+'"] small');if(gift)gift.textContent=label;
 }
 const keyboard=document.querySelector('.keyboard-controls');if(keyboard)keyboard.hidden=snack||gameOff;
 const audio=document.querySelector('.audio-row b');if(audio)audio.textContent=snack?'角色声音':'角色声音与键盘氛围';
 const info=document.querySelector('.audio-panel>.inline-note');if(info)info.hidden=snack;
 const returned=document.querySelector('[data-action="return"] b');if(returned)returned.textContent=snack?'恢复待机':'叫回工作';
 const salary=$('salary-form')?.closest('article');if(salary)salary.hidden=snack||data.config.workGameEnabled===false;
 const cycles=$('cycles')?.closest('article');if(cycles)cycles.hidden=snack||data.config.workGameEnabled===false;
 for(const input of document.querySelectorAll('#config-fields input')){const office=['target','workSeconds','reward','penalty','slackSeconds','caughtSeconds','visitSeconds','smashSeconds','commentChance','patrolMinSeconds','patrolMaxSeconds','boostMultiplier','boostSeconds','likesPerBoost'].includes(input.name);input.closest('label').hidden=snack&&office;}
 const patrol=document.querySelector('[name="autoPatrol"]');if(patrol)patrol.closest('label').hidden=snack;
}
