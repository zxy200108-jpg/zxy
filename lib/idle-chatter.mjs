import path from 'node:path';
import {Storage,readSave} from './storage.mjs';
const DEFAULTS=Object.freeze({enabled:true,minSeconds:5,maxSeconds:75,interactionHints:true});
const PERSONA_LINES={
 小鱼娘:['哼，怎么都这么安静，倒是跟本鱼说句话嘛。','今天有什么小开心，说给本鱼听听。','本鱼才没偷等你聊天，只是刚好有空。','今天的烦恼先放一边，来唠两句。','你们今天吃了什么，本鱼有点好奇。'],
 摸鱼打工人:['摸鱼搭子们，今天有什么离谱小事？','偷偷问一句，你们现在都在忙什么？','生活不能只有赶路，留一分钟聊聊天吧。','你们下班以后，最想做的第一件事是什么？','本鱼申请一个聊天搭子，有人接单吗？'],
 元气少女:['给今天找一点快乐，你们有什么新鲜事？','本鱼的元气还剩好多，分你们一点好不好？','今天想夸夸谁，来，本鱼先听你说。','路过的朋友打个招呼嘛，咱们认识一下。','今天最想吃的一道菜是什么？我先记着。'],
 毒舌姐姐:['怎么都潜水呀，这里又不收聊天费。','本鱼都快把安静听出回声了，来聊两句。','你们的今日份吐槽呢，本鱼耳朵都准备好了。','别光顾着赶路，坐一会儿也不耽误可爱。','说件今天的小事，让本鱼见见世面。'],
 温柔姐姐:['安静坐一会儿也很好，想说话时我都在。','今天过得怎么样，愿意的话慢慢讲给我听。','忙了一天的话，先让自己松口气吧。','有没有一件小事，让你今天觉得还不错？','路过的朋友，欢迎来这里歇一会儿。'],
 默认:['饼干已经摆好啦，想听听你们今天的小事。','今天吃了什么好吃的，分本鱼一点灵感吧。','路过的朋友坐坐，聊点轻松的。','你们喜欢甜饼干还是咸饼干？','本鱼守着零食，你们负责聊聊日常，好不好？'],
 傲娇:['哼，才不是怕冷场，只是想听你说两句。','饼干给你留着呢，今天过得怎么样？','本鱼可没有等你，不过座位倒是空着。','聊聊你今天吃的东西，本鱼勉强听听。','你要是想说话，本鱼也不是不能陪你。'],
 毒舌:['都在潜水呀，饼干可不会自己开口聊天。','来，讲个今天的小插曲，本鱼给你捧个场。','别光看饼干，你今天有没有好好吃饭？','今天有什么想吐槽的？本鱼先把零食放下。','你们这么安静，本鱼差点以为在开自习室。'],
 高冷:['我在。想聊什么，慢慢说。','今天怎么样？可以说给我听。','歇一会儿吧，不用急。','喜欢甜的，还是咸的？','安静待着也可以，我陪着。'],
 病娇:['饼干给你留了一份，想听你说说今天。','本鱼就在这儿，想聊天的时候叫我呀。','今天的小开心，可以分本鱼一点点吗？','先坐一会儿嘛，咱们边吃边聊。','你喜欢哪种零食？本鱼认真记一记。']
};
export function idleLine({persona='小鱼娘',scene='office',index=0,hints=false}={}){
 const list=PERSONA_LINES[persona]||PERSONA_LINES.小鱼娘;
 if(hints){if(scene==='snack')return ['想换个聊天语气，发换人设加名字就好。','想看看今日签，可以发一句翻牌。','喜欢比心、敲头或跳舞的话，可以看看互动菜单。'][Math.floor(index/4)%3];if(scene==='program')return ['节目单就在左边，演完本鱼回来继续陪你聊。','想换个语气，可以发换人设加名字。','每个节目都有对应触发，想看什么可以看左边菜单。'][Math.floor(index/4)%3];if(scene==='lounge')return ['有想听的歌吗？发点歌加歌名试试。','想换个聊天语气，可以发换人设加名字。','喜欢本鱼的互动，可以看看画面上的玩法菜单。'][Math.floor(index/4)%3];return ['陪本鱼聊两句吧，今天有什么新鲜事？','想换个聊天语气，可以发换人设加名字。','喜欢本鱼的互动，可以看看画面上的玩法菜单。'][Math.floor(index/4)%3];}
 return list[index%list.length];
}
export class IdleChatter{
 constructor({dataDir,rng=Math.random,now=Date.now}={}){this.config={...DEFAULTS};this.store=dataDir?new Storage(path.join(dataDir,'idle-settings.json')):null;this.rng=rng;this.now=now;this.elapsed=0;this.target=this.interval();this.lastSpeechId=null;this.lastContext='';this.generated=0;this.lastText='';this.reason='等待开始营业';this.canSpeak=false;this.indices=new Map();this.generation=0;this.pending=null;this.controller=null;this.aiGenerated=0;this.fallbacks=0;this.cancelled=0;this.lastError='';this.source='local';this.aiEnabled=false;}
 interval(){return this.config.minSeconds+Math.max(0,Math.min(1,this.rng()))*(this.config.maxSeconds-this.config.minSeconds);}
 async init(){const saved=this.store?await readSave(this.store.filename):null;if(saved)this.config=this.validate(saved);this.reset('等待开始营业');}
 validate(input){if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('冷场设置格式无效');const c={...this.config};for(const k of Object.keys(input)){if(!Object.hasOwn(DEFAULTS,k))throw new Error('未知冷场设置：'+k);if(['enabled','interactionHints'].includes(k)){if(typeof input[k]!=='boolean')throw new Error('冷场开关需要布尔值');}else if(!Number.isInteger(input[k])||input[k]<5||input[k]>600)throw new Error('冷场间隔需要5至600秒');c[k]=input[k];}if(c.maxSeconds<c.minSeconds)throw new Error('最长间隔不能小于最短间隔');return c;}
 async configure(input){const c=this.validate(input);if(this.store)await this.store.save(c);this.config=c;this.reset(c.enabled?'已保存，等待安静时接话':'主动聊天已关闭');return this.view();}
 reset(reason='收到互动，重新等待'){this.generation++;this.controller?.abort();this.controller=null;this.pending=null;this.elapsed=0;this.target=this.interval();this.reason=reason;this.canSpeak=false;}
 tick(seconds,{engine,replies,playerActive=false,playbackBusy=false,speechPending=0,musicBusy=false}={}){
  this.aiEnabled=Boolean(replies?.client?.config?.enabled);const e=engine,s=e.state,snack=e.config.sceneTheme==='snack'&&s.broadcastMode!=='lounge',scene=snack?'snack':e.config.sceneTheme==='program'&&s.broadcastMode!=='lounge'?'program':s.broadcastMode==='lounge'?'lounge':'office',persona=snack?e.snack?.persona:e.replyPersona||'小鱼娘',context=scene+':'+persona;
  if(this.lastContext!==context){this.lastContext=context;this.reset('场景或人设切换，重新等待');}
  const speech=e.utterances.at(-1)?.id;if(this.lastSpeechId!==speech){this.lastSpeechId=speech;this.reset('角色接话后重新等待');}
  const reason=!this.config.enabled?'主动聊天已关闭':!s.running?'已暂停':!playerActive?'先在工作台或OBS开启声音':s.mode!=='working'||s.gesture||s.patrolVisit?'互动动作进行中':musicBusy?'正在播放歌曲':replies?.pending?'优先回复弹幕':playbackBusy||speechPending>0?'等待当前语音说完':null;
  if(reason){this.reset(reason);return null;}
  if(this.pending){this.reason='AI 正在准备主动话题';return null;}this.canSpeak=true;this.reason=this.aiEnabled?'安静时由 AI 主动聊一句':'安静时会主动聊一句';this.elapsed+=Math.min(1,Math.max(0,Number(seconds)||0));if(this.elapsed+1e-6<Math.max(this.config.minSeconds,this.target*(replies?.attention?.view().heat==='busy'?1.5:replies?.attention?.view().heat==='quiet'?.8:1)))return null;
  const key=context,index=this.indices.get(key)||0;this.indices.set(key,index+1);const text=idleLine({persona,scene,index,hints:this.config.interactionHints&&(index+1)%4===0});
  const topic=replies.attention?.topic();if(this.aiEnabled)return this.generate({engine:e,replies,text,scene,persona,topic});return this.deliver(e,topic?'刚才大家聊到'+topic.text+'，你们有什么有趣的经历呀？':text,'local');
 }
 deliver(engine,text,source){const safe=engine.safety?.output(text,{stage:'idle-output'})||text;const item=engine.say(safe,'happy',-1);item.kind='idle';item.source=source;this.lastSpeechId=item.id;this.generated++;this.lastText=item.text;this.source=source;if(source==='ai')this.aiGenerated++;this.reset('已主动接话，稍后再聊');this.canSpeak=true;engine.log('idle',source==='ai'?'AI 主动接话':'冷场主动接话',item.text);return item;}
 generate({engine,replies,text,scene,persona,topic}){
  const generation=this.generation,replyGeneration=replies.generation,speech=engine.utterances.at(-1)?.id,controller=new AbortController();this.controller=controller;this.reason='AI 正在准备主动话题';
  const valid=()=>!controller.signal.aborted&&generation===this.generation&&replyGeneration===replies.generation&&engine.state.running&&engine.utterances.at(-1)?.id===speech;
  const job=(async()=>{let timer,answer,source='ai';try{
   const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('AI 主动话题等待超时')),6500);});
   answer=await Promise.race([replies.client.proactive(engine,{scene,persona,previous:this.lastText,interactionHints:this.config.interactionHints,heat:replies.attention?.view(),roomConversation:replies.context?.view().filter(x=>x.source!=='test')||[],topic:topic||null},{signal:controller.signal,timeoutMs:6500}),limit]);
   if(typeof answer!=='string'||!answer.trim())throw new Error('AI 主动话题为空');this.lastError='';
  }catch(error){if(!valid()){this.cancelled++;return null;}this.fallbacks++;this.lastError=error.message;answer=text;source='fallback';}
  finally{clearTimeout(timer);}
  if(!valid()){this.cancelled++;return null;}return this.deliver(engine,answer,source);
  })().catch(error=>{this.lastError=error.message;return null;}).finally(()=>{if(this.pending===job){this.pending=null;this.controller=null;}});this.pending=job;return job;
 }
 view(){return {...this.config,aiEnabled:this.aiEnabled,generating:Boolean(this.pending),aiGenerated:this.aiGenerated,fallbacks:this.fallbacks,cancelled:this.cancelled,source:this.source,lastError:this.lastError,remaining:this.canSpeak?Math.max(0,Math.ceil(this.target-this.elapsed)):null,generated:this.generated,lastText:this.lastText,message:this.reason};}
}
