import {quickSetup} from "./quick.mjs";
import {getModelAnnotation,readModelCatalog,setModelAnnotation} from "./model-notes.mjs";
const services = {
  text: ['文本', '/chat/completions'],
  image: ['生图', '/images/generations'],
  storyboard_image: ['分镜图', '/images/generations'],
  video: ['视频', '/videos', '/videos/{taskId}'],
  tts: ['语音', '/audio/speech'],
};

function element(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  Object.assign(node, attrs);
  return node;
}

function advanced(configs, client, onChanged) {
  const dialog = element('dialog', '', { className: 'douju-custom-api' });
  const style = element('style', '.douju-custom-api{width:min(540px,90vw);padding:24px;border:1px solid #555;border-radius:12px;background:#242220;color:#eee;color-scheme:dark;font:14px system-ui}.douju-custom-api::backdrop{background:#0009}.douju-custom-api label{display:grid;gap:5px;margin:10px 0}.douju-custom-api input,.douju-custom-api select,.douju-custom-api button{padding:8px;border:1px solid #666;border-radius:5px;background:#161616;color:#eee}.douju-custom-api footer{display:flex;justify-content:flex-end;gap:8px}.douju-custom-api p{min-height:20px}');
  const form = element('form', '');
  function field(label, tag = 'input', attrs = {}) {
    const wrap = element('label', label);
    const control = element(tag, '', attrs);
    wrap.append(control);
    form.append(wrap);
    return control;
  }
  const edit = field('要编辑的配置', 'select');
  edit.add(new Option('新增平台', ''));
  for (const c of configs.filter(c => c.provider === 'openai' && services[c.service_type]))
    edit.add(new Option(c.name, String(c.id)));
  const name = field('配置名称', 'input', { required:true, placeholder:'例如：我的文本服务' });
  const service = field('服务类型', 'select');
  for (const [id,[label]] of Object.entries(services)) service.add(new Option(label,id));
  const base = field('Base URL', 'input', { required:true, type:'url', placeholder:'https://example.com/v1' });
  const key = field('API Key（编辑时留空保留原值）', 'input', { type:'password', autocomplete:'off' });
  const model = field('模型 ID', 'input', { required:true });
  const endpoint = field('生成路径', 'input', { required:true });
  const query = field('查询路径（异步视频可填）');
  const active = field('启用配置', 'input', { type:'checkbox', checked:true });
  const primary = field('设为该服务默认', 'input', { type:'checkbox' });
  active.onchange = () => { primary.disabled = !active.checked; if (!active.checked) primary.checked = false; };
  const status = element('p', '', { role:'status' });
  const save = element('button', '保存配置', { type:'submit' });
  const close = element('button', '关闭', { type:'button' });
  close.onclick = () => dialog.close();
  const footer = element('footer', '');
  footer.append(close,save);
  form.append(status,footer);

  function resetPaths() {
    const [,create,poll] = services[service.value];
    primary.checked = !configs.some(c => c.service_type === service.value && c.is_active);
    endpoint.value = create;
    query.value = poll || '';
  }
  service.onchange = resetPaths;
  edit.onchange = () => {
    const c = configs.find(c => String(c.id) === edit.value);
    service.disabled = !!c;
    service.value = c?.service_type || 'text';
    name.value = c?.name || '';
    base.value = c?.base_url || '';
    key.value = '';
    model.value = c?.default_model || c?.model?.[0] || '';
    resetPaths();
    active.checked = c ? !!c.is_active : true;
    primary.disabled = !active.checked;
    if (c) primary.checked = active.checked && !!c.is_default;
    if (c?.endpoint) endpoint.value = c.endpoint;
    if (c?.query_endpoint) query.value = c.query_endpoint;
  };
  resetPaths();
  form.onsubmit = async event => {
    event.preventDefault();
    const url = new URL(base.value.trim());
    const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash) {
      status.textContent = '请输入 HTTPS 地址，或本机 HTTP 地址。地址内请勿填写凭据、查询参数或片段。';
      return;
    }
    const validPath = value => /^\/(?![\/\\])/.test(value) && !value.includes('\\');
    if (!validPath(endpoint.value.trim()) || (query.value.trim() && !validPath(query.value.trim()))) {
      status.textContent = '生成和查询路径须以单个 / 开头。';
      return;
    }
    if (!name.value.trim() || !model.value.trim()) {
      status.textContent = '请填写配置名称和模型 ID。';
      return;
    }
    const previous = configs.find(c => String(c.id) === edit.value);
    const normalizeBase = value => String(value || '').trim().replace(/\/+$/, '');
    if ((previous?.has_api_key || previous?.api_key) && normalizeBase(previous.base_url) !== normalizeBase(base.value) && !key.value.trim()) {
      status.textContent = '更换平台地址时，请填写新平台的 API Key。';
      key.focus();
      return;
    }
    const payload = {
      name:name.value.trim(), service_type:service.value, provider:'openai',
      base_url:url.href.replace(/\/+$/, ''), model:[...new Set([...(Array.isArray(previous?.model) ? previous.model : []), model.value.trim()])],
      default_model:model.value.trim(), endpoint:endpoint.value.trim(),
      query_endpoint:query.value.trim(), is_default:active.checked && primary.checked, is_active:active.checked,
    };
    if (!edit.value || key.value.trim()) payload.api_key = key.value.trim();
    save.disabled = true;
    close.disabled = true;
    status.textContent = '正在保存…';
    try {
      if (edit.value) await client.update(Number(edit.value),payload);
      else await client.create(payload);
      dialog.close();
      onChanged();
    } catch (error) {
      status.textContent = error.message || '保存失败';
    } finally {
      save.disabled = close.disabled = false;
    }
  };
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(style,element('h2','自定义 API（OpenAI 兼容）'),form);
  document.body.append(dialog);
  dialog.showModal();
}


export function openCustomApi(configs, client, onChanged) {

 const remote=async(action,c,id,kind)=>{const r=await fetch('/api/v1/platform-tools',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,c,id,kind})});const d=await r.json();if(!r.ok||!d.success)throw Error(d.error?.message||'请求失败');return d.data};
 quickSetup(async(c,models)=>{
 const groups=new Map();
 for(const {id,kind,routeKind} of models){
   const actual=routeKind||kind;const types=actual==='image'?['image','storyboard_image']:[actual==='audio'?'tts':actual];
   for(const type of types){if(!groups.has(type))groups.set(type,[]);groups.get(type).push(id);}
 }
 for(const [type,ids] of groups){
 const list=await client.list();const sourceName=c.source+' · '+type;const previous=list.find(x=>x.provider==='openai'&&x.base_url===c.base&&x.service_type===type&&x.api_protocol===(type==='text'||c.protocol==='h3'?c.protocol:'openai')&&(x.name===sourceName||x.name===new URL(c.base).hostname+' · '+type));
 const endpoint=type==='text'?({chat:'/chat/completions',responses:'/responses',anthropic:'/messages',gemini:'/models'}[c.protocol]):({image:'/images/generations',storyboard_image:'/images/generations',video:c.protocol==='h3'?'/v2/video_generation':'/videos',tts:'/audio/speech'}[type]);
 const existingModels=Array.isArray(previous?.model)?previous.model:typeof previous?.model==='string'?(()=>{try{const v=JSON.parse(previous.model);return Array.isArray(v)?v:[v]}catch{return [previous.model]}})():[];const data={provider:'openai',api_protocol:type==='text'||c.protocol==='h3'?c.protocol:'openai',base_url:c.base,...(c.key?{api_key:c.key}:{}),service_type:type,name:sourceName,model:[...new Set([...existingModels,...ids])],default_model:previous?.default_model||ids[0],endpoint,query_endpoint:type==='video'?(c.protocol==='h3'?'/v2/query/video_generation/{taskId}':'/videos/{taskId}'):'',is_default:!!previous?.is_default,is_active:true};
 if(previous)await client.update(previous.id,data);else await client.create(data);}
 const migrated=models.filter(m=>m.previousRouteHint&&(m.previousRouteHint==='image'?'image':m.previousRouteHint==='audio'?'tts':m.previousRouteHint)!==(m.routeKind||m.kind));
 for(const m of migrated){const oldType=m.previousRouteHint==='audio'?'tts':m.previousRouteHint;const latest=await client.list();const old=latest.find(x=>x.provider==='openai'&&x.base_url===c.base&&x.service_type===oldType&&x.name===c.source+' · '+oldType);if(!old)continue;const oldModels=Array.isArray(old.model)?old.model:typeof old.model==='string'?(()=>{try{const v=JSON.parse(old.model);return Array.isArray(v)?v:[v]}catch{return [old.model]}})():[];if(!oldModels.includes(m.id))continue;const remaining=oldModels.filter(id=>id!==m.id);await client.update(old.id,{model:remaining,default_model:old.default_model===m.id?(remaining[0]||''):old.default_model,is_active:remaining.length?old.is_active:false,is_default:remaining.length?old.is_default:false});}
 await onChanged();
 },remote,()=>advanced(configs,client,onChanged));
}

export function modelCatalog(configs){
 const wrap=element('section','');wrap.style='padding:14px;border:1px solid #6665;border-radius:8px;background:#1b1a19;color:#eee';
 const title=element('h3','模型目录');title.style='margin:0 0 6px';wrap.append(title);
 const note=element('p','按密钥备注汇总已拉取和已保存模型。名称用途是辅助判断；模型备注保存在本机。价格仅显示接口明确返回的信息，没有时留空。');note.style='color:#aaa;margin:0 0 12px';wrap.append(note);
 const bar=element('div','');bar.style='display:flex;gap:10px;align-items:center;margin-bottom:12px';
 const filter=element('input','',{type:'search',placeholder:'搜索密钥名、模型名或备注'});filter.style='flex:1;padding:8px;background:#252323;color:#eee;border:1px solid #555;border-radius:5px';
 const count=element('span','');count.style='color:#aaa';bar.append(filter,count);wrap.append(bar);
 const table=element('table','');table.style='width:100%;border-collapse:collapse;font-size:13px';
 const thead=element('thead',''),tr=element('tr','');for(const label of ['密钥备注','模型 ID','识别用途/模态','已保存用途','个人备注','价格']){const th=element('th',label);th.style='text-align:left;padding:9px 7px;border-bottom:1px solid #555;color:#bbb';tr.append(th)}thead.append(tr);table.append(thead);
 const tbody=element('tbody','');table.append(tbody);wrap.append(table);
 const kinds={text:'文本',image:'图像',storyboard_image:'分镜图',video:'视频',tts:'语音',audio:'语音',unknown:'待确认'};
 const modalityNames={text:'文本',image:'图像',video:'视频',audio:'语音'};
 const entries=readModelCatalog(),index=new Map();
 const key=(source,id)=>source+'::'+id;
 for(const m of entries){const k=key(m.source,m.id),old=index.get(k);if(old){old.modalities=[...new Set([...(old.modalities||[]),...(m.modalities||[])])];old.price=old.price||m.price;old.note=old.note||m.note;}else index.set(k,{...m,savedTypes:[]});}
 for(const c of configs||[]){const suffix=/ · (?:text|image|storyboard_image|video|tts)$/.exec(String(c.name||'')),source=c.provider==='token01'?'token01':suffix?c.name.slice(0,suffix.index):String(c.name||c.base_url||'');const raw=Array.isArray(c.model)?c.model:typeof c.model==='string'?(()=>{try{const x=JSON.parse(c.model);return Array.isArray(x)?x:[x]}catch{return [c.model]}})():[];for(const m of new Set([...raw,c.default_model].filter(Boolean))){const id=typeof m==='string'?m:m?.id||m?.name;if(!id)continue;const k=key(source,id),row=index.get(k)||{source,base:c.base_url,id,kind:'unknown',autoKind:'unknown',modalities:[],price:'',note:'',savedTypes:[]};const label=kinds[c.service_type]||c.service_type;if(label&&!row.savedTypes.includes(label))row.savedTypes.push(label);index.set(k,row);}}
 const rows=[...index.values()].map(row=>{const a=getModelAnnotation(row.source,row.id);return {...row,kind:a.kind||row.kind||row.autoKind||'unknown',note:a.note||row.note||'',routeHint:a.routeHint||''}}).sort((a,b)=>a.source.localeCompare(b.source)||a.id.localeCompare(b.id));
 function render(){tbody.replaceChildren();const q=filter.value.trim().toLowerCase(),visible=rows.filter(x=>(x.source+' '+x.id+' '+(kinds[x.kind]||x.kind)+' '+(x.savedTypes||[]).join(' ')+' '+x.note+' '+x.price).toLowerCase().includes(q));count.textContent=visible.length+' 个模型';for(const row of visible){const tr=element('tr','');const modelName=String(row.id).split(/(?:\s+·\s+|\s+\|\s+|\s+—\s+|[（(])/)[0],visionName=/image|vision|\bvl(?:[-_.]|$)|llava|pixtral|molmo|gpt-4o|gpt-4\.1|gemini|claude-3|claude-sonnet-4/i.test(modelName),multiName=/multimodal|omni|gpt-4o|gpt-4\.1|gemini|claude-3|claude-sonnet-4|\bvl(?:[-_.]|$)|llava|pixtral|molmo/i.test(modelName);const usages=[kinds[row.kind]||row.kind,...(row.modalities||[]).map(x=>modalityNames[x]||x)];if(visionName)usages.push('图像');if(multiName||(row.modalities||[]).length>1)usages.push('多模态');const saved=(row.savedTypes||[]).map(t=>row.routeHint==='text'&&t==='文本'?'文本（待确认临时路由）':row.routeHint==='video'&&t==='视频'?'视频（待确认临时路由）':t).join('、');const values=[row.source,row.id,[...new Set(usages.filter(Boolean))].join('、'),saved];for(const val of values){const td=element('td',val);td.style='padding:9px 7px;border-bottom:1px solid #333;vertical-align:top;overflow-wrap:anywhere';if(val===row.source)td.style+=';color:#7dd3a7';tr.append(td)}const noteCell=element('td','');noteCell.style='padding:6px;border-bottom:1px solid #333';const noteInput=element('input','',{type:'text',placeholder:'添加模型备注'});noteInput.value=row.note||'';noteInput.style='width:150px;max-width:100%;padding:6px;background:#252323;color:#eee;border:1px solid #555;border-radius:4px';noteInput.oninput=()=>{row.note=noteInput.value;setModelAnnotation(row.source,row.id,{note:noteInput.value})};noteCell.append(noteInput);tr.append(noteCell);const price=element('td',row.price||'');price.style='padding:9px 7px;border-bottom:1px solid #333;vertical-align:top;overflow-wrap:anywhere';tr.append(price);tbody.append(tr)}if(!visible.length){const tr=element('tr',''),td=element('td',rows.length?'没有匹配的模型':'还没有模型目录。先连接平台并拉取模型；未识别的模型也会保留在这里。',{colSpan:6});td.style='padding:20px;color:#999;text-align:center';tr.append(td);tbody.append(tr)}}
 filter.oninput=render;render();return wrap;
}

export function defaultModelPicker(configs,client,onChanged){
 const section=element('section','');section.style='padding:14px;margin:0 0 16px;border:1px solid #6665;border-radius:8px';
 section.append(element('h3','默认模型'));
 section.append(element('p','按用途选择模型和平台，选择后自动保存。'));
 const refresh=element('button','刷新模型列表',{type:'button'});refresh.style='margin:0 0 10px;padding:6px 10px;background:#252323;color:#eee;border:1px solid #555;border-radius:5px';
 refresh.onclick=async()=>{refresh.disabled=true;status.textContent='正在刷新模型配置…';try{const latest=await client.list();section.replaceWith(defaultModelPicker(latest,client,onChanged));}catch(e){status.textContent='刷新失败：'+e.message;refresh.disabled=false;}};section.append(refresh);
 const grid=element('div','');grid.style='display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px 14px';section.append(grid);
 const status=element('p','',{role:'status'});
 for(const [type,[label]] of Object.entries(services)){
   const list=configs.filter(c=>c.service_type===type&&c.is_active!==false&&c.is_active!==0);
   const current=list.find(c=>c.is_default)||list[0];
   const input=element('select','',{ariaLabel:label+'默认模型'});
   input.style='width:100%;margin:3px 0 8px;padding:6px;background:#252323;color:#eee';
   input.add(new Option(list.length?'选择模型及来源':'暂无可用模型',''));
   input.disabled=!list.length;
   for(const c of list){
     const source=c.provider==='token01'?'token01':String(c.name||c.base_url);
     let savedModels=Array.isArray(c.model)?c.model:[];if(typeof c.model==='string'){try{const parsed=JSON.parse(c.model);savedModels=Array.isArray(parsed)?parsed:[parsed];}catch{savedModels=[c.model];}}
     for(const model of new Set([...savedModels,c.default_model].filter(Boolean))){
       const value=JSON.stringify([c.id,model]);const sourceKey=String(c.name||'').replace(/ · (?:text|image|storyboard_image|video|tts)$/,'');const annotation=getModelAnnotation(sourceKey,model);const hint=annotation.routeHint==='video'?' · 待确认（暂按视频）':annotation.routeHint==='text'?' · 待确认（暂按文本）':'';input.add(new Option(model+' · '+source+hint+(annotation.note?' · '+annotation.note:''),value));
       if(c.id===current?.id&&model===(current.default_model||current.model?.[0]))input.value=value;
     }
   }
   input.onchange=async()=>{
     if(!input.value)return;
     const [id,model]=JSON.parse(input.value);input.disabled=true;
     try{await client.update(id,{default_model:model,is_default:true});onChanged();}
     catch(e){status.textContent='保存失败：'+e.message;input.disabled=false;}
   };
   const row=element('label',label);row.style.display='block';row.append(input);grid.append(row);
 }
 section.append(status);return section;
}
