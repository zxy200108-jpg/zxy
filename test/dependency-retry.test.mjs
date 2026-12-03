import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {Douyin} from '../lib/douyin.mjs';
test('依赖失败报告实际原因，支持修复后重新检查',async()=>{
 const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
 const p=new Douyin({root:'.',dataDir:'.',handle:()=>{},spawnProcess:()=>{queueMicrotask(()=>{child.stderr.write('ModuleNotFoundError: No module named mini_racer');child.emit('close',1);});return child;}});
 await p.check();assert.equal(p.state.dependency,'missing');assert.match(p.state.message,/mini_racer/);
});
