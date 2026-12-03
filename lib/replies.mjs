import {ConversationContext} from './conversation-context.mjs';
import {localConversation} from './local-conversation.mjs';
import {ViewerMemory} from './viewer-memory.mjs';
import {RoomAttention} from './room-attention.mjs';
import {sceneGiftGuide} from './gift-guide.mjs';
import {LLMClient} from './llm-client.mjs';
import {personaLocalReply} from './persona-local-replies.mjs';
import {defaultSafety,SAFETY_RESPONSE} from './safety.mjs';
export function localReply({name,text},engine){
 const who=name||'朋友',q=text||'',c=engine.config,s=engine.state;
 const specific=localConversation(q);if(specific)return specific;
 if(engine.replyPersona&&!(c.sceneTheme==='snack'&&s.broadcastMode!=='lounge'))return personaLocalReply({name,text},engine);
 if(c.sceneTheme==='snack'&&s.broadcastMode!=='lounge'){
 const persona=engine.snack?.persona||'默认';
 const starts={默认:'，本鱼听见啦！',傲娇:'，哼，本鱼才没有专门等你呢。',毒舌:'，你这句话比本鱼的饼干还酥。',高冷:'，嗯，我在。',病娇:'，你终于来陪本鱼啦，饼干给你留着。'};
 if(/怎么玩|人设|卡片|玩法/.test(q))return who+'，发“换人设 傲娇”可以换语气，发“翻牌”看看今日签，点赞攒加餐，礼物沿用屏幕上的菜单。';
 return who+starts[persona]+(q.includes('名字')?'我是'+c.characterName+'，在零食铺等你。':'你说“'+q.slice(0,24)+'”，咱们边吃零食边聊。');
 }
 if(s.broadcastMode==='lounge'){
  if(/怎么玩|点歌|玩法/.test(q))return who+'，发点歌加歌名就能排队，'+sceneGiftGuide(engine);
  if(/叫啥|叫什么|名字|你是谁/.test(q))return who+'，我是'+c.characterName+'，一条下班后在海底兼职营业的大肥鱼。';
  const jokes=['，你说“'+q.slice(0,28)+'”，本鱼听得尾巴都竖起来了，展开聊聊！','，这话有点东西，本鱼已经把摸鱼笔记翻到新一页了。','，海底不卷绩效，先把快乐续上，你今天有什么新鲜事？'];return who+jokes[engine.sequence%jokes.length];
 }
 if(c.workGameEnabled===false)return who+'，今天是办公室陪伴聊天，打工剧已暂停；可以聊天、比心和切到点歌。';
 if(/你好|哈[喽啰]|早[呀安]|晚上好|中午好|hello|hi\b/i.test(q))return who+'，你好呀！欢迎来陪我打工，坐下歇会儿。';
 if(/叫啥|叫什么|名字|你是谁/.test(q))return who+'，我叫'+c.characterName+'，是一条努力赚下班钱的大肥鱼。';
 if(/怎么玩|玩法|礼物|技能/.test(q))return who+'，'+sceneGiftGuide(engine);
 if(/跳舞|墨镜/.test(q))return who+'，'+sceneGiftGuide(engine);
 if(/领导|老板|巡查/.test(q))return who+'，领导随时会来，啤酒还能把他叫来巡查，帮我盯着点呀。';
 if(/工资|赚了|多少钱|进度/.test(q))return who+'，这班已经赚了'+Math.round(s.salary)+'，目标是'+c.target+'，再努力一点就能下班啦。';
 if(/下班|累不累|辛苦/.test(q))return who+'，谢谢关心！有你陪着，敲代码都没那么累了。';
 if(/加油|好看|可爱|喜欢|爱你/.test(q))return who+'，谢谢你！被你这么一夸，我又有力气认真工作啦。';
 if(/摸鱼|偷懒/.test(q))return who+'，嘘，小声一点！摸鱼会白干，领导抓到还要扣工资呢。';
 return who+'，你说“'+q.slice(0,28)+'”，我看到啦！边打工边陪你聊，我这条鱼可忙啦。';
}
export class Replies{
 constructor(engine,{fetcher=fetch,env=process.env,dataDir,onReply=()=>{},replyTimeoutMs=null,concurrency=2,maxPending=32,now=Date.now}={}){
  this.engine=engine;this.safety=engine.safety||defaultSafety;this.client=new LLMClient({fetcher,env,dataDir,safety:this.safety});this.onReply=onReply;this.now=now;this.replyTimeoutMs=replyTimeoutMs;this.concurrency=concurrency;this.maxPending=maxPending;
  this.last=0;this.userTimes=new Map();this.queue=Promise.resolve();this.pending=0;this.histories=new Map();this.generation=0;this.waiting=[];this.active=0;this.busyUsers=new Set();this.duplicates=new Map();
  this.memory=new ViewerMemory({dataDir,safety:this.safety,now});this.attention=new RoomAttention({now});this.urgentStreak=0;this.nextApiAt=0;this.context=new ConversationContext({now,safety:this.safety});this.testHistories=new Map();this.recent=[];
  this.delivery={received:0,accepted:0,replied:0,fallback:0,aiReplies:0,localReplies:0,apiFailures:0,played:0,playbackFailed:0,duplicates:0,overloaded:0,cancelled:0,lastReplyMs:0,lastWaitMs:0,message:'等待弹幕'};
 }
 resetConversation(){this.generation++;this.histories.clear();this.context.reset();this.testHistories.clear();this.recent=[];}
 confirmSpeech(item){if(!item?.conversation||item.replyAcknowledged||item.conversation.generation!==this.generation)return;item.replyAcknowledged=true;if(item.deliveryFailed)this.delivery.playbackFailed++;else{this.delivery.played++;this.context.confirm(item);}const row=this.recent.find(x=>x.id===item.id);if(row)row.playback=item.deliveryFailed?'failed':'played';}
 get status(){return this.client.status;}
 async init(){await this.memory.init();await this.client.init();this.engine.replyPersona=this.client.config.persona;}
 async manageProfile(input){this.nextApiAt=0;let result;if(input?.action==='create')result=await this.client.createProfile(input.name);else if(input?.action==='save')result=await this.client.saveProfile(input.name);else if(input?.action==='select')result=await this.client.selectProfile(input.id);else if(input?.action==='delete')result=await this.client.deleteProfile(input.id);else throw new Error('大模型配置操作无效');this.engine.replyPersona=this.client.config.persona;this.resetConversation();return result;}
 view(){return {...this.client.view(),memory:this.memory.view(),attention:this.attention.view(),delivery:{...this.delivery,pending:this.pending,active:this.active,waiting:this.waiting.length,aiShare:this.delivery.replied?Math.round(this.delivery.aiReplies/this.delivery.replied*100):0,recent:this.recent.map(x=>({...x}))}};}
 async configure(input){this.nextApiAt=0;const result=await this.client.configure(input);this.engine.replyPersona=this.client.config.persona;this.resetConversation();return result;}
 async test(input){
  if(typeof input.text!=='string'||!input.text.trim()||input.text.length>160)throw Error('请输入1至160字测试弹幕');
  const name=this.safety.cleanName(typeof input.name==='string'?input.name.slice(0,24):'试播观众'),event={source:'test',userId:'test:'+name,name,text:input.text.trim()};
  if(input.reset===true)this.testHistories.delete(name);
  if(this.safety.check(event.text,{stage:'test-input',record:true}).blocked){this.testHistories.delete(name);return {answer:SAFETY_RESPONSE,blocked:true,model:this.client.config.model};}
  const generation=this.generation,history=this.testHistories.get(name)||[];
  const answer=await this.client.reply(event,this.engine,history,{timeoutMs:this.client.config.replyTimeoutSeconds*1000});
  if(generation!==this.generation)throw Error('配置已切换，请重新测试');
  const blocked=answer===SAFETY_RESPONSE;if(blocked)this.testHistories.delete(name);else{this.testHistories.delete(name);this.testHistories.set(name,[...history,{role:'user',content:JSON.stringify({观众:name,弹幕:event.text})},{role:'assistant',content:answer}].slice(-12));while(this.testHistories.size>10)this.testHistories.delete(this.testHistories.keys().next().value);}
  return {answer,blocked,model:this.client.config.model,turns:blocked?0:(this.testHistories.get(name)?.length||0)/2,source:'ai-test'};
 }
 enqueue(event){
  const gate=this.safety.ingress(event);if(gate.blocked){this.histories.delete(event.userId||event.name||'anonymous');return false;}event=gate.next;
  const now=this.now(),key=(event.source&&event.source!=='test'?event.source+':':'')+(event.userId||event.name||'anonymous'),duplicate=key+'\0'+event.text;this.delivery.received++;
  if(this.duplicates.has(duplicate)&&now-this.duplicates.get(duplicate)<1200){this.delivery.duplicates++;this.delivery.message='同一观众1.2秒内重复文字已合并';return false;}
  const priority=Math.max(0,Math.min(4,Number(event.priority)||((event.eventKind==='superchat')?3:event.isAnchor?4:event.isAdmin?3:2)));event={...event,priority};const capacity=priority>=3?this.maxPending+Math.min(4,this.maxPending):this.maxPending;
  if(this.pending>=capacity){this.delivery.overloaded++;this.delivery.message='回复队列已满（'+this.maxPending+'条），请稍后再发';this.engine.log('reply-status','弹幕未入队',event.name+' · 队列已满',event.source||'local');return false;}
  this.duplicates.set(duplicate,now);while(this.duplicates.size>1000)this.duplicates.delete(this.duplicates.keys().next().value);
  this.context.observe(event);this.pending++;this.delivery.accepted++;let done;const completion=new Promise(resolve=>done=resolve);
  this.waiting.push({event,key,at:now,generation:this.generation,done});this.queue=Promise.all([this.queue,completion]).then(()=>{});this.drain();return true;
 }
 drain(){
  while(this.active<this.concurrency){const candidates=this.waiting.map((task,index)=>({task,index})).filter(({task,index})=>!this.busyUsers.has(task.key)&&!this.waiting.slice(0,index).some(x=>x.key===task.key));const ordinary=candidates.filter(x=>x.task.event.priority<3);const choice=this.urgentStreak>=2&&ordinary.length?ordinary[0]:candidates.sort((a,b)=>(b.task.event.priority+Math.min(3,(this.now()-b.task.at)/15000))-(a.task.event.priority+Math.min(3,(this.now()-a.task.at)/15000))||a.index-b.index)[0];const index=choice?.index??-1;if(index<0)return;const task=this.waiting.splice(index,1)[0];this.active++;this.urgentStreak=task.event.priority>=3?this.urgentStreak+1:0;this.busyUsers.add(task.key);
   this.process(task).catch(error=>{this.delivery.message='回复处理失败：'+error.message;this.engine.log('error','回复处理失败',error.message);}).finally(()=>{this.active--;this.pending--;this.busyUsers.delete(task.key);task.done();this.drain();});
  }
 }
 async process({event,key,at,generation}){
  if(generation!==this.generation){this.delivery.cancelled++;return;}
  const waitMs=this.now()-at;this.delivery.lastWaitMs=waitMs;const start=this.now(),budget=this.replyTimeoutMs??this.client.config.replyTimeoutSeconds*1000;let reason=!this.client.config.enabled?'AI未启用':this.now()<this.nextApiAt?'接口暂停重试，使用本地备用':'';let reply=event.eventKind==='superchat'&&typeof event.fallbackText==='string'?this.safety.output(event.fallbackText,{stage:'paid-fallback'}):localReply(event,this.engine),usedAPI=false;
  if(this.client.config.enabled&&this.now()>=this.nextApiAt){const controller=new AbortController();let timer;
   try{
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('AI 回复超过'+Math.round(budget/1000)+'秒，改用本地接话'));},budget);});
    reply=await Promise.race([this.client.reply({...event,viewerMemory:this.memory.card(event),roomHeat:this.attention.view(),roomConversation:this.context.view().filter(x=>(x.source==='test')===(event.source==='test'||!event.source))},this.engine,this.histories.get(key)||[],{signal:controller.signal,timeoutMs:budget}),timeout]);usedAPI=true;this.nextApiAt=0;
   }catch(error){this.delivery.fallback++;this.delivery.apiFailures++;reason=error.message;this.nextApiAt=this.now()+(/Key|权限|额度/.test(error.message)?30000:5000);this.client.status.message='AI 暂不可用，已使用本地人设回复：'+error.message;}
   finally{clearTimeout(timer);}
  }
  
  if(generation!==this.generation){this.delivery.cancelled++;return;}
  reply=this.safety.output(reply,{stage:'ai-reply'});
  if(usedAPI&&reply!==SAFETY_RESPONSE){const history=[...(this.histories.get(key)||[]),{role:'user',content:JSON.stringify({观众:event.name,弹幕:event.text})},{role:'assistant',content:reply}].filter(x=>!this.safety.check(x.content).blocked).slice(-12);this.histories.delete(key);this.histories.set(key,history);while(this.histories.size>100)this.histories.delete(this.histories.keys().next().value);}else if(reply===SAFETY_RESPONSE)this.histories.delete(key);
  if(this.engine.eventCommit)await this.engine.eventCommit;if(generation!==this.generation){this.delivery.cancelled++;return;}const item=this.engine.reply(event,reply);item.replySource=usedAPI?'ai':'local';item.conversation={generation:this.generation,source:event.source||'test',userId:String(event.userId||''),eventId:event.id||'',receivedAt:Number(event.receivedAt)||at,input:String(event.text).slice(0,160)};this.delivery[usedAPI?'aiReplies':'localReplies']++;this.recent.unshift({id:item.id,viewer:item.viewer,source:item.replySource,reason:usedAPI?'':reason,model:usedAPI?this.client.config.model:'',text:item.text,waitMs,replyMs:this.now()-start,playback:'pending'});this.recent.length=Math.min(this.recent.length,12);this.delivery.replied++;this.delivery.lastReplyMs=this.now()-start;this.delivery.message='已回复 '+event.name+' · '+(usedAPI?'AI':'本地接话');await this.onReply(item);
 }
}
