import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {LLMClient,baseURL,LLM_PROVIDER_PRESETS} from '../lib/llm-client.mjs';
import {Replies} from '../lib/replies.mjs';
import {Engine} from '../lib/engine.mjs';
test('API 基础地址规范化，拒绝凭据与查询参数',()=>{
 assert.equal(baseURL('https://fyj.lk666.ai/api/console'),'https://fyj.lk666.ai/v1');
 assert.equal(baseURL('https://fyj.lk666.ai/v1/chat/completions'),'https://fyj.lk666.ai/v1');
 assert.throws(()=>baseURL('https://user:pass@example.org/v1'));assert.throws(()=>baseURL('https://example.org/?key=secret'));
});
test('供应商预设支持本地控制台地址和常用兼容接口，仍可自定义地址',async()=>{
 assert.equal(LLM_PROVIDER_PRESETS.local.baseUrl,'http://127.0.0.1:9000');
 const c=new LLMClient({env:{}});await c.configure({provider:'local',baseUrl:'http://127.0.0.1:9000',model:'local-model'});assert.equal(c.view().provider,'local');assert.equal(c.view().baseUrl,'http://127.0.0.1:9000');
 await assert.rejects(c.configure({provider:'unknown'}),/供应商/);await c.configure({provider:'custom',baseUrl:'https://example.org/v1',model:'custom-model'});assert.equal(c.view().provider,'custom');
});
test('配置重启恢复，密钥不进入公开视图，换站点不会带走旧密钥',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-llm-')),client=new LLMClient({dataDir,env:{}});
 await client.configure({apiKey:'private-api-key',enabled:true});assert.equal(JSON.stringify(client.view()).includes('private-api-key'),false);
 const restored=new LLMClient({dataDir,env:{}});await restored.init();assert.equal(restored.config.apiKey,'private-api-key');assert.equal(restored.config.model,'DS-V4.1-Flash');
 await restored.configure({baseUrl:'https://example.org/v1'});assert.equal(restored.view().hasKey,false);
});
test('不同弹幕发送不同上下文，DS 模型与幽默风格进入真实请求结构',async()=>{
 const calls=[],engine=new Engine(),r=new Replies(engine,{env:{},fetcher:async(url,opts)=>{const body=JSON.parse(opts.body);calls.push({url,body});const comment=JSON.parse(body.messages.at(-1).content).弹幕;return {ok:true,json:async()=>({choices:[{message:{content:comment.includes('老板')?'老板知道我摸鱼，但他不知道我还给鱼交社保。':'工资像海里的月亮，看着挺圆，捞起来只剩加班。'}}]})};}});
 await r.configure({enabled:true,apiKey:'test-key'});r.enqueue({userId:'u1',name:'小明',text:'老板知道吗？'});await r.queue;const first=engine.utterances.at(-1).text;
 r.last=0;r.userTimes.clear();r.enqueue({userId:'u1',name:'小明',text:'工资多少？'});await r.queue;
 assert.notEqual(first,engine.utterances.at(-1).text);assert.equal(calls[0].body.model,'DS-V4.1-Flash');assert.ok(calls[0].body.messages[0].content.includes('幽默'));assert.equal(calls[1].body.messages.length,4);assert.ok(r.status.verified);
});
test('接口错误明确报错，测试不伪装成本地回复，直播链路保留本地回退',async()=>{
 const engine=new Engine(),r=new Replies(engine,{env:{},fetcher:async()=>({ok:false,status:401})});await r.configure({enabled:true,apiKey:'secret'});
 await assert.rejects(r.test({text:'你是谁'}),/API Key/);assert.equal(engine.utterances.length,0);
 r.enqueue({name:'小明',text:'你叫什么名字'});await r.queue;assert.ok(engine.utterances.at(-1).text.includes(engine.config.characterName));assert.ok(r.status.message.includes('本地'));assert.equal(JSON.stringify(r.view()).includes('secret'),false);
});
test('读取模型使用正确鉴权，不发送密钥到重定向目标',async()=>{
 let request;const c=new LLMClient({env:{},fetcher:async(url,opts)=>{request={url,opts};return {ok:true,json:async()=>({data:[{id:'DS-V4.1-Flash'}]})};}});await c.configure({apiKey:'model-key'});
 assert.deepEqual(await c.models(),['DS-V4.1-Flash']);assert.equal(request.opts.headers.Authorization,'Bearer model-key');assert.equal(request.opts.redirect,'error');
});
test('旧版LLM配置迁移为默认档案，快速切换保留各自Key与自定义中转站',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-llm-profiles-')),c=new LLMClient({dataDir,env:{}});await c.init();await c.configure({baseUrl:'https://first.example/v1',model:'first-model',apiKey:'first-secret',enabled:true});
 const first=c.activeProfileId;const created=await c.createProfile('自定义中转站');const second=created.activeProfileId;await c.configure({baseUrl:'https://relay.example/custom/v1',model:'relay-model',apiKey:'relay-secret',enabled:true,style:'自定义风格'});
 assert.notEqual(first,second);assert.equal(c.config.baseUrl,'https://relay.example/custom/v1');await c.selectProfile(first);assert.equal(c.config.model,'first-model');assert.equal(c.config.apiKey,'first-secret');await c.selectProfile(second);assert.equal(c.config.model,'relay-model');assert.equal(c.config.apiKey,'relay-secret');
 const exposed=JSON.stringify(c.profileView());assert.ok(!exposed.includes('first-secret')&&!exposed.includes('relay-secret'));assert.equal(c.profileView().profiles.length,2);
 const restored=new LLMClient({dataDir,env:{}});await restored.init();assert.equal(restored.config.baseUrl,'https://relay.example/custom/v1');assert.equal(restored.config.apiKey,'relay-secret');assert.equal(restored.activeProfileId,second);
});
test('模型档案拒绝空名、无效ID和最后一个档案删除',async()=>{
 const c=new LLMClient({env:{}});await c.init();await assert.rejects(c.createProfile('  '),/名称/);await assert.rejects(c.selectProfile('missing'),/不存在/);await assert.rejects(c.deleteProfile(c.activeProfileId),/至少保留/);
});
