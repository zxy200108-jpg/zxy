import path from 'node:path';
import {Storage,readSave} from './storage.mjs';
const DAY=86400000;
export function forgetRequest(text){return /^(?:请)?(?:忘记我|忘了我|别记住我|不要记住我|删除我的(?:记录|档案|记忆))[。！!\s]*$/.test(String(text||'').trim());}
export class ViewerMemory {
 constructor({dataDir,safety,now=Date.now}={}){this.store=dataDir?new Storage(path.join(dataDir,'viewer-memory.json')):null;this.safety=safety;this.now=now;this.enabled=true;this.retentionDays=90;this.viewers=new Map();this.optOut=new Set();this.pending=Promise.resolve();this.error='';this.session=String(now())+'-'+Math.random().toString(36).slice(2);}
 async init(){let s;try{s=this.store?await readSave(this.store.filename):null;}catch(error){this.enabled=false;this.error='记忆文件损坏，已停止记录，请保留文件后检查';return this;}if(s){this.enabled=s.enabled!==false;this.retentionDays=[30,90,180].includes(s.retentionDays)?s.retentionDays:90;this.optOut=new Set((s.optOut||[]).filter(x=>typeof x==='string').slice(-10000));this.viewers=new Map((s.viewers||[]).filter(x=>Array.isArray(x)&&typeof x[0]==='string'&&x[1]&&Array.isArray(x[1].lines)).slice(-10000));}this.prune();return this;}
 key(e){return ['douyin','bilibili','kuaishou'].includes(e.source)&&e.userId&&e.userId!=='0'&&!e.masked?e.source+':'+e.userId:null;}
 prune(){const cutoff=this.now()-this.retentionDays*DAY;for(const[k,v]of this.viewers)if(!Number.isFinite(v.lastSeen)||v.lastSeen<cutoff)this.viewers.delete(k);while(this.viewers.size>10000)this.viewers.delete(this.viewers.keys().next().value);}
 async save(){this.prune();if(this.store)await this.store.save({version:1,enabled:this.enabled,retentionDays:this.retentionDays,optOut:[...this.optOut],viewers:[...this.viewers]});}
 async observe(e){const key=this.key(e);if(!key)return {remembered:false};if(e.type==='comment'&&forgetRequest(e.text)){await this.forget(key);return {forgotten:true};}if(!this.enabled||this.optOut.has(key)||e.isAnchor||!['comment','enter','gift','follow','member'].includes(e.type))return {remembered:false};if(e.text&&this.safety?.check(e.text).blocked)return {remembered:false};
  const now=this.now(),v=this.viewers.get(key)||{name:'',firstSeen:now,lastSeen:now,visits:0,session:'',lines:[]};if(v.session!==this.session){v.visits++;v.previousSeen=v.lastSeen;v.session=this.session;}v.name=this.safety?.cleanName(e.name)||String(e.name||'朋友').slice(0,24);v.lastSeen=now;
  if(e.type==='comment'){const text=String(e.text).slice(0,100);v.lines=[...v.lines,{text,at:now}].slice(-4);}this.viewers.delete(key);this.viewers.set(key,v);await this.save();return {remembered:true};
 }
 card(e){this.prune();const key=this.key(e),v=key&&this.viewers.get(key);if(!this.enabled||!v||this.optOut.has(key))return null;const lines=v.lines.filter(x=>this.now()-x.at<this.retentionDays*DAY&&!this.safety?.check(x.text).blocked).slice(-3);return {visits:v.visits,previousVisitAt:v.previousSeen||null,name:this.safety?.cleanName(v.name)||v.name,publicConversation:lines.filter(x=>x.text!==e.text)};}
 async forget(key){if(typeof key!=='string'||!key||key.length>250)throw Error('观众记录ID无效');this.viewers.delete(key);if(this.optOut.size>=10000&&!this.optOut.has(key)){this.enabled=false;await this.save();throw Error('停止记录名单已满，已关闭全部观众记忆；该观众记录已删除');}this.optOut.add(key);await this.save();}
 async configure(input){if(Object.keys(input).some(k=>!['enabled','retentionDays'].includes(k)))throw Error('未知记忆设置');if(input.enabled!==undefined&&typeof input.enabled!=='boolean')throw Error('记忆开关无效');if(input.retentionDays!==undefined&&![30,90,180].includes(input.retentionDays))throw Error('记忆保留时间需为30、90或180天');Object.assign(this,input);await this.save();return this.view();}
 view(){this.prune();return {enabled:this.enabled,retentionDays:this.retentionDays,viewers:this.viewers.size,optOut:this.optOut.size,error:this.error};}
 list(){this.prune();return [...this.viewers].reverse().slice(0,100).map(([key,v])=>({key,name:this.safety?.cleanName(v.name)||v.name,visits:v.visits,lastSeen:v.lastSeen}));}
}
