// A bounded, scene-only text preview; audio remains the single playback owner.
export function programBubble(data,now=Date.now()){
 if(data.config?.sceneTheme!=='program'||data.state?.broadcastMode==='lounge'||!data.state?.running)return null;
 const rows=data.utterances||[],playback=data.playback;
 if(playback?.text&&playback.until>now)return {id:playback.id,text:playback.text,phase:'speaking'};
 if(data.program?.current)return null;
 const eligible=rows.filter(x=>['comment','superchat','gift'].includes(x.kind)&&!x.deliveryFailed&&now-Date.parse(x.at)<45000);
 const waiting=eligible.filter(x=>!x.spokenAt).sort((a,b)=>(b.priority||0)-(a.priority||0)||a.id-b.id)[0];
 if(waiting)return {id:waiting.id,text:waiting.text,phase:'preparing'};
 const last=eligible.filter(x=>x.spokenAt&&now-x.spokenAt<1400).sort((a,b)=>b.spokenAt-a.spokenAt)[0];
 return last?{id:last.id,text:last.text,phase:'finished'}:null;
}
export function renderProgramBubble(box,data){
 const panel=box.querySelector('.program-dialogue'),line=panel?.querySelector('#program-line');if(!panel||!line)return;
 const bubble=programBubble(data);panel.hidden=!bubble;panel.dataset.bubble=Boolean(bubble)?bubble.phase:'hidden';
 if(!bubble){if(line.textContent)line.textContent='';return;}
 panel.setAttribute('aria-label','主播聊天气泡');if(line.textContent!==bubble.text)line.textContent=bubble.text;
 const speaker=panel.querySelector('#program-speaker');if(speaker)speaker.textContent=data.config.characterName||'大肥鱼';
}
