import path from 'node:path';
import {mkdir,readdir,readFile,writeFile,rename,stat,unlink} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
export function parseLyrics(text='') {
 const rows=[];let offset=Number(text.match(/\[offset:([+-]?\d+)\]/)?.[1]||0)/1000;
 for(const line of text.split(/\r?\n/)){const words=line.replace(/\[[^\]]*\]/g,'').trim().slice(0,120);if(!words)continue;for(const m of line.matchAll(/\[(\d{1,3}):(\d{1,2}(?:\.\d{1,3})?)\]/g))rows.push({time:Math.max(0,Number(m[1])*60+Number(m[2])+offset),text:words});if(rows.length>600)break;}
 return rows.sort((a,b)=>a.time-b.time).slice(0,600);
}
const normalize=t=>t.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
export function songCommand(text){
 const t=text.normalize('NFKC').trim();if(/^(取消点歌|别唱了|停止点歌)$/.test(t))return {action:'stop'};
 if(/^随机点歌$/.test(t))return {action:'random'};
 const m=t.match(/^(?:点歌|唱首|唱个)\s*(.{1,100})$/u);return m?{action:'request',query:m[1].trim()}:null;
}
function allowedMedia(value){const u=new URL(value);if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.port||!(/(^|\.)music\.163\.com$|(^|\.)music\.126\.net$/.test(u.hostname)))throw new Error('音乐服务返回了不支持的媒体地址');u.protocol='https:';return u;}
async function boundedResponse(response,max){const chunks=[];let bytes=0;for await(const chunk of response.body){bytes+=chunk.length;if(bytes>max)throw new Error('音乐文件超过30MB限制');chunks.push(Buffer.from(chunk));}return Buffer.concat(chunks);}
export class Lounge {
 constructor({dataDir,engine,saved={},fetcher=fetch,onChange=()=>{},now=()=>Date.now(),safety=null}){
  this.safety=safety;this.blockedLibrary=[];this.onlineJobs=new Map();this.onlineCache=new Map();this.localReviewJobs=new Map();
  this.dir=path.join(dataDir,'songs');this.cacheDir=path.join(dataDir,'song-cache');this.engine=engine;this.fetcher=fetcher;this.onChange=onChange;this.now=now;
  this.library=[];this.tracks=new Map();this.queue=[];this.current=null;this.serial=0;this.epoch=0;this.searches=0;this.userTimes=new Map();this.welcomes=new Map();this.lastWelcome=-Infinity;this.message='发“点歌 歌名”或“随机点歌”参与；先导入歌曲，也可尝试在线搜索。';this.saved=saved;
 }
 async init(){await mkdir(this.dir,{recursive:true});await mkdir(this.cacheDir,{recursive:true});await this.refresh();
  for(const item of [this.saved.current,...(this.saved.queue||[])].filter(Boolean).slice(0,20)){
   if(/^online-\d+$/.test(item.trackId)&&!this.tracks.has(item.trackId)){const filename=path.join(this.cacheDir,item.trackId+'.mp3');if((await stat(filename).catch(()=>null))?.isFile()){
    const metadata=await readFile(path.join(this.cacheDir,item.trackId+'.json'),'utf8').then(text=>JSON.parse(text)).catch(()=>({}));
    this.tracks.set(item.trackId,{id:item.trackId,filename,title:String(metadata.title||'在线歌曲').slice(0,100),artist:String(metadata.artist||''),lyrics:Array.isArray(metadata.lyrics)?metadata.lyrics.filter(x=>Number.isFinite(x.time)&&typeof x.text==='string').slice(0,600):[],origin:'online'});
   }}
   const track=this.tracks.get(item.trackId);if(track&&(!this.safety||await this.safety.approved(track))){if(this.safety)track.safetyApproved=true;this.queue.push({trackId:track.id,viewer:this.safety?this.safety.cleanName(item.viewer):String(item.viewer||'观众').slice(0,24),offset:Math.max(0,Math.min(36000,Number(item.offset)||0))});}
  }
  this.selectNext();this.saved=null;
 }
 async refresh(){
  const files=(await readdir(this.dir)).filter(n=>/\.(mp3|wav|ogg|m4a)$/i.test(n)).sort().slice(0,200),library=[];
  for(const name of files){const filename=path.join(this.dir,name),s=await stat(filename);if(!s.isFile())continue;const id=createHash('sha256').update(name+':'+s.size+':'+s.mtimeMs).digest('hex').slice(0,24);const base=name.replace(/\.[^.]+$/,'');const lrc=await readFile(path.join(this.dir,base+'.lrc'),'utf8').catch(()=>'');const track={id,title:base.slice(0,100),filename,lyrics:parseLyrics(lrc),origin:'local'};this.tracks.set(id,track);library.push({id,title:track.title});}
  this.blockedLibrary=[];if(this.safety){for(const item of library){const track=this.tracks.get(item.id);track.safetyApproved=await this.safety.approved(track);item.approved=track.safetyApproved;if(!this.safety.trackAllowed(track)){item.blocked=true;item.title='已屏蔽歌曲';track.safetyApproved=false;this.blockedLibrary.push(item.id);}}}this.library=library;
  const liveIds=new Set([this.current?.trackId,...this.queue.map(x=>x.trackId),...library.map(x=>x.id)]);for(const id of this.tracks.keys())if(!liveIds.has(id))this.tracks.delete(id);
  return library;
 }
 async importFile(name,bytes){
  if(typeof name!=='string'||/[\/\\\x00-\x1f]/.test(name)||name.length>180||!name.trim())throw new Error('文件名无效');
  if(!/\.(mp3|wav|ogg|m4a|lrc)$/i.test(name))throw new Error('支持 mp3、wav、ogg、m4a 和同名 lrc 歌词');
  if(!bytes.length||bytes.length>30*1024*1024)throw new Error('单文件需要为1字节至30MB');
  if(this.safety){const base=name.replace(/\.[^.]+$/,'');if(this.safety.check(base,{song:true,stage:'song-import',record:true}).blocked)throw new Error('文件名称命中歌曲屏蔽规则，未导入');if(/\.lrc$/i.test(name)&&this.safety.check(bytes.toString('utf8'),{stage:'lyrics-import',record:true}).blocked)throw new Error('歌词命中直播屏蔽规则，未导入');}
  const filename=path.join(this.dir,name),temporary=filename+'.'+randomUUID()+'.tmp';
  await writeFile(temporary,bytes);await rename(temporary,filename);await this.refresh();this.onChange();return this.library;
 }
 selectNext(){let item;while((item=this.queue.shift())){const track=this.tracks.get(item.trackId);if(!this.safety||(track?.safetyApproved&&this.safety.trackAllowed(track,{record:true})))break;}this.current=item?{...item,id:++this.serial,duration:0,lastReport:0,error:''}:null;}
 enqueue(track,viewer){if(this.safety&&(!track.safetyApproved||!this.safety.trackAllowed(track,{record:true})))throw new Error('该歌曲尚未通过播出审核，请场控先核对音频、歌词及直播使用权限');if(this.queue.length>=20)throw new Error('点歌队列已满，请稍后再点');if(this.safety)viewer=this.safety.cleanName(viewer);this.tracks.set(track.id,track);this.queue.push({trackId:track.id,viewer,offset:0});if(!this.current)this.selectNext();this.message=viewer+' 点播《'+track.title+'》，已加入队列';this.onChange();}
 enforceSafety(){if(!this.safety)return;this.queue=this.queue.filter(item=>{const t=this.tracks.get(item.trackId);return t?.safetyApproved&&this.safety.trackAllowed(t);});const current=this.current&&this.tracks.get(this.current.trackId);if(current&&(!current.safetyApproved||!this.safety.trackAllowed(current))){this.selectNext();this.message='已停止未通过播出审核的歌曲';} }
 stop(message='歌曲已停止'){this.epoch++;this.queue=[];this.current=null;this.message=message;this.onChange();}
 next(){this.selectNext();this.onChange();}
 async trimCache(protectId){
  const protectedIds=new Set([protectId,this.current?.trackId,...this.queue.map(x=>x.trackId)]),files=[];
  for(const name of await readdir(this.cacheDir)){if(!/^online-\d+\.mp3$/.test(name))continue;const filename=path.join(this.cacheDir,name),s=await stat(filename);files.push({filename,id:name.slice(0,-4),size:s.size,mtime:s.mtimeMs});}
  files.sort((a,b)=>a.mtime-b.mtime);let size=files.reduce((n,f)=>n+f.size,0),count=files.length;
  for(const file of files){if(size<=250*1024*1024&&count<=40)break;if(protectedIds.has(file.id))continue;await unlink(file.filename);await unlink(path.join(this.cacheDir,file.id+'.json')).catch(()=>{});size-=file.size;count--;this.tracks.delete(file.id);}
 }
 report(input){
  const c=this.current;if(!c||input.id!==c.id)return false;
  if(input.error){c.error=String(input.error).slice(0,140);this.message='《'+this.tracks.get(c.trackId)?.title+'》播放中断：'+c.error+'；保留当前歌曲，可点恢复声音或手动下一首';this.onChange();return true;}
  const duration=Number(input.duration),offset=Number(input.offset);
  if(!Number.isFinite(duration)||duration<=0||duration>36000||!Number.isFinite(offset)||offset<0||offset>duration+1)throw new Error('歌曲进度无效');
  // 限制单次播放进度跳跃，拒绝陈旧页面凭空推进排队；第一次只接受续播点附近。
  const limit=c.lastReport?Math.min(120,Math.max(0,(this.now()-c.lastReport)/1000))+2:3;
  if(offset>c.offset+limit)return false;
  c.offset=Math.min(offset,duration);c.duration=duration;c.lastReport=this.now();c.error='';
  // 只在播放器确认自然结束时推进；不再按30秒分片轮播，不把当前歌曲重新排到队尾。
  if(input.ended&&c.offset>=duration-.5){const title=this.tracks.get(c.trackId)?.title||'歌曲';this.selectNext();this.message='《'+title+'》已完整播放'+(this.current?'，接着播放下一首':'，等待新的点歌');this.onChange();return true;}
  return true;
 }
 async reviewLocal(track){
  if(await this.safety.approved(track)){track.safetyApproved=true;return track;}
  if(!this.safety.autoReview)throw new Error('自动审核未开启');
  if(!this.safety.trackAllowed(track,{record:true}))throw new Error('歌曲信息或歌词命中屏蔽规则');
  if(track.lyrics?.length)throw new Error('歌曲许可已撤销或未通过审核');
  if(this.localReviewJobs.has(track.id))return this.localReviewJobs.get(track.id);
  const job=(async()=>{
   const response=await this.fetcher('https://music.163.com/api/search/get/web?s='+encodeURIComponent(track.title)+'&type=1&limit=5',{signal:AbortSignal.timeout(5000)});if(!response.ok)throw new Error('暂时无法取得歌曲歌词');
   const rows=(await response.json()).result?.songs||[],song=rows.find(x=>normalize(String(x.name||''))===normalize(track.title));if(!Number.isSafeInteger(song?.id))throw new Error('没有找到可核对的同名歌曲歌词');
   const result=await this.fetcher('https://music.163.com/api/song/lyric?id='+song.id+'&lv=1',{signal:AbortSignal.timeout(5000)});if(!result.ok)throw new Error('暂时无法取得歌曲歌词');
   const raw=(await result.json()).lrc?.lyric||'';if(this.safety.check(raw,{stage:'local-auto-lyrics',record:true}).blocked)throw new Error('歌词命中屏蔽规则');const lyrics=parseLyrics(raw);if(!lyrics.length)throw new Error('缺少可核对歌词；补充同名LRC后自动检查');
   const reviewed={...track,lyrics};if(!await this.safety.approved(reviewed))throw new Error('未通过自动审核');
   const filename=path.join(path.dirname(track.filename),path.basename(track.filename,path.extname(track.filename))+'.lrc'),temporary=filename+'.'+randomUUID()+'.tmp';await writeFile(temporary,raw);await rename(temporary,filename);await this.refresh();const current=this.tracks.get(track.id)||reviewed;current.safetyApproved=true;return current;
  })().finally(()=>this.localReviewJobs.delete(track.id));this.localReviewJobs.set(track.id,job);return job;
 }
 async online(query){
  const key=normalize(query),cached=this.onlineCache.get(key);if(cached&&this.now()-cached.at<600000&&(!this.safety||await this.safety.approved(cached.track)))return cached.track;
  if(this.onlineJobs.has(key))return this.onlineJobs.get(key);
  const job=this.fetchOnline(query).then(track=>{this.onlineCache.set(key,{at:this.now(),track});while(this.onlineCache.size>40)this.onlineCache.delete(this.onlineCache.keys().next().value);return track;}).finally(()=>this.onlineJobs.delete(key));this.onlineJobs.set(key,job);return job;
 }
 async fetchOnline(query){
  if(this.safety&&this.safety.check(query,{song:true,stage:'online-search',record:true}).blocked)throw new Error('点歌请求命中直播屏蔽规则');
  const response=await this.fetcher('https://music.163.com/api/search/get/web?s='+encodeURIComponent(query)+'&type=1&limit=5',{signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw new Error('在线音乐搜索 HTTP '+response.status);const data=await response.json();const songs=data.result?.songs||[];if(!songs.length)throw new Error('未找到歌曲，可以导入本地音频');
  let last='该歌曲当前没有可播放音频';
  for(const song of songs.slice(0,3)){
   try{if(!Number.isSafeInteger(song.id)||song.id<1)continue;
    const artist=(song.artists||song.ar||[]).map(x=>x.name||'').join(' / ');if(this.safety&&(!this.safety.trackAllowed({title:String(song.name||query),artist,lyrics:[]},{record:true})))throw new Error('搜索结果命中歌曲屏蔽规则');
    const lyricsJob=(async()=>{try{const r=await this.fetcher('https://music.163.com/api/song/lyric?id='+song.id+'&lv=1',{signal:AbortSignal.timeout(5000)});if(!r.ok)return [];const raw=(await r.json()).lrc?.lyric||'';if(this.safety?.check(raw,{stage:'online-lyrics',record:true}).blocked)throw new Error('歌词命中屏蔽规则');return parseLyrics(raw);}catch(error){if(error.message.includes('屏蔽'))throw error;return [];}})();lyricsJob.catch(()=>{});
    let url=allowedMedia('https://music.163.com/song/media/outer/url?id='+song.id+'.mp3'),audio;
    for(let i=0;i<4;i++){audio=await this.fetcher(url,{redirect:'manual',signal:AbortSignal.timeout(15000)});if(audio.status>=300&&audio.status<400){url=allowedMedia(new URL(audio.headers.get('location'),url).href);continue;}break;}
    if(!audio?.ok||/text|json/.test(audio.headers.get('content-type')||''))throw new Error('当前音源不可播放');
    const bytes=await boundedResponse(audio,30*1024*1024);if(bytes.length<2048)throw new Error('音源返回空文件');
    const id='online-'+song.id,filename=path.join(this.cacheDir,id+'.mp3'),tmp=filename+'.'+randomUUID()+'.tmp';await writeFile(tmp,bytes);await rename(tmp,filename);
    const lyrics=await lyricsJob;
    const title=String(song.name||query).slice(0,100),track={id,title,artist,filename,lyrics,origin:'online'};if(this.safety)await this.safety.approveOnline(track);
    const metadata=path.join(this.cacheDir,id+'.json'),metaTemp=metadata+'.'+randomUUID()+'.tmp';await writeFile(metaTemp,JSON.stringify({title,artist,lyrics}));await rename(metaTemp,metadata);await this.trimCache(id);
    return track;
   }catch(error){last=error.message;}
  }throw new Error(last+'；可在工作台导入本地歌曲');
 }
 handle(event){
  if(this.engine.state.broadcastMode!=='lounge')return false;
  if(this.safety){if(this.safety.check(event.text||'',{stage:'song-request',song:Boolean(songCommand(event.text||'')),record:true}).blocked){this.message='该请求已被直播防护拦截，请换一首已审核歌曲';return true;}event={...event,name:this.safety.cleanName(event.name)};}
  if(event.type==='enter'){
   const key=event.userId||event.name,now=this.now();if(!this.engine.config.loungeWelcome||now-this.lastWelcome<12000||now-(this.welcomes.get(key)||0)<60000)return true;
   this.lastWelcome=now;this.welcomes.set(key,now);while(this.welcomes.size>500)this.welcomes.delete(this.welcomes.keys().next().value);
   const lines=['，海底给你留了个泡泡座，坐下聊两句！','，你一来，本鱼的营业热情又续了一格！','，进门先把烦恼放门口，本鱼替你看着！'];this.engine.say(event.name+lines[this.serial++%lines.length],'happy');return true;
  }
  if(event.type!=='comment')return false;const cmd=songCommand(event.text);if(!cmd)return false;
  const who=event.name||'观众';if(cmd.action==='stop'){this.stop(who+'取消了当前点歌');return true;}
  const now=this.now(),key=event.userId||who;if(!event.controller&&this.userTimes.has(key)&&now-this.userTimes.get(key)<5000){this.message=who+'，点歌间隔5秒，请稍等';return true;}
  this.userTimes.set(key,now);while(this.userTimes.size>500)this.userTimes.delete(this.userTimes.keys().next().value);
  const candidates=this.safety?this.library.filter(x=>!x.blocked&&(x.approved||this.safety.autoReview)):this.library;
  const candidate=cmd.action==='random'?candidates[Math.floor(Math.random()*candidates.length)]:candidates.find(x=>normalize(x.title)===normalize(cmd.query))||candidates.find(x=>normalize(x.title).includes(normalize(cmd.query)));
  if(candidate){const track=this.tracks.get(candidate.id);if(this.safety?.autoReview&&!track.safetyApproved){if(this.searches>=2){this.message='正在自动检查其他歌曲，请稍后再点';return true;}this.message='正在获取歌词并自动审核《'+track.title+'》…';this.searches++;const epoch=this.epoch;this.reviewLocal(track).then(item=>{if(epoch===this.epoch&&this.engine.state.broadcastMode==='lounge')this.enqueue(item,who);}).catch(error=>{if(epoch===this.epoch)this.message='自动审核未通过：'+error.message;}).finally(()=>{this.searches--;this.onChange();});return true;}try{this.enqueue(track,who);}catch(error){this.message=error.message;}return true;}
  if(cmd.action==='random'||!this.engine.config.loungeOnlineSearch){this.message=this.safety?'暂无已审核的匹配歌曲；可启用在线搜索，或审核本地歌库':'歌库暂无匹配歌曲，请先导入歌曲；可同时导入同名 .lrc 歌词';this.engine.say(this.safety?'这首暂时不能播放，换一首已审核的歌吧。':who+'，本鱼歌单里还没有这首，在工作台导入后就能点啦。','happy');return true;}
  if(this.searches>=2){this.message='正在搜索其他点歌，请稍后再试';return true;}
  this.message='正在搜索《'+cmd.query+'》…';this.searches++;const epoch=this.epoch;
  this.online(cmd.query).then(track=>{if(epoch===this.epoch&&this.engine.state.broadcastMode==='lounge')this.enqueue(track,who);}).catch(error=>{if(epoch===this.epoch){this.message='点歌失败：'+error.message;this.engine.say(who+'，这首暂时没找到能播放的音频，可以换首歌，或导入本地歌曲。','happy');}}).finally(()=>{this.searches--;this.onChange();});return true;
 }
 view(){const c=this.current,track=c?this.tracks.get(c.trackId):null;return {library:this.library,message:this.message,searching:this.searches,playbackPolicy:'full-song',current:c&&track?{id:c.id,trackId:c.trackId,title:track.title,viewer:c.viewer,offset:c.offset,duration:c.duration,error:c.error||'',url:'/api/lounge/audio/'+track.id,lyrics:track.lyrics}:null,queue:this.queue.map(x=>({title:this.tracks.get(x.trackId)?.title||'歌曲',viewer:x.viewer,offset:x.offset})),folder:this.dir};}
 serialize(){return {current:this.current?{trackId:this.current.trackId,viewer:this.current.viewer,offset:this.current.offset}:null,queue:this.queue.slice(0,20)};}
}
