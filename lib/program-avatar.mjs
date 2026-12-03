import {PROGRAM_AVATAR_ACTIONS} from '../public/program-motion-options.js';
import {mkdir,readFile,writeFile,rename,stat} from 'node:fs/promises';
import path from 'node:path';

export const MAX_PROGRAM_AVATAR_BYTES=60*1024*1024;
export function inspectProgramVrm(bytes){
 if(bytes.length<24||bytes.readUInt32LE(0)!==0x46546c67||bytes.readUInt32LE(4)!==2||bytes.readUInt32LE(8)!==bytes.length||bytes.readUInt32LE(16)!==0x4e4f534a)throw new Error('请选择完整的 VRM 模型文件（.vrm），不是压缩包或图片');
 const length=bytes.readUInt32LE(12);if(length>4*1024*1024||20+length>bytes.length)throw new Error('VRM 文件头无效');
 let json;try{json=JSON.parse(bytes.toString('utf8',20,20+length).trim());}catch{throw new Error('VRM 模型说明损坏');}
 const vrm=json.extensions?.VRMC_vrm||json.extensions?.VRM;if(!vrm)throw new Error('文件中没有 VRM 人形模型');
 // Model files must remain self-contained; never let a model fetch external files.
 for(const item of [...(json.buffers||[]),...(json.images||[])])if(item.uri&&!item.uri.startsWith('data:'))throw new Error('请选择贴图内置的 VRM，不能引用外部文件');
 const meta=vrm.meta||{},v1=Boolean(json.extensions?.VRMC_vrm);
 return {name:String(meta.name||meta.title||'自定义鲸鱼娘').slice(0,100),authors:(v1?(meta.authors||[]):[meta.author||'未知作者']).map(String).slice(0,8),version:v1?'1.0':'0.x',terms:v1?{avatarPermission:meta.avatarPermission,commercialUsage:meta.commercialUsage,allowRedistribution:meta.allowRedistribution,modification:meta.modification,creditNotation:meta.creditNotation}: {licenseName:meta.licenseName,allowedUserName:meta.allowedUserName,commercialUssageName:meta.commercialUssageName},licenseUrl:String(meta.licenseUrl||meta.otherLicenseUrl||'').slice(0,500)};
}
export class ProgramAvatar{
 constructor({dataDir,bundledModel=new URL('../assets/program-avatar/avatar.vrm',import.meta.url)}){this.bundledModel=bundledModel;this.dir=path.join(dataDir,'program-avatar');this.filename=path.join(this.dir,'avatar.vrm');this.settingsFile=path.join(this.dir,'settings.json');this.enabled=false;this.model=null;this.revision='';this.autoMotion=true;this.motionRequest=null;this.motionSerial=0;}
 async restoreBundled(){
  if(!this.bundledModel)return;
  try{await stat(this.filename);return;}catch(error){if(error.code!=='ENOENT')throw error;}
  let bytes;try{bytes=await readFile(this.bundledModel);}catch(error){if(error.code==='ENOENT')return;throw error;}
  inspectProgramVrm(bytes);
  const temp=this.filename+'.restore.tmp';await writeFile(temp,bytes);await rename(temp,this.filename);
 }
 async init(){await mkdir(this.dir,{recursive:true});try{await this.restoreBundled();const bytes=await readFile(this.filename);this.model=inspectProgramVrm(bytes);this.revision=String((await stat(this.filename)).mtimeMs);let settings={};try{settings=JSON.parse(await readFile(this.settingsFile,'utf8'));}catch{}this.enabled=settings.enabled!==false;this.autoMotion=settings.autoMotion!==false;}catch{this.enabled=false;}return this;}
 view(){return {enabled:this.enabled,available:Boolean(this.model),model:this.model,url:this.model?'/api/program/avatar/model.vrm?v='+this.revision:'',revision:this.revision,motion:{auto:this.autoMotion,request:this.motionRequest,actions:PROGRAM_AVATAR_ACTIONS}};}
 async configure(input){if(typeof input.enabled!=='boolean'&&typeof input.autoMotion!=='boolean')throw new Error('请选择是否启用形象或自然动作');if(input.enabled===true&&!this.model)throw new Error('请先导入 VRM 形象');const enabled=typeof input.enabled==='boolean'?input.enabled:this.enabled,autoMotion=typeof input.autoMotion==='boolean'?input.autoMotion:this.autoMotion;await writeFile(this.settingsFile,JSON.stringify({enabled,autoMotion}));this.enabled=enabled;this.autoMotion=autoMotion;return this.view();}
 async command(action){if(!Object.hasOwn(PROGRAM_AVATAR_ACTIONS,action))throw new Error('请选择列表中的形象动作');if(!this.enabled||!this.model)throw new Error('请先启用 VRM 形象');if(action==='auto'){this.motionRequest=null;await this.configure({autoMotion:true});}else this.motionRequest={id:++this.motionSerial,action,startedAt:Date.now(),duration:7.5};return this.view();}
 async upload(stream,name){if(!String(name||'').toLowerCase().endsWith('.vrm'))throw new Error('请选择 .vrm 模型文件');const chunks=[];let size=0;for await(const chunk of stream){size+=chunk.length;if(size>MAX_PROGRAM_AVATAR_BYTES)throw new Error('VRM 模型不能超过 60MB');chunks.push(chunk);}const bytes=Buffer.concat(chunks),model=inspectProgramVrm(bytes),temp=this.filename+'.tmp';await writeFile(temp,bytes);await rename(temp,this.filename);this.model=model;this.revision=String((await stat(this.filename)).mtimeMs);return this.configure({enabled:true});}
}
