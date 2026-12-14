import {connection,discover,probe,protocolNames,routeForModel} from './platform.mjs';
import{annotateModels,rememberModelCatalog,setModelAnnotation,getModelAnnotation}from'./model-notes.mjs';
export function quickSetup(save,remote,advanced){
 const dlg=document.createElement('dialog');dlg.style='inset:0;margin:auto;padding:22px;width:min(560px,94vw);max-height:90vh;overflow:auto;border:1px solid #777;border-radius:10px;color-scheme:dark;background:#242222;color:white;z-index:99999';
 dlg.innerHTML='<form style="display:grid;gap:10px"><h2>连接模型平台</h2><label style="display:grid;gap:4px"><span>平台名称/备注（用于区分密钥）</span><input name="source" required placeholder="例如：供应商A-主Key"></label><label>接口网址 <input name="url" type="url" required placeholder="https://…"></label><label>API 密钥 <input name="secret" type="password" autocomplete="off"></label><label>协议 <select name="protocol"></select></label><button type="button" name="pull">识别并拉取模型</button><section data-catalog hidden><label>搜索模型 <input name="filterModels" type="search" placeholder="按名称或用途筛选"></label> <button name="checkVisible" type="button">勾选筛选结果</button> <button name="checkLabeled" type="button">全选已标注</button> <button name="clearChecks" type="button">取消全选</button><p data-count></p><label style="display:flex;gap:6px;align-items:center;color:#d6d3d1"><input name="includeUnknown" type="checkbox" checked>待确认模型也加入配置（非 H3 暂按文本，H3 暂按视频；不支持时生成会报错）</label><div data-models style="display:grid;gap:6px;max-height:225px;overflow:auto"></div></section><label style="display:grid;gap:5px">单个模型测试或手动添加<select name="models" style="width:100%"></select></label><label id="manual-model" hidden>手动填写模型 ID <input name="model" placeholder="输入平台提供的模型 ID"></label><label>用途 <select name="kind"></select></label><p role="status" style="margin:4px 0;overflow-wrap:anywhere"></p><details hidden><summary>查看接口详情</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:160px;overflow:auto"></pre></details><div><button type="button" name="test">测试模型（可能计费）</button> <button type="submit">保存勾选的模型</button> <button type="button" name="advanced">高级配置</button> <button type="button" name="closeBtn">关闭</button></div></form>';
 const f=dlg.querySelector('form'),q=n=>f.elements.namedItem(n),status=dlg.querySelector('[role=status]'),list=q('models'),details=dlg.querySelector('details');
 const labels={unknown:'待确认',text:'文本',image:'图片',video:'视频',audio:'语音'};
 for(const [k,v] of Object.entries(protocolNames))q('protocol').add(new Option(v,k));
 for(const [k,v] of Object.entries(labels))q('kind').add(new Option(v,k));
 let rows=[];
 const checked=new Set();
 const catalog=dlg.querySelector('[data-catalog]');
 const options=dlg.querySelector('[data-models]');
 const count=dlg.querySelector('[data-count]');
 const visible=()=>rows.filter(m=>(m.id+' '+labels[m.kind]+' '+m.note+' '+q('source').value).toLowerCase().includes(q('filterModels').value.trim().toLowerCase()));
 const updateCount=()=>{
   const pending=rows.filter(m=>checked.has(m.id)&&m.kind==='unknown').length;
   count.textContent='已选 '+checked.size+' / 共 '+rows.length+' 个模型'+(pending?(q('includeUnknown').checked?'；'+pending+' 个待确认模型将暂按 '+(q('protocol').value==='h3'?'视频':'文本')+' 配置':'；'+pending+' 个待确认模型将跳过'):'');
 }; 
 function renderCatalog(){
   catalog.hidden=!rows.length;
   options.replaceChildren();
   for(const m of visible()){
     const row=document.createElement('label');
     const cb=document.createElement('input');
     cb.type='checkbox';cb.checked=checked.has(m.id);
     cb.onchange=()=>{if(cb.checked)checked.add(m.id);else checked.delete(m.id);updateCount();};
     const kind=document.createElement('select');
     kind.setAttribute('aria-label',m.id+' 的用途');
     kind.style.marginLeft='8px';
     for(const [value,label] of Object.entries(labels))kind.add(new Option(label,value));
     kind.value=m.kind;
     kind.onchange=()=>setKind(m,kind.value);
     const note=document.createElement('input');note.type='text';note.value=m.note||'';note.placeholder='模型备注';note.title='给这个模型添加个人备注';note.style='margin-left:6px;max-width:150px';note.oninput=()=>{m.note=note.value;setModelAnnotation(q('source').value.trim(),m.id,{note:note.value});};row.append(cb,document.createTextNode(' '+m.id+' · '+q('source').value+' · '+labels[m.kind]+' '),kind,note);options.append(row);
   }
   updateCount();
 }
 q('filterModels').oninput=renderCatalog;
 q('checkVisible').onclick=()=>{for(const m of visible())checked.add(m.id);renderCatalog();};
 q('checkLabeled').onclick=()=>{for(const m of rows)if(m.kind!=='unknown')checked.add(m.id);renderCatalog();};
 q('includeUnknown').onchange=updateCount;
 q('clearChecks').onclick=()=>{checked.clear();renderCatalog();};
 const manual=dlg.querySelector('#manual-model');
 function renderModels(){
   list.replaceChildren(new Option(rows.length?'请选择一个模型':'请先拉取模型',''));
   for(const m of rows){const hint=m.kind==='unknown'?' · 待确认（暂按 '+(q('protocol').value==='h3'?'视频':'文本')+'）':'';list.add(new Option(m.id+' · '+q('source').value+' · '+labels[m.kind]+hint+(m.note?' · '+m.note:''),m.id));}
   list.add(new Option('手动填写模型 ID','__manual__'));
 }
 function updateModel(){
   manual.hidden=list.value!=='__manual__';
   q('kind').value=rows.find(m=>m.id===list.value)?.kind||'unknown';
 }
 renderModels();
 list.onchange=updateModel;
 q('kind').onchange=()=>{
   const row=rows.find(m=>m.id===list.value);
   if(!row)return;
   setKind(row,q('kind').value);
 };
 function setKind(row,kind){
   row.kind=kind;
   setModelAnnotation(q('source').value.trim(),row.id,{kind});
   if(kind!=='unknown')checked.add(row.id);
   const id=list.value;renderModels();list.value=id;updateModel();renderCatalog();
 };
 function result(message,raw=''){
   status.textContent=message;
   details.hidden=!raw;
   details.open=false;
   details.querySelector('pre').textContent=raw;
 }
 function describe(error){
   const message=String(error?.message||error);
   if(/unsupported_capability|HTTP 422/i.test(message))return ['当前模型不支持此次测试参数。请核对模型用途、参考素材和协议。',message];
   if(/HTTP (401|403)/.test(message))return ['平台拒绝了访问。请检查 API 密钥和模型权限。',message];
   if(/HTTP 404/.test(message))return ['找不到接口或模型。请检查网址、协议和模型 ID。',message];
   if(/HTTP 429/.test(message))return ['请求过于频繁或平台限流。请稍后再试。',message];
   if(/HTTP 402/.test(message))return ['平台余额或密钥额度不足。',message];
   if(/HTTP|fetch|network|timeout/i.test(message))return ['请求未完成。请检查网络、接口地址或平台状态。',message];
   return [message];
 }
 const config=()=>({...connection(q('url').value,q('secret').value,q('protocol').value),source:q('source').value.trim()});
 const source=q('source');source.oninput=()=>source.dataset.custom='1';
 q('url').addEventListener('input',()=>{if(!source.dataset.custom){try{source.value=new URL(q('url').value).hostname;}catch{source.value='';}}});
 try{source.value=new URL(q('url').value).hostname;}catch{}
 function selection(){const c=config(),id=(list.value==='__manual__'?q('model').value:list.value).trim(),chosen=q('kind').value;if(!id)throw Error('请选择模型');const unclassified=chosen==='unknown',kind=unclassified?(c.protocol==='h3'?'video':'text'):chosen;return {c:routeForModel(c,kind),id,kind,unclassified};}
 async function run(fn){for(const el of f.elements)el.disabled=true;try{result('处理中…');await fn();}catch(e){result(...describe(e));}finally{for(const el of f.elements)el.disabled=false;}}
 q('pull').onclick=()=>run(async()=>{let c=config();
 try{rows=remote?await remote('discover',c):await discover(c);}
 catch(first){
 if(q('protocol').value!=='auto'||c.protocol!=='chat'||!/HTTP (401|403)|x-api-key/i.test(first.message))throw first;
 const fallback={...c,protocol:'anthropic'};
 try{rows=remote?await remote('discover',fallback):await discover(fallback);c=fallback;q('protocol').value='anthropic';}catch{throw first;}
 }rows=annotateModels(q('source').value.trim(),rows);rememberModelCatalog(q('source').value.trim(),c.base,rows);checked.clear();q('filterModels').value='';renderModels();updateModel();renderCatalog();result('已拉取 '+rows.length+' 个模型（'+protocolNames[c.protocol]+'）。请勾选要保存的模型。');});
 for(const n of ['source','url','secret','protocol'])q(n).addEventListener('input',()=>{rows=[];checked.clear();q('filterModels').value='';renderModels();updateModel();renderCatalog();q('model').value='';result('');});
 q('test').onclick=()=>run(async()=>{const {c,id,kind,unclassified}=selection();if(kind==='video'&&/(?:^|[-_])frames(?:$|[-_])/i.test(id)){result('本次未提交：这个首尾帧模型需要至少一张参考图。请在创作界面添加参考帧后生成，或改选支持纯文本的视频模型。');return;}const message=remote?await remote('probe',c,id,kind):await probe(c,id,kind);result((unclassified?'测试结果（用途待确认，按临时路由测试）：':'测试结果：')+message);});
 f.onsubmit=e=>{e.preventDefault();run(async()=>{const c=config();
 const accepted=rows.filter(m=>checked.has(m.id)&&(m.kind!=='unknown'||q('includeUnknown').checked));
 if(list.value==='__manual__'&&q('model').value.trim()&&(q('kind').value!=='unknown'||q('includeUnknown').checked)){const {id,kind}=selection();const existing=accepted.findIndex(m=>m.id===id);if(existing>=0)accepted[existing]={id,kind};else accepted.push({id,kind});}
 if(!accepted.length)throw Error('没有可保存的模型。请至少勾选一个模型；待确认模型可保持勾选并按临时路由加入配置。');
 const batches=new Map();
 for(const model of accepted){
   const routeKind=model.kind==='unknown'?(c.protocol==='h3'?'video':'text'):model.kind;
   const target=routeForModel(c,routeKind);
   const key=JSON.stringify([target.base,target.protocol]);
   if(!batches.has(key))batches.set(key,{target,models:[]});
   batches.get(key).models.push({...model,routeKind,previousRouteHint:getModelAnnotation(q('source').value.trim(),model.id).routeHint||''});
 }
 for(const {target,models} of batches.values())await save(target,models);
 for(const model of accepted){const routeKind=model.kind==='unknown'?(c.protocol==='h3'?'video':'text'):model.kind;setModelAnnotation(q('source').value.trim(),model.id,{routeHint:model.kind==='unknown'?routeKind:''});}
 dlg.close();
 });};
 q('advanced').onclick=()=>{dlg.close();advanced();};q('closeBtn').onclick=()=>dlg.close();dlg.onclose=()=>dlg.remove();document.body.append(dlg);dlg.showModal();
}
