import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {PlatformEventRules,EVENT_CAPABILITIES} from '../lib/platform-event-rules.mjs';import {Engine} from '../lib/engine.mjs';
test('关注/进场/粉丝团/醒目留言按平台映射、冷却去重并接入台词队列',async()=>{
 let now=1000;const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-event-rules-')),rules=new PlatformEventRules({dataDir,now:()=>now}),engine=new Engine();await rules.init();let calls=0;const replies={enqueue(e){calls++;assert.equal(e.type,'comment');assert.equal(e.eventKind,'superchat');return true;}};
 assert.equal(rules.handle({type:'follow',name:'小明',userId:'u1'},'douyin',engine,replies),true);assert.match(engine.utterances.at(-1).text,/小明关注/);assert.equal(rules.handle({type:'follow',name:'小明',userId:'u1'},'douyin',engine,replies),true);assert.equal(engine.utterances.length,1);
 now+=13000;rules.handle({type:'enter',name:'小红',userId:'u2'},'bilibili',engine,replies);assert.match(engine.utterances.at(-1).text,/小红/);
 rules.handle({type:'member',name:'小蓝',userId:'u3'},'bilibili',engine,replies);assert.match(engine.utterances.at(-1).text,/小蓝加入/);
 rules.handle({type:'superchat',name:'观众',userId:'u4',text:'请唱歌'},'bilibili',engine,replies);assert.equal(calls,1);
 rules.handle({type:'follow',name:'路人',userId:'u5'},'kuaishou',engine,replies);assert.equal(engine.utterances.at(-1).eventKind,undefined);
 assert.deepEqual(EVENT_CAPABILITIES.kuaishou,[]);
});
test('平台事件规则按平台独立持久化；关闭感谢或设置模板均生效且不接受注入字段',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-event-settings-')),a=new PlatformEventRules({dataDir});await a.init();const view=await a.configure('douyin',{follow:{enabled:false,cooldownSeconds:0,template:'谢谢{name}',aiReply:false}});assert.equal(view.profiles.douyin.follow.enabled,false);assert.equal(view.profiles.bilibili.follow.enabled,true);
 const b=new PlatformEventRules({dataDir});await b.init();assert.equal(b.view().profiles.douyin.follow.enabled,false);assert.equal(b.view().profiles.bilibili.follow.enabled,true);await assert.rejects(b.configure('kuaishou',{superchat:EVENT_CAPABILITIES.bilibili}));await assert.rejects(b.configure('douyin',{follow:{...view.profiles.douyin.follow,script:'bad'}}));await assert.rejects(b.configure('douyin',{follow:{...view.profiles.douyin.follow,template:'没有名字'}}));
});
