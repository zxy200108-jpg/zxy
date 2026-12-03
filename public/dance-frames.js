// Render the original transparent frames without depending on WebM alpha decoding.
export class DanceFrames {
 constructor(canvas,onError=()=>{}){
  this.canvas=canvas;this.context=canvas.getContext('2d');this.onError=onError;this.cache=new Map();this.drawn=-1;this.ready=false;this.failed=false;
  this.loading=fetch('/media/dance-frames/index.json').then(r=>{if(!r.ok)throw new Error('舞蹈帧索引加载失败');return r.json();}).then(m=>{this.manifest=m;canvas.width=m.width;canvas.height=m.height;return Promise.all([this.load(0),this.load(1)]);}).catch(e=>this.fail(e));
 }
 fail(error){this.failed=true;this.onError(error);}
 load(index){
  if(!this.manifest?.sheets[index])return Promise.resolve();
  const known=this.cache.get(index);if(known)return known.promise;
  const image=new Image(),entry={image,loaded:false};
  entry.promise=new Promise((resolve,reject)=>{image.onload=()=>{entry.loaded=true;resolve(image);};image.onerror=()=>reject(new Error('舞蹈画面加载失败，请刷新场景'));});
  this.cache.set(index,entry);image.src=this.manifest.sheets[index];return entry.promise;
 }
 render(seconds,active){
  if(!active){this.ready=false;this.drawn=-1;return false;}
  const m=this.manifest;if(!m||this.failed)return false;
  const frame=Math.min(m.frames-1,Math.max(0,Math.floor((seconds%(m.frames/m.fps))*m.fps))),sheet=Math.floor(frame/m.perSheet);
  for(const index of [sheet,sheet+1])this.load(index).catch(e=>this.fail(e));
  const entry=this.cache.get(sheet);
  if(entry?.loaded&&frame!==this.drawn){
   const local=frame%m.perSheet;
   this.context.clearRect(0,0,m.width,m.height);
   this.context.drawImage(entry.image,(local%m.columns)*m.width,Math.floor(local/m.columns)*m.height,m.width,m.height,0,0,m.width,m.height);
   this.drawn=frame;this.ready=true;
   // Keep at most the current, next and first sheet: bounded decoded image memory.
   for(const key of this.cache.keys())if(![0,sheet,sheet+1].includes(key))this.cache.delete(key);
  }
  this.canvas.currentTime=seconds;return this.ready;
 }
}
