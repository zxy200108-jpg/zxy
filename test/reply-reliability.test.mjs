import test from 'node:test';import assert from 'node:assert/strict';
import {Engine} from '../lib/engine.mjs';import {Replies} from '../lib/replies.mjs';
test('不同观众连续弹幕全部入队，同一观众不同问题不被5秒静默丢弃',async()=>{
 const e=new Engine(),r=new Replies(e,{env:{}});const input=[{userId:'a',name:'甲',text:'你好'},{userId:'b',name:'乙',text:'工资多少'},{userId:'a',name:'甲',text:'你叫什么名字'}];
 for(const event of input)assert.equal(r.enqueue(event),true);await r.queue;assert.equal(e.utterances.length,3);assert.equal(r.view().delivery.replied,3);
});
test('某个观众API慢不会堵住其他观众；同一观众上下文仍顺序生成',async()=>{
 const e=new Engine(),r=new Replies(e,{env:{}});r.client.config.enabled=true;const order=[];let release;
 r.client.reply=async(event,engine,history)=>{order.push(event.text);if(event.text==='慢问题')await new Promise(resolve=>release=resolve);if(event.text==='后一个')assert.equal(history.length,2);return event.text+'回复';};
 r.enqueue({userId:'a',name:'甲',text:'慢问题'});r.enqueue({userId:'a',name:'甲',text:'后一个'});r.enqueue({userId:'b',name:'乙',text:'快问题'});
 await new Promise(resolve=>setImmediate(resolve));assert.ok(e.utterances.some(x=>x.text==='快问题回复'));assert.equal(order.includes('后一个'),false);release();await r.queue;assert.equal(e.utterances.length,3);assert.equal(r.view().delivery.pending,0);
});
test('API挂住达到回复预算后及时本地兜底，过迟返回不重复播报',async()=>{
 const e=new Engine(),r=new Replies(e,{env:{},replyTimeoutMs:30});r.client.config.enabled=true;let release;r.client.reply=()=>new Promise(resolve=>release=resolve);
 r.enqueue({userId:'a',name:'甲',text:'你好'});await r.queue;assert.equal(e.utterances.length,1);assert.equal(r.view().delivery.fallback,1);release('迟到的API结果');await new Promise(resolve=>setImmediate(resolve));assert.equal(e.utterances.length,1);
});

test('突发超过队列容量时公开显示未入队数量，重复合并和换模式取消都有计数',async()=>{
 const e=new Engine(),r=new Replies(e,{env:{},maxPending:3,replyTimeoutMs:30});r.client.config.enabled=true;r.client.reply=()=>new Promise(()=>{});
 assert.equal(r.enqueue({name:'甲',text:'问题1'}),true);assert.equal(r.enqueue({name:'甲',text:'问题1'}),false);assert.equal(r.enqueue({name:'乙',text:'问题2'}),true);assert.equal(r.enqueue({name:'丙',text:'问题3'}),true);assert.equal(r.enqueue({name:'丁',text:'问题4'}),false);
 assert.equal(r.view().delivery.overloaded,1);assert.equal(r.view().delivery.duplicates,1);r.generation++;await r.queue;assert.equal(e.utterances.length,0);assert.equal(r.view().delivery.cancelled,3);assert.equal(r.pending,0);
});
