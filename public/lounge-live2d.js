import {chooseAvatar} from './lounge-avatar-policy.js';
const BASE='/avatar/live2d/ds-whale-girl/';
let libraries;
const script=src=>new Promise((resolve,reject)=>{const tag=document.createElement('script');tag.src=src;tag.onload=resolve;tag.onerror=()=>{tag.remove();reject(new Error('模型运行文件加载失败，请联网后点击重试'));};document.head.append(tag);});
async function vendor(){if(!libraries)libraries=(async()=>{if(!window.Live2DCubismCore)await script('/api/lounge/avatar/core.js');if(!window.__dshLive2dPetVendor)await script('/avatar/live2d/vendor.js');const v=window.__dshLive2dPetVendor;v.extensions.add(v.Live2DPlugin);v.configureCubismSDK({memorySizeMB:64});return v;})().catch(error=>{libraries=null;throw error;});return libraries;}
export class LoungeLive2D{
 constructor(){this.host=document.createElement('div');this.host.id='lounge-live2d';this.host.setAttribute('aria-label','DS鲸鱼娘 Live2D角色');this.host.innerHTML='<p class="live2d-loading" role="status">正在准备鲸鱼娘…</p>';document.getElementById('stage').append(this.host);this.loading=null;this.app=null;this.model=null;this.latest=null;this.signature='';this.layers=[];this.drawn={};this.modelTime=0;this.ready=false;this.lastTime=0;this.retryAt=0;}
 async load(){if(this.loading)return this.loading;this.loading=this.boot().catch(error=>{this.ready=false;this.host.dataset.ready='false';this.host.dataset.error=error.message;this.report(error.message);this.host.replaceChildren();const p=document.createElement('p'),b=document.createElement('button');p.className='live2d-loading';p.textContent='鲸鱼娘加载失败：'+error.message;b.textContent='重试加载角色';b.onclick=()=>{this.retryAt=0;this.load();};p.append(b);this.host.append(p);this.app?.destroy({removeView:true},{children:true});this.app=null;this.model=null;this.retryAt=Date.now()+30000;}).finally(()=>{this.loading=null;});return this.loading;}
 report(error=''){fetch('/api/lounge/avatar/status',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ready:this.ready,cue:this.host.dataset.cue,token:this.signature,frames:Number(this.host.dataset.frames||0),parameters:this.params?.count||0,drawn:this.drawn,error})}).catch(()=>{});}
 async boot(){
  const [v,response]=await Promise.all([vendor(),fetch('/api/lounge/avatar/catalog').then(r=>r.json())]);this.items=response.items;
  const manifest=await fetch(BASE+'c_0120.model3.json').then(r=>r.json());this.expressions=new Map(await Promise.all(manifest.FileReferences.Expressions.map(async entry=>[entry.Name,await fetch(BASE+entry.File).then(r=>r.json())])));
  const app=new v.Application();this.app=app;await app.init({width:410,height:365,backgroundAlpha:0,antialias:true,resolution:2,autoDensity:false,preference:'webgl',preserveDrawingBuffer:true,autoStart:false});app.canvas.style.width='100%';app.canvas.style.height='100%';this.host.replaceChildren(app.canvas);
  this.model=await v.Live2DModel.from(BASE+'c_0120.model3.json',{autoUpdate:false,autoFocus:false,autoHitTest:false,eyeBlink:false,textureOptions:{lod:'full'}});this.v=v;const model=this.model;app.stage.addChild(model);const internal=model.internalModel;
  const width=internal.originalWidth||model.width,height=internal.originalHeight||model.height;model.anchor.set(.5,.5);model.scale.set(Math.min(410/width,365/height)*.95);model.position.set(205,185);this.baseScale=model.scale.x;
  this.core=internal.coreModel;const params=this.core._model.parameters;this.params=params;this.ids=new Map(Array.from(params.ids).map((id,index)=>[id,index]));this.defaults=Float32Array.from(params.defaultValues);
  const save=this.core.saveParameters.bind(this.core);this.core.saveParameters=()=>{save();this.applyLayers();};
  this.motionParams=new Set();for(const list of Object.values(manifest.FileReferences.Motions))for(const entry of list){const m=await fetch(BASE+entry.File).then(r=>r.json());for(const c of m.Curves||[])if(c.Target==='Parameter')this.motionParams.add(c.Id);}
  // 预载全部动作，避免快速切表情时旧动作的异步加载反过来覆盖新动作。
  await Promise.all(Object.keys(manifest.FileReferences.Motions).map(group=>model.internalModel.motionManager.loadMotion(group,0)));
  this.ready=true;this.host.dataset.ready='true';delete this.host.dataset.error;this.signature='';this.host.dataset.model='DS鲸鱼娘';
  let lastDraw=0;const frame=t=>{if(this.app!==app)return;requestAnimationFrame(frame);if(t-lastDraw<1000/30-1)return;const dt=Math.min(100,t-lastDraw||33);lastDraw=t;
   if(!this.latest||this.latest.state.broadcastMode!=='lounge'||this.latest.state.mode==='dancing')return;
   try{if(this.latest.state.running)this.modelTime+=dt/1000;model.update(this.latest.state.running?dt:0);app.renderer.render(app.stage);this.host.dataset.frames=String(Number(this.host.dataset.frames||0)+1);if(this.reportedToken!==this.signature||Date.now()-(this.reportedAt||0)>5000){this.reportedToken=this.signature;this.reportedAt=Date.now();this.report();}}
   catch(error){this.host.dataset.error=error.message;if(Date.now()-(this.reportedAt||0)>5000){this.reportedAt=Date.now();this.report(error.message);}}
  };requestAnimationFrame(frame);if(this.latest)this.update(this.latest);
 }
 applyLayers(){const p=this.params,v=p.values;const set=(id,value,add=false)=>{const i=this.ids.get(id);if(i===undefined)return;v[i]=Math.max(p.minimumValues[i],Math.min(p.maximumValues[i],add?v[i]+value:value));};
  const blink=this.modelTime%4.7;set('ParamEyeLOpen',blink<.12?.1:1);set('ParamEyeROpen',blink<.12?.1:1);
  for(const row of this.layers){const i=this.ids.get(row.Id);if(i===undefined)continue;set(row.Id,row.Blend==='Multiply'?v[i]*row.Value:row.Value,row.Blend==='Add');}
  // 冒爱心的位置由Idle曲线驱动；动作期间也延续这些浮动参数，防止爱心缩成一点。
  if(this.layers.some(row=>row.Id==='love'&&row.Value>0))for(const [id,index]of this.ids){if(/^j\d+$/.test(id)&&!v[index]){const lo=p.minimumValues[index],hi=p.maximumValues[index];v[index]=lo+(hi-lo)*(.5+.45*Math.sin(this.modelTime*.8+index*.37));}}
  if(this.latest?.playback?.text)set('ParamMouthOpenY',Math.min(1,.2+(this.latest.playback.level||0)*2.4+Math.max(0,Math.sin(this.modelTime*13))*.22),true);
  this.drawn={};for(const row of this.layers){const i=this.ids.get(row.Id);if(i!==undefined)this.drawn[row.Id]=Number(v[i].toFixed(4));}
  this.host.dataset.drawn=JSON.stringify(this.drawn);
 }
 reset(){const manager=this.model.internalModel.motionManager;manager.stopAllMotions?.();this.params.values.set(this.defaults);this.core.saveParameters();this.core.loadParameters();}
 update(data){this.latest=data;const active=data.state.broadcastMode==='lounge';this.host.hidden=!active;if(!active)return;
  if(!this.ready){if(!this.loading&&Date.now()>=this.retryAt)this.load();return;}
  const cue=chooseAvatar(data,this.items);if(cue.token===this.signature)return;this.signature=cue.token;this.layers=[];this.reset();
  this.layers=(cue.expressions||[]).flatMap(name=>this.expressions.get(name)?.Parameters||[]);this.host.dataset.cue=cue.label;this.host.dataset.cueToken=cue.token;this.host.dataset.expressions=JSON.stringify(cue.expressions||[]);this.host.dataset.motion=cue.motion||'Idle';
  this.model.motion(cue.motion||'Idle',0,this.v.MotionPriority.FORCE,{loop:!cue.motion||cue.motion==='Idle'}).catch(error=>{this.host.dataset.error=error.message;});
 }
}
