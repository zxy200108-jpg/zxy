import {createHash} from 'node:crypto';
import {giftMatches,giftNameKey} from './gift-identity.mjs';
export const GIFT_MAP=Object.freeze({heart:['爱心','小心心'],beer:['大啤酒','啤酒'],candy:['棒棒糖'],sunglasses:['你最好看','真好看']});
export function roomNumber(value){
 if(typeof value!=='string')throw new Error('请填写直播间链接或直播间号');
 const t=value.normalize('NFKC').trim();if(/^\d{1,20}$/.test(t))return t;
 const found=t.match(/https?:\/\/[^\s\[\]\(\)<>"'，。；、【】《》（）]+/i);
 const candidate=(found?found[0]:t).replace(/[)\]}!！?？]+$/,'');
 let u;try{u=new URL(/^https?:/i.test(candidate)?candidate:'https://'+candidate);}catch{throw new Error('未识别到抖音直播链接，可粘贴完整分享文字或数字直播间号');}
 if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.port)throw new Error('直播间链接格式不正确');
 if(u.hostname==='live.douyin.com'){
  if(/^\/\d{1,20}\/?$/.test(u.pathname))return u.pathname.split('/')[1];
  const rid=u.searchParams.get('web_rid');if(rid&&/^\d{1,20}$/.test(rid))return rid;
 }
 const short=u.hostname==='v.douyin.com'&&/^\/[a-zA-Z0-9_-]+\/?$/.test(u.pathname);
 const reflow=['webcast.amemv.com','webcast.iesdouyin.com','live.douyin.com'].includes(u.hostname)&&/^\/[^?#]*(?:reflow|webcast|room)\//.test(u.pathname);
 if(short||reflow){u.protocol='https:';u.hash='';return u.href;}
 if(['www.douyin.com','www.iesdouyin.com'].includes(u.hostname)&&u.pathname.startsWith('/user/'))throw new Error('这是个人主页链接，请复制直播间的分享链接');
 throw new Error('未识别到直播间：支持数字房间号、live.douyin.com 链接或 v.douyin.com 手机分享短链');
}
export function validateGiftMap(input=GIFT_MAP){
 const out={};for(const key of Object.keys(GIFT_MAP)){const list=input[key];if(!Array.isArray(list)||list.length>20||!list.every(x=>typeof x==='string'&&x.trim().length>0&&x.trim().length<=32))throw new Error('礼物映射格式无效');out[key]=[...new Set(list.map(x=>x.trim()))];}
 const all=Object.values(out).flat();if(new Set(all).size!==all.length)throw new Error('同一个礼物只能映射一个技能');return out;
}
const txt=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
function officialGiftIcon(value){if(typeof value!=='string'||value.length>1000)return '';try{const url=new URL(value);return url.protocol==='https:'&&(url.hostname==='douyinpic.com'||url.hostname.endsWith('.douyinpic.com'))?url.href:'';}catch{return '';}}
export class DouyinEvents{
 constructor(saved={},now=()=>Date.now()){this.now=now;this.seen=new Map(saved.seen||[]);this.combos=new Map(saved.combos||[]);this.prune();}
 prune(){const limit=this.now()-86400000;for(const[k,t]of this.seen)if(t<limit)this.seen.delete(k);for(const[k,v]of this.combos)if(v.at<limit)this.combos.delete(k);while(this.seen.size>4000)this.seen.delete(this.seen.keys().next().value);while(this.combos.size>2000)this.combos.delete(this.combos.keys().next().value);}
 normalize(raw,map=GIFT_MAP,source='douyin'){
  if(!raw||!['comment','like','gift','enter','follow','member','superchat','room_stats','share','live_end'].includes(raw.type))throw new Error('事件类型无效');
  const room=txt(String(raw.room||''),32),uid=txt(String(raw.userId||''),80),name=txt(raw.name,24)||'路过的朋友',content=txt(raw.text,160),giftId=txt(String(raw.giftId||''),32),giftName=txt(raw.giftName,32)||(giftId?'礼物 #'+giftId:''),group=txt(String(raw.groupId||''),80),id=txt(String(raw.id||''),128);
  if(!id||id==='0')throw new Error('消息缺少稳定 ID');const suffix=raw.type==='gift'&&raw.combo?':combo:'+group+':'+String(raw.repeatCount??1):'';const key=source+':'+room+':'+raw.type+':'+id+suffix;if(this.seen.has(key))return null;
  const e={type:raw.type,id:'dy-'+createHash('sha256').update(key).digest('hex').slice(0,40),source,name,userId:uid,room,roomSessionId:room,webRoomId:txt(String(raw.webRoomId||''),80),schemaVersion:2,receivedAt:this.now(),rolesKnown:raw.rolesKnown===true,isAdmin:raw.isAdmin===true,isAnchor:raw.isAnchor===true,masked:raw.masked===true,fanLevel:Math.min(100,Math.max(0,Number(raw.fanLevel)||0)),owner:{userId:txt(String(raw.owner?.userId||''),80),secUid:txt(String(raw.owner?.secUid||''),160)},memberAction:raw.memberAction==='upgrade'?'upgrade':'join'};let pendingCombo;
  if(raw.type==='room_stats'){for(const field of ['online','totalViewers'])if(raw[field]!==undefined){if(!Number.isSafeInteger(raw[field])||raw[field]<0)throw Error('房间统计无效');e[field]=raw[field];}}
  if(raw.type==='share')e.shareTarget=txt(String(raw.shareTarget||''),40);if(raw.type==='live_end')e.reason='平台报告下播';
  if(raw.type==='comment'||raw.type==='superchat'){if(!content)throw new Error(raw.type==='superchat'?'醒目留言为空':'弹幕为空');e.text=content;}
  if(raw.type==='member'){e.level=Math.min(100,Math.max(0,Number(raw.level)||0));}
  if(raw.type==='superchat'){const amount=Number(raw.amount||0);if(!Number.isFinite(amount)||amount<0||amount>1000000)throw new Error('醒目留言金额无效');e.amount=amount;}
  if(raw.type==='like'){if(!Number.isSafeInteger(raw.count)||raw.count<1||raw.count>10000)throw new Error('点赞数量无效');e.count=raw.count;}
  if(raw.type==='gift'){
   if(!giftName)throw new Error('礼物缺少名称与ID');const count=Number(raw.repeatCount??raw.count??1);if(!Number.isSafeInteger(count)||count<1||count>10000)throw new Error('礼物数量无效');
   if(Number.isFinite(raw.unitPrice)&&raw.unitPrice>=0){e.unitPrice=raw.unitPrice;e.currency=txt(raw.currency,32);}e.gift=Object.entries(map).find(([,a])=>a.some(binding=>giftMatches(binding,{giftName,giftId})))?.[0]||'thanks';e.giftName=raw.giftName?giftNameKey(giftName):giftName;e.giftId=giftId;e.count=count;e.triggerSkill=true;const icon=officialGiftIcon(raw.giftIconUrl);if(icon)e.giftIconUrl=icon;
   if(raw.combo&&group&&group!=='0'){const ck=[source,room,uid,giftId||giftName,group].join(':');const before=this.combos.get(ck)?.count||0;e.count=Math.max(0,count-before);e.triggerSkill=before===0;pendingCombo=[ck,{count:Math.max(before,count),at:this.now()}];}
   else if(raw.combo){
    // Some real gifts omit group_id. Treat repeated IDs as a series, not an error.
    const ck=[source,room,uid,giftId||giftName,'message',id].join(':'),before=this.combos.get(ck)?.count||0;
    e.count=Math.max(0,count-before);e.triggerSkill=before===0;pendingCombo=[ck,{count:Math.max(before,count),at:this.now()}];e.comboGroupMissing=true;
   }
  }
  this.seen.set(key,this.now());if(pendingCombo)this.combos.set(...pendingCombo);this.prune();return e.count===0?null:e;
 }
 serialize(){this.prune();return {seen:[...this.seen],combos:[...this.combos]};}
}
