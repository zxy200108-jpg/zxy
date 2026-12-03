export function programHeart(data,now=Date.now()){
 if(data.config?.sceneTheme!=='program'||data.state?.broadcastMode==='lounge')return null;
 if(data.program?.heartEffect?.remaining>0)return {...data.program.heartEffect,key:'gift:'+data.program.heartEffect.id};
 const last=data.program?.lastHeartEffect,item=(data.utterances||[]).find(x=>x.id===data.playback?.id);
 if(data.playback?.until>now&&item?.kind==='gift'&&item.eventIds?.some(id=>[...(data.program?.heartEventIds||[]),...(last?.eventIds||[])].includes(id)))return {...(last||{}),id:item.id,key:'speech:'+item.id};
 return null;
}
