import path from 'node:path';
import {readFile,mkdir,writeFile,rename} from 'node:fs/promises';
import {avatarCatalog,avatarCommand} from '../public/lounge-avatar-policy.js';
export const CORE_URL='https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js';
export class LoungeAvatar{
 constructor({publicDir,dataDir,engine,now=()=>Date.now(),fetcher=fetch,mapping=()=>null}){Object.assign(this,{publicDir,dataDir,engine,now,fetcher,mapping});this.items=[];this.cue=null;this.serial=0;this.coreJob=null;this.renderer=null;}
 async init(){const dir=path.join(this.publicDir,'avatar/live2d/ds-whale-girl');const [model,catalog]=await Promise.all(['c_0120.model3.json','catalog.json'].map(n=>readFile(path.join(dir,n),'utf8').then(JSON.parse)));this.items=avatarCatalog(model,catalog);}
 trigger(id){const item=this.items.find(x=>x.id===id);if(!item)throw new Error('表情或动作不存在');this.cue={...item,id:++this.serial,itemId:item.id,remaining:item.motion?12:8};return this.cue;}
 tick(dt){if(this.cue&&this.engine.state.running){this.cue.remaining-=dt;if(this.cue.remaining<=0)this.cue=null;}}
 handle(event){if(this.engine.state.broadcastMode!=='lounge')return false;
  if(event.type==='comment'){const item=avatarCommand(event.text,this.items);if(item){this.trigger(item.id);return true;}const t=event.text||'';const key=/番茄|蛋包饭|饿了|吃饭/.test(t)?'ketchup':/猫猫|喵喵/.test(t)?'cat':/爱你|喜欢你|比心/.test(t)?'love':/哈哈|好可爱|开心/.test(t)?'happy':null;if(key)this.trigger('preset:'+key);}
  if(event.type==='gift'||['follow','enter','member','superchat'].includes(event.type)){const key=event.type==='gift'?(event.gift==='thanks'?'flower':event.gift):event.type,mapped=this.mapping()?.events?.[key];if(mapped)this.trigger(mapped==='none'?'preset:normal':mapped);else if(event.type==='gift'){const preset=event.gift==='candy'?'hammer':event.gift==='heart'?'love':event.gift==='sunglasses'?'happy':'cat';this.trigger('preset:'+preset);}}
  return false;
 }
 report(input){if(!input||typeof input.ready!=='boolean')throw new Error('模型状态无效');this.renderer={ready:input.ready,cue:String(input.cue||'').slice(0,50),token:String(input.token||'').slice(0,80),frames:Math.max(0,Math.min(1e9,Number(input.frames)||0)),parameters:Math.max(0,Math.min(2000,Number(input.parameters)||0)),drawn:input.drawn&&typeof input.drawn==='object'?Object.fromEntries(Object.entries(input.drawn).filter(([key,value])=>/^[\w-]{1,80}$/.test(key)&&typeof value==='number'&&Number.isFinite(value)).slice(0,300)): {},error:String(input.error||'').slice(0,240),at:this.now()};}
 view(){return {cue:this.engine.state.broadcastMode==='lounge'?this.cue:null,renderer:this.renderer};}
 async core(){
  if(this.coreJob)return this.coreJob;
  this.coreJob=(async()=>{const dir=path.join(this.dataDir,'live2d-runtime'),filename=path.join(dir,'live2dcubismcore.min.js');
   const valid=b=>b.length>10000&&b.length<4*1024*1024&&b.includes(Buffer.from('Live2DCubismCore'));
   const cached=await readFile(filename).catch(()=>null);if(cached&&valid(cached))return cached;
   const response=await this.fetcher(CORE_URL,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw new Error('Live2D官方运行时下载失败 HTTP '+response.status);
   const chunks=[];let size=0;for await(const part of response.body){size+=part.length;if(size>4*1024*1024)throw new Error('Live2D运行时响应过大');chunks.push(part);}const bytes=Buffer.concat(chunks);if(!valid(bytes))throw new Error('Live2D官方运行时内容无效');
   await mkdir(dir,{recursive:true});const tmp=filename+'.tmp';await writeFile(tmp,bytes);await rename(tmp,filename);return bytes;
  })();try{return await this.coreJob;}catch(error){this.coreJob=null;throw error;}
 }
}
