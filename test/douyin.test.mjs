import test from 'node:test';
import assert from 'node:assert/strict';
import {DouyinEvents,GIFT_MAP,roomNumber,validateGiftMap} from '../lib/douyin-events.mjs';
import {Douyin} from '../lib/douyin.mjs';
import {Engine} from '../lib/engine.mjs';
import {Replies,localReply} from '../lib/replies.mjs';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
test('直播间输入与礼物映射严格校验',()=>{
 assert.equal(roomNumber('https://live.douyin.com/123456?x=1'),'123456');assert.equal(roomNumber('123456'),'123456');
 for(const v of ['https://example.com/123','https://live.douyin.com.evil.test/123','file:///123'])assert.throws(()=>roomNumber(v));
 assert.throws(()=>validateGiftMap({...GIFT_MAP,beer:['爱心']}));assert.equal(validateGiftMap({...GIFT_MAP,beer:['id:123']}).beer[0],'id:123');
});
test('连击按增量统计，终结包与重连不重复触发技能，昵称相同的观众不混淆',()=>{
 const n=new DouyinEvents();const raw={type:'gift',room:'123',id:'1',userId:'user-a',name:'观众',giftId:'9',giftName:'真好看',giftIconUrl:'https://p3-webcast.douyinpic.com/gift.png',combo:true,groupId:'77',repeatCount:1};
 const first=n.normalize(raw);assert.equal(first.count,1);assert.equal(first.triggerSkill,true);assert.equal(first.gift,'sunglasses');assert.equal(first.giftIconUrl,raw.giftIconUrl);assert.equal(n.normalize({...raw,id:'untrusted',combo:false,giftIconUrl:'https://evil.example/gift.png'}).giftIconUrl,undefined);
 assert.equal(n.normalize(raw),null);const next=n.normalize({...raw,id:'2',repeatCount:5});assert.equal(next.count,4);assert.equal(next.triggerSkill,false);
 assert.equal(n.normalize({...raw,id:'3',repeatCount:5,repeatEnd:true}),null);
 const restored=new DouyinEvents(n.serialize());assert.equal(restored.normalize({...raw,id:'4',repeatCount:5}),null);
 assert.equal(restored.normalize({...raw,id:'5',userId:'user-b',repeatCount:1}).count,1);
  const noGroup=n.normalize({...raw,id:'6',groupId:'0'});assert.equal(noGroup.count,1);assert.equal(noGroup.triggerSkill,true);assert.equal(noGroup.comboGroupMissing,true);
  assert.equal(n.normalize({...raw,id:'6',groupId:'0',repeatCount:3}).count,2);
  assert.equal(n.normalize({...raw,id:'6',groupId:'0',repeatCount:3,repeatEnd:true}),null);
});
test('真好看礼物触发跳舞，点歌场景直接跳舞，旧墨镜名称不再触发',()=>{
 const n=new DouyinEvents(),office=new Engine();office.start();const mapped=n.normalize({type:'gift',room:'123',id:'pretty-office',name:'小明',giftName:'真好看',giftId:'19'});assert.equal(mapped.gift,'sunglasses');office.event(mapped);assert.equal(office.state.mode,'repairing');office.tick(office.state.modeRemaining+.1);assert.equal(office.state.mode,'dancing');
 const lounge=new Engine();lounge.setBroadcastMode('lounge');lounge.start();const event=n.normalize({type:'gift',room:'123',id:'pretty-lounge',name:'小明',giftName:'真好看',giftId:'19'});lounge.event(event);assert.equal(lounge.state.mode,'dancing');assert.equal(lounge.state.smash,null);
 assert.equal(n.normalize({type:'gift',room:'123',id:'old-glasses',name:'小明',giftName:'墨镜',giftId:'20'}).gift,'thanks');
});
test('旧版墨镜映射自动更新为真好看，官方礼物图标本机保存并恢复',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-douyin-icons-'));await writeFile(path.join(dataDir,'douyin-settings.json'),JSON.stringify({giftMap:{heart:['爱心','小心心'],beer:['啤酒'],candy:['棒棒糖'],sunglasses:['墨镜']}}));const d=new Douyin({root:process.cwd(),dataDir,handle(){}});d.check=async()=>true;await d.init();assert.deepEqual(d.config.giftMap.sunglasses,['真好看']);assert.deepEqual(JSON.parse(await readFile(path.join(dataDir,'douyin-settings.json'),'utf8')).giftMap.sunglasses,['真好看']);await d.ingest({type:'gift',room:'123',id:'icon-1',name:'小明',giftId:'19',giftName:'真好看',giftIconUrl:'https://p3-webcast.douyinpic.com/gift.png'});assert.equal(d.view().giftIcons[0].url,'https://p3-webcast.douyinpic.com/gift.png');const restored=new Douyin({root:process.cwd(),dataDir,handle(){}});restored.check=async()=>true;await restored.init();assert.equal(restored.view().giftIcons[0].name,'真好看');await d.stop();await restored.stop();
});
test('普通礼物点名感谢，无技能；四种技能映射和昵称感谢均完整',()=>{
 const n=new DouyinEvents(),e=new Engine();e.configure({autoPatrol:false,flowerSwitchEnabled:false});e.start();
 const rose=n.normalize({type:'gift',room:'123',id:'rose',name:'小明',giftName:'玫瑰',giftId:'rose',repeatCount:2});e.event(rose);assert.equal(e.state.mode,'working');assert.equal(e.state.gifts,2);assert.ok(e.utterances.at(-1).text.includes('谢谢小明送来的2个玫瑰'));
 for(const [gift,aliases] of Object.entries(GIFT_MAP)){const engine=new Engine();engine.configure({autoPatrol:false});engine.start();const event=n.normalize({type:'gift',room:'123',id:gift,name:'小红',giftName:aliases[0],giftId:gift,repeatCount:1});engine.event(event);assert.ok(engine.utterances.some(x=>gift==='candy'?x.text==='讨厌！别敲我了！':x.text.includes('谢谢小红')));assert.equal(event.gift,gift);}
});
test('跳舞中礼物排队且重启保留，旧事件不重复计数',()=>{
 const e=new Engine();e.configure({autoPatrol:false});e.start();e.event({type:'gift',gift:'sunglasses',name:'小明',id:'glass'});e.tick(e.state.modeRemaining+.1);assert.equal(e.state.mode,'dancing');
 e.event({type:'gift',gift:'candy',name:'小红',id:'candy'});assert.equal(e.state.mode,'dancing');assert.equal(e.skillQueue.length,1);
 const restored=new Engine({saved:e.serialize()});assert.equal(restored.skillQueue.length,1);assert.equal(restored.event({type:'gift',gift:'candy',name:'小红',id:'candy'}).duplicate,true);
 e.tick(e.state.modeRemaining+.1);assert.equal(e.state.mode,'stunned');assert.equal(e.skillQueue.length,0);
});
test('弹幕按内容回复并称呼昵称，接口失败使用本地回复，突发消息有界',async()=>{
 const e=new Engine();assert.ok(localReply({name:'小李',text:'你叫什么名字'},e).includes(e.config.characterName));
 const r=new Replies(e,{env:{FISH_LLM_BASE_URL:'https://example.test/v1',FISH_LLM_MODEL:'test'},fetcher:async()=>{throw new Error('offline');}});
 assert.equal(r.enqueue({name:'小李',text:'怎么玩',source:'test'}),true);assert.equal(r.enqueue({name:'小李',text:'怎么玩',source:'test'}),false);await r.queue;assert.ok(e.utterances.at(-1).text.includes('小李'));assert.ok(e.utterances.at(-1).text.includes('棒棒糖'));assert.ok(r.status.message.includes('本地'));
});

test('真实平台你最好看和大啤酒映射原玩法，口播保留真实礼物名',()=>{
 for(const [giftName,kind,mode]of [['你最好看','sunglasses','repairing'],['大啤酒','beer','working']]){const n=new DouyinEvents(),e=new Engine();e.configure({autoPatrol:false});e.start();const event=n.normalize({type:'gift',room:'26148030102',id:'real-'+kind,giftId:kind==='sunglasses'?'3481':'2',giftName,name:'验证观众'});assert.equal(event.gift,kind);e.event(event);assert.equal(e.state.mode,mode);assert.ok(e.utterances.some(x=>x.text.includes(giftName)));if(kind==='sunglasses'){assert.ok(e.state.smash);e.tick(e.state.modeRemaining+.1);assert.equal(e.state.mode,'dancing');}}
});
