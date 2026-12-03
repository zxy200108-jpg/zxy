import path from 'node:path';
import {Storage,readSave} from './storage.mjs';
import {EVENT_TEMPLATES} from './event-templates.mjs';
const SETTINGS={share:{enabled:true,cooldownSeconds:60,aiReply:false},follow:{enabled:true,cooldownSeconds:12,aiReply:false},enter:{enabled:true,cooldownSeconds:30,aiReply:false},member:{enabled:true,cooldownSeconds:15,aiReply:false},superchat:{enabled:true,cooldownSeconds:3,aiReply:true}};
const DEFAULTS=Object.fromEntries(Object.entries(SETTINGS).map(([type,settings])=>[type,{...settings,template:EVENT_TEMPLATES[type][0],templates:[...EVENT_TEMPLATES[type]]}]));
export const EVENT_CAPABILITIES=Object.freeze({douyin:['follow','enter','member','share'],bilibili:['follow','enter','member','superchat'],kuaishou:[]});
export const EVENT_LABELS=Object.freeze({share:'分享',follow:'关注',enter:'进场',member:'加入粉丝团 / 舰长',superchat:'醒目留言 / 付费留言'});
function providerKey(value){if(!Object.hasOwn(EVENT_CAPABILITIES,value))throw Error('直播平台无效');return value;}
function cleanRule(row,type,current=DEFAULTS[type]){
 if(!row||typeof row!=='object'||Array.isArray(row))throw Error('平台事件规则无效');
 for(const k of Object.keys(row))if(!['enabled','cooldownSeconds','template','templates','aiReply'].includes(k))throw Error('事件规则含未知字段');
 const result={...current,...row};
 if(typeof result.enabled!=='boolean'||typeof result.aiReply!=='boolean')throw Error('事件规则开关无效');
 if(!Number.isInteger(result.cooldownSeconds)||result.cooldownSeconds<0||result.cooldownSeconds>3600)throw Error('事件冷却需要0至3600秒');
 const valid=text=>{if(typeof text!=='string'||!text.trim()||text.length>200||/[\r\n\0]/.test(text))throw Error('每条模板需要1至200字且不能换行');if(!text.includes('{name}')&&!result.aiReply)throw Error('每条感谢模板需要包含{name}');return text.trim();};
 if(row.template!==undefined)valid(row.template);
 let templates;
 if(row.templates!==undefined){if(!Array.isArray(row.templates)||!row.templates.length||row.templates.length>30)throw Error('每类需要1至30条感谢模板');templates=row.templates.map(valid);}
 else if(row.template!==undefined)templates=[valid(row.template),...(current.templates||EVENT_TEMPLATES[type]).slice(1)];
 else templates=[...(current.templates||EVENT_TEMPLATES[type])];
 result.templates=[...new Set(templates)];result.template=result.templates[0];return result;
}
export class PlatformEventRules{
 constructor({dataDir,now=Date.now}={}){this.store=dataDir?new Storage(path.join(dataDir,'platform-event-rules.json')):null;this.now=now;this.config=Object.fromEntries(Object.keys(EVENT_CAPABILITIES).map(p=>[p,structuredClone(DEFAULTS)]));this.last=new Map();this.templateIndices=new Map();}
 async init(){const saved=this.store?await readSave(this.store.filename):null;for(const p of Object.keys(EVENT_CAPABILITIES))for(const type of EVENT_CAPABILITIES[p])if(saved?.[p]?.[type])this.config[p][type]=cleanRule(saved[p][type],type);}
 async configure(provider,input){provider=providerKey(provider);if(!input||typeof input!=='object'||Array.isArray(input))throw Error('事件规则必须是对象');const allowed=EVENT_CAPABILITIES[provider];for(const type of Object.keys(input))if(!allowed.includes(type))throw Error('该平台暂不支持此事件：'+(EVENT_LABELS[type]||type));const next=structuredClone(this.config[provider]);for(const type of allowed)if(input[type]!==undefined)next[type]=cleanRule(input[type],type,next[type]);const config={...this.config,[provider]:next};if(this.store)await this.store.save(config);this.config=config;for(const type of Object.keys(input))this.templateIndices.delete(provider+':'+type);return this.view();}
 view(){return {supported:structuredClone(EVENT_CAPABILITIES),labels:EVENT_LABELS,profiles:structuredClone(this.config),templateMode:'cycle'};}
 phrase(provider,type){const rule=this.config[provider][type],key=provider+':'+type,index=this.templateIndices.get(key)||0;this.templateIndices.set(key,(index+1)%rule.templates.length);return rule.templates[index%rule.templates.length];}
 handle(event,provider,engine,replies){
  if(event.type==='enter'&&engine.state.broadcastMode==='lounge'&&engine.config.loungeWelcome===false)return true;
  if(!['follow','enter','member','superchat','share'].includes(event.type))return false;
  provider=providerKey(provider);if(!EVENT_CAPABILITIES[provider].includes(event.type))return true;
  if(event.type==='member'&&event.memberAction==='upgrade')return true;
  const rule=this.config[provider][event.type];if(!rule.enabled)return true;
  const key=[provider,event.type,event.userId||event.name||'anonymous'].join(':'),now=this.now();
  if(now-(this.last.get(key)??-Infinity)<rule.cooldownSeconds*1000)return true;
  if(event.type==='enter'&&now-(this.last.get(provider+':welcome-global')??-Infinity)<8000)return true;
  this.last.set(key,now);while(this.last.size>3000)this.last.delete(this.last.keys().next().value);
  const name=engine.safety.cleanName(event.name||'朋友'),text=this.phrase(provider,event.type).replaceAll('{name}',name).replaceAll('{text}',String(event.text||'').slice(0,50));
  if(event.type==='superchat'&&rule.aiReply&&event.text){replies.enqueue({...event,type:'comment',name,text:event.text.slice(0,160),fallbackText:text,priority:3,eventKind:'superchat'});return true;}
  if(event.type==='enter'){this.last.set(provider+':welcome-global',now);engine.utterances=engine.utterances.filter(x=>x.kind!=='welcome'||x.spokenAt);}
  const item=engine.say(text,'happy',event.type==='superchat'?3:event.type==='enter'?0:1);item.kind=event.type==='enter'?'welcome':event.type;item.viewer=name;return true;
 }
}
