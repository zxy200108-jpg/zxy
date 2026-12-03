import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Readable} from 'node:stream';
import {ProgramAvatar} from '../lib/program-avatar.mjs';
function model(name){const j=Buffer.from(JSON.stringify({asset:{version:'2.0'},extensions:{VRMC_vrm:{specVersion:'1.0',meta:{name,authors:['测试作者'],commercialUsage:'personalNonProfit'}}}})),p=Buffer.concat([j,Buffer.alloc((4-j.length%4)%4,32)]),h=Buffer.alloc(20);h.writeUInt32LE(0x46546c67,0);h.writeUInt32LE(2,4);h.writeUInt32LE(p.length+20,8);h.writeUInt32LE(p.length,12);h.writeUInt32LE(0x4e4f534a,16);return Buffer.concat([h,p]);}
test('单文件首次运行自动恢复内置模型，删除缓存后能恢复，已有自选模型不覆盖',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'fish-bundled-')),dataDir=path.join(dir,'data'),bundle=path.join(dir,'bundled.vrm');
 try{
  await writeFile(bundle,model('内置模型'));
  const a=await new ProgramAvatar({dataDir,bundledModel:bundle}).init();assert.ok(a.enabled);assert.equal(a.model.name,'内置模型');assert.deepEqual(await readFile(a.filename),model('内置模型'));
  await rm(a.filename);const restored=await new ProgramAvatar({dataDir,bundledModel:bundle}).init();assert.equal(restored.model.name,'内置模型');assert.ok(restored.enabled);
  await restored.upload(Readable.from([model('用户自选模型')]),'custom.vrm');await restored.configure({enabled:false});
  const custom=await new ProgramAvatar({dataDir,bundledModel:bundle}).init();assert.equal(custom.model.name,'用户自选模型');assert.equal(custom.enabled,false);
 }finally{await rm(dir,{recursive:true,force:true});}
});
