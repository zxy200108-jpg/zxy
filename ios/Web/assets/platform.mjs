export const protocolNames={auto:'自动识别',chat:'OpenAI 兼容 · Chat Completions',responses:'OpenAI Responses',anthropic:'Anthropic Messages',h3:'H3 兼容 · 视频',gemini:'Google Gemini'};
export function connection(address,key,choice='auto'){
  const u=new URL(address.trim());
  if((u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))||u.username||u.password||u.hash||u.search)throw Error('请填写 HTTPS 接口地址，或本机 HTTP 地址');
  const path=u.pathname.replace(/\/+$/,'');
  let protocol=choice;
  if(choice==='auto'){
    if(/\/api\/h3(?:\/|$)/.test(path))protocol='h3';
    else if(u.hostname==='api.anthropic.com'||/\/(anthropic|messages)(\/|$)/.test(path))protocol='anthropic';
    else if(/\/responses$/.test(path)||u.hostname==='api.openai.com'&&!path.endsWith('/chat/completions'))protocol='responses';
    else if(u.hostname==='generativelanguage.googleapis.com'||path.includes('/v1beta'))protocol='gemini';
    else protocol='chat';
  }
  let root=path.replace(/\/(chat\/completions|responses|messages|models|images\/generations|audio\/speech|videos|v2\/video_generation)$/,'');
  if(protocol==='h3'){if(!root)root='/api/h3';}
  else if(protocol==='gemini'){if(!root)root='/v1beta';}
  else if(!root)root=u.hostname==='byy.jj.link'?'/api/openai/v1':'/v1';
  return {base:u.origin+root,key:key.trim(),protocol};
}

export function routeForModel(target,kind){
  if(kind==='unknown')throw Error('请先指定模型用途');
  if(target.protocol==='h3'&&kind!=='video'){
    if(!/\/api\/h3$/.test(target.base))throw Error('此 H3 地址仅用于视频。请填写平台的 OpenAI 兼容地址来接入其他模型。');
    return {...target,base:target.base.replace(/\/api\/h3$/,'/api/openai/v1'),protocol:'chat'};
  }
  if(target.protocol==='anthropic'&&kind!=='text')throw Error('Anthropic Messages 用于文本。图片和视频请使用平台的对应地址。');
  if(target.protocol==='gemini'&&kind!=='text')throw Error('请使用平台的图片或视频接口地址接入该模型。');
  return target;
}
function guess(m,id){
 const source=JSON.stringify([m?.output_modalities,m?.input_modalities,m?.architecture?.output_modalities,m?.architecture?.input_modalities,m?.modality,m?.media_type,m?.model_type,m?.kind,m?.capability,m?.category,m?.task_type,m?.type].filter(Boolean)).toLowerCase();
 const name=String(id||'').split(/(?:\s+·\s+|\s+\|\s+|\s+—\s+|[（(])/)[0].toLowerCase(),all=source+' '+name;
 if(/video|视频|sora|veo|seedance|kling|vidu|hunyuan.?video|cogvideo|runway|hailuo|pika|luma|minimax-h3|h3[-_ ]?video|t2v|i2v|v2v|text.?to.?video|image.?to.?video/.test(all))return 'video';
 if(/audio|speech|tts|asr|transcri|whisper|music|音频|语音|cosyvoice|fish.?speech|qwen.?audio/.test(all))return 'audio';
 if(/image|img-?\d|jimeng|即梦|图片|vision|seedream|dall.?e|flux|imagen|nano.?banana|recraft|midjourney|ideogram|kolors|stable.?diffusion|qwen.?image|z.?image|text.?to.?image/.test(all))return 'image';
 if(/text|chat|language|claude|deepseek|gpt|qwen|llama|gemini|command-r|mistral|yi-|glm-|ernie|doubao|minimax|abab|kimi|moonshot|stepfun|step-|hunyuan|baichuan|internlm|jamba|mixtral|gemma|phi-|aya|chatglm|solar|falcon|granite|grok|codestral|devstral|sonar|cohere|mimo|nova|titan|o[134](?:-|$)/.test(all))return 'text';
 return 'unknown';
}
function modalities(m){const raw=[m?.input_modalities,m?.output_modalities,m?.architecture?.input_modalities,m?.architecture?.output_modalities,m?.modality,m?.modalities].flat(Infinity).filter(Boolean).map(x=>String(x).toLowerCase());const joined=raw.join(' '),out=[];for(const [k,re] of [['text',/text|文本/],['image',/image|vision|图片|图像/],['video',/video|视频/],['audio',/audio|speech|音频|语音/]])if(re.test(joined))out.push(k);return [...new Set(out)];}
function priceInfo(m){for(const v of [m?.pricing,m?.price,m?.cost,m?.input_price,m?.prompt_price,m?.input_cost,m?.output_price,m?.completion_price,m?.output_cost])if(v!=null&&v!==''&&!(typeof v==='object'&&Object.keys(v).length===0)){try{return typeof v==='string'?v:JSON.stringify(v)}catch{return String(v)}}return '';}
function tag(m,id){const output=modalities({output_modalities:m?.output_modalities||m?.architecture?.output_modalities||m?.output_modality});if(output.includes('video'))return 'video';if(output.includes('image'))return 'image';if(output.includes('audio'))return 'audio';if(output.includes('text'))return 'text';const known=modalities(m);if(known.includes('video'))return 'video';if(known.includes('audio')&&!known.includes('text'))return 'audio';if(known.includes('image')&&!known.includes('text'))return 'image';return guess(m,id);}

export async function request(c,path,body,signal){
  const headers={'Content-Type':'application/json'};
  if(c.protocol==='anthropic'){headers['anthropic-version']='2023-06-01';headers['x-api-key']=c.key;headers['anthropic-dangerous-direct-browser-access']='true';}
  else if(c.protocol==='gemini')headers['x-goog-api-key']=c.key;
  else if(c.key)headers.Authorization='Bearer '+c.key;
  const response=await fetch(c.base+path,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,redirect:'error',signal:signal||AbortSignal.timeout(180000)});
  if(!response.ok)throw Error('HTTP '+response.status+' '+(await response.text()).slice(0,240).split(c.key||'\u0000').join('***'));
  return response;
}
export async function discover(c){
  const source=c.protocol==='h3'?{...c,base:c.base.replace(/\/api\/h3$/,'/api/open/v1')}:c;
  const models=new Map(),seenPages=new Set();let page='/models';
  do{
    if(seenPages.has(page)||seenPages.size>=1000)break;seenPages.add(page);
    const data=await (await request(source,page)).json();
    const rows=data.models||data.data?.models||data.data||data;
    if(!Array.isArray(rows))throw Error('平台未返回模型列表，请手动填写模型 ID');
    for(const m of rows){const id=String(m.id||m.key||m.model_key||m.name||m).replace(/^models\//,'');models.set(id,{id,kind:tag(m,id),modalities:modalities(m),price:priceInfo(m)});}
    const next=data.nextPageToken?'/models?pageToken='+encodeURIComponent(data.nextPageToken):data.has_more&&data.last_id?'/models?after_id='+encodeURIComponent(data.last_id):'';
    if(next===page)break;page=next;
  }while(page&&models.size<10000&&seenPages.size<1000);
  return [...models.values()];
}
export async function textCall(c,model,messages,signal){
  const system=messages.filter(m=>m.role==='system').map(m=>m.content).join('\n');
  const turns=messages.filter(m=>m.role!=='system');
  let path,body,read;
  if(c.protocol==='anthropic'){path='/messages';body={model,max_tokens:8192,messages:turns,...system?{system}:{}};read=d=>d.content?.map(x=>x.text||'').join('');}
  else if(c.protocol==='responses'){path='/responses';body={model,input:turns,...system?{instructions:system}:{}};read=d=>d.output_text||d.output?.flatMap(x=>x.content||[]).map(x=>x.text||'').join('');}
  else if(c.protocol==='gemini'){path='/models/'+encodeURIComponent(model)+':generateContent';body={contents:turns.map(m=>({role:m.role==='assistant'?'model':'user',parts:[{text:m.content}]})),...system?{systemInstruction:{parts:[{text:system}]}}:{}};read=d=>d.candidates?.[0]?.content?.parts?.map(x=>x.text||'').join('');}
  else {path='/chat/completions';body={model,messages};read=d=>d.choices?.[0]?.message?.content;}
  const answer=read(await (await request(c,path,body,signal)).json());if(!answer)throw Error('未收到文本结果');return answer;
}
export async function h3Create(c,model,prompt,params={},refs=[]){
 const content=[{type:'text',text:prompt},...refs];
 const d=await (await request(c,'/v2/video_generation',{model,content,...params})).json();
 if(!d.task_id)throw Error('H3 没有返回任务 ID');return d.task_id;
}
export async function h3Poll(c,id,signal){
 for(let i=0;i<300;i++){await new Promise(r=>setTimeout(r,i<6?5000:10000));const {task}=await (await request(c,'/v2/query/video_generation/'+encodeURIComponent(id),undefined,signal)).json();
 if(task?.status==='succeeded'&&task.content?.url)return task.content.url;
 if(['failed','cancelled','canceled','expired'].includes(task?.status))throw Error(task.error?.message||task.status);}
 throw Error('任务仍在处理：'+id);
}
export async function probe(c,id,kind){
 if(kind==='text'){return '文本生成通过：'+(await textCall(c,id,[{role:'user',content:'Reply OK.'}])).slice(0,80);}
 if(c.protocol==='gemini')throw Error('此测试仅支持 Gemini 文本。');
 if(c.protocol==='h3'){const task=await h3Create(c,id,'A still landscape');return '视频提交通过，任务 '+task+'；尚未验证成片';}
 let path,body;
 if(kind==='video'){path='/videos';body={model:id,prompt:'A still landscape'};}
 else if(kind==='image'){path='/images/generations';body={model:id,prompt:'A blue circle',n:1};}
 else if(kind==='audio'){path='/audio/speech';body={model:id,input:'Hello',voice:'alloy'};}
 else throw Error('请先选择模型用途');
 const response=await request(c,path,body);
 if(kind==='audio'){if(!/^audio\//i.test(response.headers.get('content-type')||'')||!(await response.blob()).size)throw Error('未返回音频');return '语音接口返回了音频';}
 const data=await response.json();
 if(kind==='image'&&(data.data?.[0]?.url||data.data?.[0]?.b64_json))return '生成图片通过';
 if(kind==='video'&&(data.id||data.task_id))return '视频提交通过，任务 '+(data.id||data.task_id)+'；尚未验证成片';
 throw Error('返回格式与所选用途不符');
}
export function h3References(images=[],videos=[],audios=[],frames=false){
 const refs=[];
 for(const [type,items] of [['image',images],['video',videos],['audio',audios]])for(const [index,raw] of items.entries()){
 const url=typeof raw==='string'?raw:raw?.url;if(!/^https:\/\//i.test(url||''))throw Error('H3 参考素材需要公网 HTTPS 地址');
 const role=frames&&type==='image'?(index?'last_frame':'first_frame'):'reference_'+type;
 refs.push(type==='video'?{type:'video_url',url,role}:{type:type+'_url',[type+'_url']:{url},role});
 }return refs;
}
export async function h3Status(c,id,signal){
 const {task}=await (await request(c,'/v2/query/video_generation/'+encodeURIComponent(id),undefined,signal)).json();
 if(!task?.status)throw Error('H3 返回的任务缺少状态');
 if(task.status==='succeeded'&&task.content?.url)return {status:'completed',result:{url:task.content.url,mimeType:'video/mp4'}};
 if(['failed','expired','canceled','cancelled'].includes(task.status))return {status:'failed',error:task.error?.message||task.status};
 return {status:'processing'};
}
