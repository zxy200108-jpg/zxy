import {programActive} from './program-policy.js';

// Keep the large renderer lazy and local. Other scenes need no WebGL VRM context.
export class ProgramVrm{
 constructor(canvas,status,onReady){this.onReady=onReady;this.canvas=canvas;this.status=status;this.latest=null;this.renderer=null;this.loading=null;this.failedKey='';this.generation=0;this.ready=false;this.key='';this.retryAt=0;}
 update(data){this.latest=data;const avatar=data.programAvatar,wanted=programActive(data)&&avatar?.enabled&&avatar.url;
  if(!wanted){this.generation++;this.loading=null;this.renderer?.dispose();this.renderer=null;this.ready=false;this.key='';this.canvas.hidden=true;this.status.hidden=true;return false;}
  const key=avatar.url;if(this.key!==key){this.generation++;this.renderer?.dispose();this.renderer=null;this.ready=false;this.loading=null;this.key=key;this.failedKey='';}
  if(!this.ready&&!this.loading&&(this.failedKey!==key||Date.now()>this.retryAt))this.load(key);
  const visible=this.ready&&!data.program?.current;this.canvas.hidden=!visible;this.renderer?.update(data,visible);return this.ready;
 }
 async load(key){const generation=++this.generation;this.status.textContent='正在加载 VRM 形象…';this.status.hidden=false;
   this.loading=(async()=>{let renderer;try{const {ProgramVrmRenderer}=await import('./vendor/program-vrm-runtime.js?v=20261111-programfix1');if(generation!==this.generation)return;renderer=new ProgramVrmRenderer(this.canvas);await renderer.load(key);if(generation!==this.generation){renderer.dispose();return;}this.renderer=renderer;this.ready=true;this.status.hidden=true;this.update(this.latest);this.onReady?.();
   }catch(error){renderer?.dispose();if(generation!==this.generation)return;this.failedKey=key;this.retryAt=Date.now()+15000;this.ready=false;this.canvas.hidden=true;this.status.textContent='VRM 加载失败，暂用原形象：'+error.message;this.status.hidden=false;console.error('节目单 VRM',error);}
   finally{if(generation===this.generation)this.loading=null;}})();
 }
}
