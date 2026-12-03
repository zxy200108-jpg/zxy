import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {AvatarExpressionSettings,AVATAR_EMOTIONS,mapAvatarEmotion} from '../lib/avatar-expressions.mjs';
test('表情映射按当前Rig可用表情校验，回复和礼物事件可独立配置',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-avatar-expressions-')),s=new AvatarExpressionSettings({dataDir});await s.init();const next=await s.configure({replies:{happy:'smug',love:'shy'},events:{follow:'playful',superchat:'starry'}});
 assert.ok(AVATAR_EMOTIONS.includes('smug'));assert.equal(next.mapping.replies.happy,'smug');assert.equal(next.mapping.replies.love,'shy');assert.equal(next.mapping.events.follow,'playful');assert.equal(mapAvatarEmotion('happy',next.mapping,'replies'),'smug');assert.equal(mapAvatarEmotion('follow',next.mapping,'events'),'playful');assert.equal(mapAvatarEmotion('angry',next.mapping,'events'),'angry');
 const restored=new AvatarExpressionSettings({dataDir});await restored.init();assert.equal(restored.mapping.events.superchat,'starry');assert.throws(()=>s.validate({replies:{happy:'not-a-real-emotion'}}));assert.throws(()=>s.validate({unknown:{}}));
});
