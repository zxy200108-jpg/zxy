import path from 'node:path';
import {readFile,mkdir,writeFile,copyFile} from 'node:fs/promises';
const read=async file=>{try{return JSON.parse(await readFile(file,'utf8'));}catch{return null;}};
const configured=p=>p&&typeof p.apiKey==='string'&&p.apiKey.trim()&&typeof p.baseUrl==='string'&&p.model;
export async function recoverReplyConfig(dataDir,candidates=[]){
 await mkdir(dataDir,{recursive:true});
 for(const name of ['douyin-settings.json','cloud-voice-settings.json','idle-settings.json','platform-event-rules.json','persona-settings.json','avatar-expression-settings.json']){
  const target=path.join(dataDir,name);if(await read(target))continue;
  for(const candidate of candidates){if(path.resolve(candidate)===path.resolve(dataDir))continue;const value=await read(path.join(candidate,name));if(!value)continue;try{await writeFile(target,JSON.stringify(value,null,2),{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}break;}
 }
 const marker=path.join(dataDir,'reply-config-recovery-v1.json');if(await read(marker))return {restored:false};
 await mkdir(dataDir,{recursive:true});const profilesFile=path.join(dataDir,'llm-profiles.json'),settingsFile=path.join(dataDir,'llm-settings.json');
 const current=await read(profilesFile),settings=await read(settingsFile);
 if(configured(settings)||current?.profiles?.some(configured))return {restored:false};
 for(const candidate of candidates){
  if(path.resolve(candidate)===path.resolve(dataDir))continue;
  const sourceProfiles=await read(path.join(candidate,'llm-profiles.json')),sourceSettings=await read(path.join(candidate,'llm-settings.json'));
  const selected=sourceProfiles?.profiles?.find(p=>p.id===sourceProfiles.activeProfileId&&configured(p))||sourceProfiles?.profiles?.find(configured)||sourceSettings;
  if(!configured(selected))continue;
  for(const file of [profilesFile,settingsFile])try{await copyFile(file,file+'.before-recovery');}catch{}
  const {id='recovered',name='原有AI配置',...config}=selected;
  await writeFile(settingsFile,JSON.stringify(config,null,2));await writeFile(profilesFile,JSON.stringify({version:1,activeProfileId:id,profiles:[{id,name,...config}]},null,2));
  await writeFile(marker,JSON.stringify({restored:true,at:new Date().toISOString()}));return {restored:true};
 }
 return {restored:false};
}
