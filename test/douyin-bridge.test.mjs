import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Douyin} from '../lib/douyin.mjs';
function child(){const c=new EventEmitter();c.stdin=new PassThrough();c.stdout=new PassThrough();c.stderr=new PassThrough();c.kill=()=>c.emit('close',0);return c;}
test('连接只在接收进程确认后生效，断开后旧回调不能恢复连接',async()=>{
 const tmp=await mkdtemp(path.join(os.tmpdir(),'fish-douyin-'));let process;const received=[];
 const p=new Douyin({root:tmp,dataDir:tmp,handle:e=>received.push(e),spawnProcess:()=>process=child()});
 await p.configure({room:'123456',cookie:'private-cookie'});p.state.dependency='ready';p.connect();assert.equal(p.state.state,'connecting');assert.equal(JSON.stringify(p.view()).includes('private-cookie'),false);
 process.stdout.write(JSON.stringify({kind:'status',state:'connected',message:'connected'})+'\n');assert.equal(p.state.state,'connected');
 process.stdout.write(JSON.stringify({kind:'event',event:{type:'comment',room:'123456',id:'1',name:'小明',text:'你好',userId:'9',timestamp:Math.floor(Date.now()/1000)}})+'\n');await p.queue;assert.equal(received.length,1);assert.equal(received[0].name,'小明');
 p.disconnect();assert.equal(p.state.state,'disconnected');process.stdout.write(JSON.stringify({kind:'status',state:'connected'})+'\n');assert.equal(p.state.state,'disconnected');await p.stop();
});
test('离线联调走真实映射链，不设置真实连接状态',async()=>{
 const tmp=await mkdtemp(path.join(os.tmpdir(),'fish-test-events-')),received=[];
 const p=new Douyin({root:tmp,dataDir:tmp,handle:e=>received.push(e)});
 const raw={type:'gift',room:'offline-test',id:'1',name:'小红',giftName:'啤酒',giftId:'1',repeatCount:1};
 await p.ingest(raw,'test');assert.equal(p.state.state,'disconnected');assert.equal(received[0].source,'test');assert.equal(received[0].gift,'beer');assert.equal((await p.ingest(raw,'test')).duplicate,true);await p.stop();
});

test('接收进程意外退出自动恢复，旧进程回调无效；主动断开停止重连',async()=>{
 const tmp=await mkdtemp(path.join(os.tmpdir(),'fish-recover-')),children=[],received=[];
 const p=new Douyin({root:tmp,dataDir:tmp,handle:e=>received.push(e),restartDelayMs:5,spawnProcess:()=>{const c=child();children.push(c);return c;}});
 await p.configure({room:'123456',networkMode:'direct'});p.state.dependency='ready';p.connect();children[0].emit('close',1);assert.equal(p.state.state,'reconnecting');
 await new Promise(r=>setTimeout(r,20));assert.equal(children.length,2);children[0].stdout.write('{"kind":"status","state":"connected"}\n');assert.equal(p.state.state,'reconnecting');
 children[1].stdout.write('{"kind":"status","state":"connected","transport":"direct","message":"connected"}\n');assert.equal(p.state.state,'connected');
 p.disconnect();await new Promise(r=>setTimeout(r,20));assert.equal(children.length,2);assert.equal(p.state.state,'disconnected');await p.stop();
});
test('礼物缺少连击分组和名称时仍通过ID或缓存识别，诊断明确记录失败',async()=>{
 const tmp=await mkdtemp(path.join(os.tmpdir(),'fish-gift-metadata-')),received=[];const p=new Douyin({root:tmp,dataDir:tmp,handle:e=>received.push(e)});
 const raw={type:'gift',room:'123',id:'no-group',name:'小明',userId:'u',giftId:'19',giftName:'真好看',giftIconUrl:'https://p3-webcast.douyinpic.com/gift.png',combo:true,groupId:'0',repeatCount:1};
 await p.ingest(raw);await p.ingest({...raw,id:'from-catalog',giftName:'',repeatCount:2});assert.equal(received[1].giftName,'真好看');assert.equal(received[1].gift,'sunglasses');
 assert.equal((await p.ingest(raw)).duplicate,true);await assert.rejects(()=>p.ingest({...raw,id:'bad-count',repeatCount:-1}),/数量/);
 await p.ingest({...raw,id:'unknown',combo:false,giftName:'',giftId:'9999'});assert.equal(received.at(-1).giftName,'礼物 #9999');
 const d=p.view().giftDiagnostics;assert.equal(d.packets,5);assert.equal(d.accepted,3);assert.equal(d.duplicates,1);assert.equal(d.failed,1);await p.stop();
});

test('已登录但没有新消息显示waiting，不能伪装事件接收；聚焦复用采集窗口',async()=>{const tmp=await mkdtemp(path.join(os.tmpdir(),'fish-waiting-'));let c;const p=new Douyin({root:tmp,dataDir:tmp,handle(){},spawnProcess:()=>c=child()});await p.configure({room:'123',captureMode:'dom'});p.state.dependency='ready';p.connect();let sent='';c.stdin.on('data',b=>sent+=b);c.stdout.write(JSON.stringify({kind:'status',state:'waiting',message:'已登录，等待消息'})+String.fromCharCode(10));c.stdout.write(JSON.stringify({kind:'health',collector:{authenticated:true,pageReady:true,observerReady:true,mode:'dom'},protocol:{}})+String.fromCharCode(10));assert.equal(p.view().state,'waiting');assert.equal(p.view().authStatus,'session-present');assert.equal(p.view().giftReception,'unverified');assert.equal(p.state.received,0);assert.equal(p.focusCollector(),true);await new Promise(r=>setImmediate(r));assert.match(sent,/focus/);p.disconnect();await p.stop();});
