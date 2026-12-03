import {installWordSubtitles,setSubtitleText} from './word-subtitles.js';
const wordSubtitles=installWordSubtitles();
import {initSceneLayout,renderSceneLayout} from './scene-layout.js';
import { $, number, modes, connect, Speaker } from './shared.js?v=20261111-programfix1';
import { AvatarController } from './avatar-controller.js';
import { SceneActions } from './scene-actions.js';
import {renderLoungeScene} from './lounge-scene.js';
import {renderSnackScene} from './snack-scene.js?v=20261111-programfix1';
import {renderGiftMenu} from './gift-menu.js?v=20261109-program6';
import {renderProgramScene} from './program-scene.js?v=20261111-programfix1';
import {ProgramPlayer} from './program-player.js?v=20261111-programfix1';
import {LoungeLive2D} from './lounge-live2d.js';
initSceneLayout();const loungeAvatar=new LoungeLive2D();
const actions=new SceneActions();
addEventListener('fish-audio-effect',event=>{const status=$('scene-audio-status');status.dataset.effect=event.detail;status.dataset.effectCount=String(Number(status.dataset.effectCount||0)+1);});
$('next-rule').onclick=()=>actions.nextRule();
const avatar=new AvatarController($('avatar-host'));avatar.load().catch(error=>avatar.fail(error));
const embedded=new URLSearchParams(location.search).has('embed');document.body.classList.toggle('embed',embedded);
let currentLayout={};function resize(){renderSceneLayout({config:currentLayout});}addEventListener('resize',resize);resize();
const speaker=new Speaker((enabled,message)=>{$('scene-audio').textContent=enabled?'关闭声音':'开启声音';$('scene-audio-status').textContent=message;});
const programPreview=embedded?new ProgramPlayer():null;
let autoAudio=new URLSearchParams(location.search).get('audio')==='1'&&!embedded;
connect(data=>{
 const {state:s,config:c,playback:p,system}=data;currentLayout=c;const layout=renderSceneLayout(data);
 renderLoungeScene(data);
 renderSnackScene(data);
 renderProgramScene(data);
 programPreview?.update(data,false);
 renderGiftMenu(data);
 loungeAvatar.update(data);
 $('stage').style.setProperty('--subtitle-top',String(layout.orientation==='landscape'?(c.landscapeSubtitleTop??440):s.broadcastMode==='lounge'?(c.loungeSubtitleTop??425):(c.subtitleTop??650))+'px');
 $('stage').dataset.subtitleActive=String(Boolean(p.text||system.subtitlePreview));
 $('stage').dataset.workGame=String(c.workGameEnabled!==false);$('stage').dataset.mode=s.mode;$('stage').dataset.running=String(s.running);$('stage').dataset.emotion=p.text?p.emotion:s.emotion;$('stage').dataset.speaking=String(s.running&&Boolean(p.text));
 $('scene-title').textContent=c.title;$('scene-status').textContent=s.running?modes[s.mode]:'等待开工';$('scene-salary').textContent=number(s.salary);$('scene-target').textContent=number(c.target);$('scene-track').style.width=s.goalRatio*100+'%';
 $('scene-percent').textContent=`${Math.floor(s.goalRatio*100)}%`;
 $('scene-wage-note').textContent=`专注 ${Math.floor(s.focusSeconds/60)} 分钟 · 白干 ${s.wasted} 次 · 被抓 ${s.caught} 次`;
 $('scene-timer').textContent=Math.ceil(s.remaining);$('scene-timer-label').textContent=s.mode==='working'?'工作倒计时':modes[s.mode];$('timer-ring').style.strokeDashoffset=270.177*(s.mode==='working'?s.progressRatio:0);
 $('scene-boost').hidden=s.boostRemaining<=0;$('scene-boost').textContent=`ϟ 点赞加速 ×${s.speed} · ${Math.ceil(s.boostRemaining)}s`;
 $('subtitle-speaker').textContent=c.characterName;
 // 有声时等待真实音频开始；无声时直接呈现最新台词。
 setSubtitleText($('scene-subtitle'),p.text||(system.subtitlePreview?'这是上移后的字幕预览，直播时可以在工作台调整高度。':s.mode==='dancing'?'礼物真好看，快乐开跳！':s.broadcastMode==='lounge'?'想聊什么？本鱼已经搬好小板凳了。':system.playerActive?'正在认真工作，有话等会儿说。':s.subtitle));
 $('scene-rules').replaceChildren(document.createTextNode(`专注满 ${c.workSeconds} 秒 +${c.reward} · 中途摸鱼本轮白干`),document.createElement('br'),document.createTextNode(`被领导抓到 -${c.penalty} · 点赞可以加速`));
 $('mood-float').textContent=s.emotion==='love'?'♡':s.mode==='celebrating'?'✦':'♫';
 if(c.workGameEnabled===false&&c.sceneTheme!=='snack'&&s.broadcastMode!=='lounge'){$('scene-status').textContent=s.running?'办公室聊天中':'已暂停';setSubtitleText($('scene-subtitle'),p.text||(system.playerActive?'今天想聊点什么？':s.subtitle)||'今天想聊点什么？');}
 avatar.update(data);
 actions.update(data);
 if(!embedded)speaker.update(data);
 wordSubtitles.update(data);
 if(autoAudio&&!system.voice.checking){autoAudio=false;speaker.enable().catch(error=>$('scene-audio-status').textContent=error.message);}
},connected=>{$('scene-connection').textContent=connected?'本地场景 · ONLINE':'连接中断 · 重试中';speaker.connection(connected);});
$('scene-audio').onclick=async()=>{if(speaker.enabled)speaker.disable();else try{await speaker.enable();}catch(error){$('scene-audio-status').textContent=error.message;}};

