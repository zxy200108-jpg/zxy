const $=id=>document.getElementById(id),box=document.createElement('section');
let signature='',provider='',dirty=false,saving=false;
box.className='panel';box.id='platform-event-panel';
box.innerHTML='<div class="panel-head"><h2>平台事件与感谢规则</h2><span class="pill" id="event-platform">当前平台</span></div><p class="panel-intro">每类保留原句并新增10条，按顺序轮换，不会每次都说同一句。平台设置独立保存，冷却规则继续生效。</p><form id="event-rules-form"><div id="event-rules-fields" class="event-rule-grid"></div><div class="event-rule-footer"><button type="submit" class="primary" id="event-rules-save">保存当前平台规则</button><span>每行一条 · 每条含 {name} · 最多30条</span></div></form><p id="event-rules-message" role="status"></p><p class="subtle">只显示当前平台已接入的事件。节目单的关注/入团表演按原节目规则触发；此处不会重复感谢。</p>';
document.querySelector('.douyin-panel').after(box);
const css=document.createElement('link');css.rel='stylesheet';css.href='/event-rules.css?v=20261111-programfix1';document.head.append(css);
function lines(value){return value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);}
function markDirty(){dirty=true;$('event-rules-message').textContent='话术尚未保存，点击保存后应用到直播。';}
box.addEventListener('input',markDirty);
box.querySelector('form').onsubmit=async e=>{
 e.preventDefault();if(saving)return;const rules={};
 for(const row of box.querySelectorAll('[data-event]')){const templates=lines(row.querySelector('[data-field=templates]').value);rules[row.dataset.event]={enabled:row.querySelector('[data-field=enabled]').checked,cooldownSeconds:Number(row.querySelector('[data-field=cooldownSeconds]').value),templates,aiReply:row.querySelector('[data-field=aiReply]').checked};}
 saving=true;$('event-rules-save').disabled=true;
 try{const r=await fetch('/api/event-rules',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({provider,rules})}),v=await r.json();if(!r.ok)throw Error(v.error||'保存失败');dirty=false;signature='';$('event-rules-message').textContent='已保存，每类话术按顺序轮换。';}
 catch(error){$('event-rules-message').textContent=error.message;}
 finally{saving=false;$('event-rules-save').disabled=false;}
};
function ruleCard(type,label,values){
 const row=document.createElement('fieldset');row.dataset.event=type;row.className='event-rule-card';const legend=document.createElement('legend');legend.textContent=label;row.append(legend);
 const controls=document.createElement('div');controls.className='event-rule-controls';
 for(const key of ['enabled','cooldownSeconds','aiReply']){
  const label=document.createElement('label'),input=document.createElement('input');input.dataset.field=key;input.id='event-'+type+'-'+key;
  if(key==='cooldownSeconds'){input.type='number';input.min=0;input.max=3600;input.required=true;input.value=values[key];label.append('同一观众冷却 ',input,' 秒');}
  else{input.type='checkbox';input.checked=values[key];label.append(input,key==='enabled'?'开启感谢':'留言由AI回应');}
  if(key==='aiReply'&&type!=='superchat'){input.checked=false;label.hidden=true;}controls.append(label);
 }
 row.append(controls);const details=document.createElement('details'),summary=document.createElement('summary'),title=document.createElement('span'),count=document.createElement('b');title.textContent='编辑轮换话术';count.className='event-template-count';summary.append(title,count);details.append(summary);
 const labelEl=document.createElement('label'),textarea=document.createElement('textarea');labelEl.htmlFor='event-'+type+'-templates';labelEl.className='event-template-label';labelEl.textContent=label+'感谢话术（每行一条）';textarea.id=labelEl.htmlFor;textarea.dataset.field='templates';textarea.rows=7;textarea.maxLength=6030;textarea.spellcheck=false;textarea.value=(values.templates||[values.template]).join('\n');
 const update=()=>{const n=lines(textarea.value).length;count.textContent=n+' 条';textarea.setCustomValidity(n<1||n>30?'请输入1至30条话术':'');};textarea.addEventListener('input',update);update();details.append(labelEl,textarea);
 const hint=document.createElement('p');hint.className='event-template-hint';hint.textContent=type==='superchat'?'AI开启时由AI接话；关闭或AI不可用时轮换感谢话术。':'按顺序使用，全部说过后再从第一条开始。';details.append(hint);row.append(details);return row;
}
export function renderPlatformEvents(data){
 const s=data.system?.eventRules,p=data.system?.douyin?.provider;if(!s||!p)return;const changed=provider!==p;if(changed){dirty=false;signature='';}provider=p;$('event-platform').textContent=({douyin:'抖音',bilibili:'B站',kuaishou:'快手'})[p];const supported=s.supported[p]||[],sig=JSON.stringify([p,s.profiles[p]]);
 if(sig!==signature&&!dirty&&!saving){signature=sig;const target=$('event-rules-fields');target.replaceChildren();for(const type of supported)target.append(ruleCard(type,s.labels[type],s.profiles[p][type]));$('event-rules-save').hidden=!supported.length;if(!supported.length)$('event-rules-message').textContent='当前采集器尚未接入此类事件，保留弹幕与礼物功能。';else if(changed)$('event-rules-message').textContent='默认每类11条；原有自定义首句会保留，新增10条自动补齐。';}
 const select=$('test-type');for(const [type,label]of [['share','分享感谢'],['enter','入场欢迎'],['follow','关注感谢'],['member','粉丝团/舰长'],['superchat','醒目留言']])if(!select.querySelector('option[value='+type+']')){const o=document.createElement('option');o.value=type;o.textContent=label;select.append(o);}for(const o of select.options)if(['share','enter','follow','member','superchat'].includes(o.value))o.disabled=!supported.includes(o.value);
}
