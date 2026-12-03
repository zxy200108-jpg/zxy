export function subtitleTimeline(text,words=[]){
 const chars=Array.from(text),points=[];let cursor=0,previous=0;
 for(const w of words.slice(0,1200)){if(typeof w.word!=='string'||!Number.isFinite(w.start)||!Number.isFinite(w.end)||w.start<previous||w.end<w.start||w.end>120)continue;const part=Array.from(w.word);if(!part.length)continue;let i=-1;for(let k=cursor;k<Math.min(chars.length,cursor+12);k++)if(chars[k]===part[0]){i=k;break;}if(i<0)continue;points.push({chars:i,atMs:Math.round(w.start*1000)});cursor=Math.min(chars.length,i+part.length);for(let c=i+1;c<=cursor;c++)points.push({chars:c,atMs:Math.round((w.start+(w.end-w.start)*(c-i)/Math.max(1,cursor-i))*1000)});previous=w.end;}return points;
}
export function normalizeTimeline(text,points){if(!Array.isArray(points)||points.length>2400)return [];let at=-1,n=-1;const length=Array.from(text||'').length,out=[];for(const p of points){if(!Number.isInteger(p.chars)||p.chars<n||p.chars>length||!Number.isFinite(p.atMs)||p.atMs<at||p.atMs<0||p.atMs>120000)continue;out.push({chars:p.chars,atMs:p.atMs});at=p.atMs;n=p.chars;}return out;}
export function spokenChars(points,milliseconds){let n=0;for(const p of points||[]){if(p.atMs>milliseconds)break;n=p.chars;}return n;}

export function setSubtitleText(el,text){if(el&&el.textContent!==text)el.textContent=text;}
export function installWordSubtitles(){
 if(typeof document==='undefined')return {update(){},destroy(){}};
 const css=document.createElement('link');css.rel='stylesheet';css.href='/word-subtitles.css?v=20261111-programfix1';document.head.append(css);
 let state=null,frameId=0,current=null,disposed=false;
 const targets=new Map();
 function clear(){for(const [el]of targets){if(el.querySelector('.subtitle-char'))el.textContent=el.textContent;el.classList.remove('word-subtitle-active');delete el.dataset.wordSubtitle;el.removeAttribute('aria-label');}targets.clear();current=null;}
 function target(data){if(data.config?.sceneTheme==='program'&&data.state?.broadcastMode!=='lounge')return document.getElementById('program-line');if(data.config?.sceneTheme==='snack'&&data.state?.broadcastMode!=='lounge')return document.getElementById('snack-dialogue');return document.getElementById('scene-subtitle');}
 function paint(){
  frameId=0;if(disposed||document.hidden)return;
  const p=state?.playback,el=state&&target(state);
  if(!el||!state.state?.running||!p?.text||!p.timeline?.length||p.until<=Date.now()||el.textContent!==p.text){clear();return;}
  if(current!==el){clear();current=el;}
  let row=targets.get(el);
  if(!row||row.id!==p.id||row.text!==p.text||!el.querySelector('.subtitle-char')){
   const chars=Array.from(p.text),fragment=document.createDocumentFragment(),nodes=[];
   for(const char of chars){const span=document.createElement('span');span.className='subtitle-char';span.textContent=char;nodes.push(span);fragment.append(span);}
   el.replaceChildren(fragment);el.classList.add('word-subtitle-active');el.setAttribute('aria-label',p.text);row={id:p.id,text:p.text,nodes,read:-1};targets.set(el,row);
  }
  const clock=globalThis.__fishSpeechClock,ms=clock?.id===p.id?clock.audio.currentTime*1000:Date.now()-p.startedAt,n=Math.min(row.nodes.length,spokenChars(p.timeline,Math.max(0,ms)));
  if(row.read!==n){for(let i=0;i<row.nodes.length;i++){const mode=i<n?'read':i===n?'current':'pending';if(row.nodes[i].dataset.phase!==mode)row.nodes[i].dataset.phase=mode;}row.read=n;el.dataset.wordSubtitle=p.id+':'+n;}
  frameId=requestAnimationFrame(paint);
 }
 function update(data){state=data;if(!frameId&&!disposed&&!document.hidden)paint();}
 const visibility=()=>{if(document.hidden){cancelAnimationFrame(frameId);frameId=0;}else if(state)update(state);};document.addEventListener('visibilitychange',visibility);
 const destroy=()=>{disposed=true;cancelAnimationFrame(frameId);document.removeEventListener('visibilitychange',visibility);clear();};window.addEventListener('pagehide',destroy,{once:true});
 return {update,destroy};
}
