import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {AvatarExpressionSettings} from '../lib/avatar-expressions.mjs';import {LoungeAvatar} from '../lib/lounge-avatar.mjs';import {chooseAvatar} from '../public/lounge-avatar-policy.js';import {Engine} from '../lib/engine.mjs';
test('海底点歌角色使用独立真实动作目录映射，持久化后礼物及回复均生效',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-lounge-map-')),s=new AvatarExpressionSettings({dataDir});await s.init();await s.configure({lounge:{replies:{happy:'preset:cat'},events:{heart:'preset:ketchup',follow:'none'}}});
 const restored=new AvatarExpressionSettings({dataDir});await restored.init();assert.equal(restored.mapping.lounge.events.heart,'preset:ketchup');assert.ok(restored.view().loungeItems.some(x=>x.id==='preset:cat'));assert.throws(()=>s.validate({lounge:{events:{heart:'not-a-real-action'}}}));
 const engine=new Engine();engine.setBroadcastMode('lounge');const avatar=new LoungeAvatar({publicDir:path.resolve('public'),dataDir,engine,mapping:()=>restored.mapping.lounge});await avatar.init();avatar.handle({type:'gift',gift:'heart'});assert.equal(avatar.cue.itemId,'preset:ketchup');avatar.handle({type:'follow'});assert.equal(avatar.cue.itemId,'preset:normal');avatar.cue=null;
 const cue=chooseAvatar({state:engine.state,config:engine.config,playback:{text:'你好呀',emotion:'happy'},system:{avatarExpressions:s.view()}},avatar.items);assert.equal(cue.id,'preset:cat');
});
