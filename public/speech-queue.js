export function speechLifetime(item){return item.kind==='welcome'?10000:item.kind==='idle'?15000:item.kind==='comment'?180000:item.priority>=3?180000:60000;}
export function collectSpeech(utterances,queue,seen,now=Date.now()){
 const next=[...queue];let expired=0;
 for(const item of utterances){if(seen.has(item.id))continue;if(item.spokenAt){seen.add(item.id);continue;}seen.add(item.id);if(now-Date.parse(item.at)<speechLifetime(item))next.push(item);else expired++;}
 const live=next.filter(item=>{const valid=now-Date.parse(item.at)<speechLifetime(item);if(!valid)expired++;return valid;}).sort((a,b)=>b.priority-a.priority||a.id-b.id);
 // 有界积压公开计数，不再只留下12条却不显示原因。
 return {queue:live.slice(0,64),expired,overflow:Math.max(0,live.length-64)};
}
export function speechSettingsKey(state){
 const c=state?.config||{},v=state?.system?.voice?.cloud||{};
 return JSON.stringify([c.voiceName,c.speechRate,c.voicePitch,...['provider','authMode','speaker','resourceId','speechRate','pitch','style','emotionMode','emotionScale','fallback','gptSovitsUrl','gptSovitsRefAudioPath','gptSovitsPromptText','gptSovitsPromptLang','gptSovitsTextLang','gptSovitsSpeed','gptSovitsTemperature','gptSovitsTopK','gptSovitsTopP','gptSovitsRepetitionPenalty','gptSovitsFragmentInterval','gptSovitsSplit','gptSovitsFallback'].map(k=>v[k])]);
}

export function canRetrySpeech(item,error){return ["gift","comment","superchat"].includes(item.kind)&&Number(item.speechRetries||0)<2&&error?.name!=="NotAllowedError"&&!/屏蔽|拦截|过期|播放权/.test(String(error?.message||""));}
