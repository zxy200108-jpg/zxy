import test from 'node:test';import assert from 'node:assert/strict';import {EventEmitter} from 'node:events';import {PassThrough} from 'node:stream';
import {DouyinAuth,hasDouyinSession} from '../lib/douyin-auth.mjs';
test('扫码登录仅在本机回调保存凭据，公开状态不包含Cookie且失败不会误报成功',async()=>{
 const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};let saved='';
 const a=new DouyinAuth({root:process.cwd(),dataDir:process.cwd(),spawnProcess:()=>child,onCookie:async c=>saved=c});a.start();child.stdout.write(JSON.stringify({kind:'credentials',cookie:'sessionid=private-login'})+'\n');await a.pending;assert.equal(saved,'sessionid=private-login');assert.equal(a.view().state,'ready');assert.equal(JSON.stringify(a.view()).includes('private-login'),false);child.emit('close');await a.stop();assert.ok(hasDouyinSession(saved));assert.equal(hasDouyinSession('ttwid=guest'),false);
});
