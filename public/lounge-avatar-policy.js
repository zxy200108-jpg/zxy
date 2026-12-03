export const PRESETS=[
 {key:'normal',label:'自然待机',expressions:[]},
 {key:'love',label:'爱心眼',expressions:['爱心眼','冒爱心','脸红']},
 {key:'happy',label:'开心兴奋',expressions:['开心兴奋','情绪花花']},
 {key:'cat',label:'猫猫手',expressions:['喵喵手','猫猫贴纸','调皮']},
 {key:'hammer',label:'重锤出击',motion:'Hammer',expressions:['生气']},
 {key:'ketchup',label:'挤番茄酱',motion:'Ketchup',expressions:['蛋包饭','挤番茄酱']}
];
export function avatarCatalog(model,catalog){
 return [...PRESETS.map(x=>({...x,id:'preset:'+x.key,kind:'preset'})),
 ...(model.FileReferences.Expressions||[]).map(x=>({id:'expression:'+x.Name,key:x.Name,label:x.Name,kind:'expression',...(x.Name==='手机换色'?{motion:'OpenCase'}:{}),expressions:[...new Set([...(x.Name==='挤番茄酱'?['蛋包饭']:x.Name==='魔爪换色'?['桌面粉魔爪']:[]),x.Name])]})),
 ...Object.keys(model.FileReferences.Motions||{}).map(key=>({id:'motion:'+key,key,label:catalog.motions?.find(x=>x.key===key)?.label||key,kind:'motion',motion:key,expressions:key==='Ketchup'?['蛋包饭','挤番茄酱']:key==='SprayWater'?['头顶鲸']:key.startsWith('Selfie')?[]:[]}))];
}
export function avatarCommand(text,items){
 const m=String(text||'').trim().match(/^(?:表情|动作|装扮)\s*[:：]?\s*(.{1,50})$/u);if(!m)return null;
 return items.find(x=>x.label===m[1].trim()||x.key===m[1].trim()||x.id===m[1].trim())||null;
}
export function chooseAvatar(data,items){
 const s=data.state,a=data.loungeAvatar,c=data.config||{},normal=items[0];
 if(a?.cue)return {...a.cue,token:'cue:'+a.cue.id};
 const preset=key=>({...items.find(x=>x.id==='preset:'+key),token:'state:'+key});
 const replyEmotion=data.playback?.text?data.playback.emotion:null,mapped=replyEmotion&&data.system?.avatarExpressions?.mapping?.lounge?.replies?.[replyEmotion];if(mapped){const id=mapped==='none'?'preset:normal':mapped,item=items.find(x=>x.id===id);if(item)return {...item,token:'mapped:'+id};}
 if(s.mode==='stunned')return preset('hammer');
 if(s.gesture?.type==='heart'||data.playback?.emotion==='love')return preset('love');
 if(data.playback?.text){const e=data.playback.emotion;return preset(e==='angry'?'hammer':e==='excited'?'happy':'normal');}
 if(c.loungeAvatarAuto!==false&&s.running){const n=Math.floor(s.elapsed/24),slot=s.elapsed%24;if(slot<10&&n>0)return {...items[(n-1)%items.length],token:'auto:'+n};}
 return {...normal,token:'normal'};
}
