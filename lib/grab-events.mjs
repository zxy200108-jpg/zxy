import {randomUUID} from 'node:crypto';
const object=v=>{if(typeof v==='string'){if(v.length>2*1024*1024)throw Error('消息过大');return JSON.parse(v);}return v;};
export function loopbackWebSocket(value='ws://127.0.0.1:8888'){
 const u=new URL(value);if(!['ws:','wss:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.username||u.password||u.hash)throw Error('弹幕服务必须是本机WebSocket地址');return u.href;
}
export function safeJsonNumbers(text){return String(text).replace(/("(?:MsgId|MessageId|GiftId|GroupId|RoomId|WebRoomId|Id|UserId|ShortId)"\s*:\s*)(\d{16,})(?=\s*[,}])/g,'$1"$2"');}
export function grabEvent(packet){
 const p=object(typeof packet==='string'?safeJsonNumbers(packet):packet);if(!p||typeof p!=='object')throw Error('弹幕消息格式无效');const d=object(typeof p.Data==='string'?safeJsonNumbers(p.Data):p.Data??p.data??{}),type=Number(p.Type??p.type);
 if(!d||typeof d!=='object')throw Error('弹幕消息正文无效');const kind=({1:'comment',2:'like',3:'enter',4:'follow',5:'gift',6:'room_stats',7:'member',8:'share',9:'live_end'})[type];if(!kind)return null;if(type===7&&![1,2].includes(Number(d.Type)))return null;
 const user=d.User||{},id=String(d.MsgId??d.MessageId??'');if(id&&/^\d+$/.test(id)&&!Number.isSafeInteger(Number(id))&&typeof d.MsgId==='number')throw Error('弹幕ID精度丢失');
 const e={type:kind,id:id&&id!=='0'?id:'grab-'+randomUUID(),room:String(d.RoomId||''),webRoomId:String(d.WebRoomId||''),name:String(user.Nickname||d.username||'观众'),userId:String(user.Id||user.UserId||''),timestamp:0,processName:String(p.ProcessName||'').slice(0,80),owner:{userId:String(d.Owner?.UserId||''),secUid:String(d.Owner?.SecUid||'')},rolesKnown:typeof user.IsAdmin==='boolean'||typeof user.IsAnchor==='boolean',isAdmin:user.IsAdmin===true,isAnchor:user.IsAnchor===true,fanLevel:Math.max(0,Number(user.FansClub?.Level)||0),masked:d.IsAnonymous===true};
 if(kind==='room_stats'){for(const [to,from]of [['online','OnlineUserCount'],['totalViewers','TotalUserCount']])if(d[from]!==undefined){const n=Number(d[from]);if(Number.isSafeInteger(n)&&n>=0)e[to]=n;}}
 if(kind==='share')e.shareTarget=String(d.ShareType??'');if(kind==='live_end')e.reason='平台报告下播';if(kind==='member')e.memberAction=Number(d.Type)===1?'upgrade':'join';
 if(kind==='comment')e.text=String(d.Content||'');if(kind==='like')e.count=Number(d.Count||1);if(kind==='member')e.level=Number(d.Level||0);
 if(kind==='gift'){
  e.unitPrice=Number(d.DiamondCount)||0;e.currency='douyin_diamond';e.giftName=String(d.GiftName||'');e.giftId=String(d.GiftId||'');e.giftIconUrl=String(d.ImgUrl||'');e.groupId=String(d.GroupId||'');
  // GiftCount is a delta; RepeatCount is the cumulative combo total.
  e.combo=Boolean(d.Combo)&&Boolean(e.groupId&&e.groupId!=='0');e.repeatCount=Number(e.combo?d.RepeatCount??d.GiftCount??1:d.GiftCount??d.RepeatCount??1);
 }
 return e;
}
export function domEvent(text,{id=randomUUID(),room='',kind='',name='',giftName='',count=0,giftId='',userId=''}={}){
 const clean=v=>String(v||'').normalize('NFKC').replace(/[​-‏﻿]/g,'').trim(),t=clean(text);if(!t||t.length>300)return null;let m;
 const base={id,room,userId:String(userId||'')};const sender=clean(name);
 // A typed system notice may have a colon between its sender and its action.
 // Only typed/structured notices override normal comment parsing.
 if(kind==='gift'){
  const body=sender&&t.startsWith(sender)?t.slice(sender.length).replace(/^[\s:：]+/,''):t;
  const match=/^(?:送出了?|送给主播|赠送了?)\s*(.+?)(?:\s*[xX×]\s*(\d+))?$/.exec(body);
  const parsed=giftName?clean(giftName):match?match[1].trim():'';const quantity=Number(count||match?.[2]||1);
  if(sender&&parsed&&Number.isSafeInteger(quantity)&&quantity>0&&quantity<=10000)return {...base,type:'gift',name:sender,giftName:parsed,giftId:String(giftId||''),repeatCount:quantity,combo:false};
  if((m=/^(.{1,40}?)\s*[:：]?\s*(?:送出了?|送给主播|赠送了?)\s*(.+?)(?:\s*[xX×]\s*(\d+))?$/.exec(t)))return {...base,type:'gift',name:sender||m[1].trim().replace(/[:：]$/,''),giftName:parsed||m[2].trim(),giftId:String(giftId||''),repeatCount:Number(count||m[3]||1),combo:false};
  return null;
 }
 if((m=/^(.{1,40}?)[：:]\s*(.+)$/s.exec(t))){
  const who=sender||m[1].trim(),body=m[2].trim();
  if(kind==='like'&&/^为主播点赞了$/.test(body))return {...base,type:'like',name:who,count:Math.max(1,Number(count)||1)};
  return {...base,type:'comment',name:who,text:body};
 }
 if(kind==='comment'&&sender)return {...base,type:'comment',name:sender,text:t.startsWith(sender)?t.slice(sender.length).trim():t};
 if((m=/^(.{1,40}?)\s*(?:送出了?|送给主播|赠送了?)\s*(.+?)(?:\s*[xX×]\s*(\d+))?$/.exec(t)))return {...base,type:'gift',name:m[1].trim(),giftName:m[2].trim(),repeatCount:Number(m[3]||1),combo:false};
 if((m=/^(.{1,40}?)\s*[:：]?\s*(?:关注了主播|关注了你)$/.exec(t)))return {...base,type:'follow',name:m[1].trim()};
 if((m=/^(.{1,40}?)\s*[:：]?\s*(?:加入了?粉丝团)$/.exec(t)))return {...base,type:'member',name:m[1].trim()};
 if((m=/^(.{1,40}?)\s*[:：]?\s*(?:进入了?直播间|来了)$/.exec(t)))return {...base,type:'enter',name:m[1].trim()};
 if((m=/^(.{1,40}?)\s*[:：]?\s*为主播点赞了$/.exec(t)))return {...base,type:'like',name:m[1].trim(),count:Math.max(1,Number(count)||1)};
 return null;
}
