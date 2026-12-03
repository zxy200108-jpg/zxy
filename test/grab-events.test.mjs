import test from 'node:test';import assert from 'node:assert/strict';
import {grabEvent,domEvent,loopbackWebSocket} from '../lib/grab-events.mjs';
import {DouyinEvents} from '../lib/douyin-events.mjs';
test('BarrageGrab双层JSON精确保留长消息ID，关注粉团与评论分类正确',()=>{
 const packet=JSON.stringify({Type:1,Data:'{"MsgId":9007199254740993123,"User":{"Id":9007199254740993555,"Nickname":"小明"},"Content":"你好","RoomId":"777","WebRoomId":"123"}'});
 const e=grabEvent(packet);assert.equal(e.id,'9007199254740993123');assert.equal(e.userId,'9007199254740993555');assert.equal(e.type,'comment');assert.equal(e.text,'你好');
 assert.equal(grabEvent({Type:4,Data:{User:{Nickname:'关注者'}}}).type,'follow');assert.equal(grabEvent({Type:7,Data:{Type:1}}).memberAction,'upgrade');assert.equal(grabEvent({Type:7,Data:{Type:2}}).type,'member');assert.equal(grabEvent({Type:6,Data:{}}).type,'room_stats');
});
test('第三方礼物增量与累计连击只统计一次，结束包不重播，独立礼物可再触发',()=>{
 const n=new DouyinEvents(),gift={GiftId:'19',GiftName:'真好看',GroupId:'combo1',Combo:true,RoomId:'777',User:{Id:'u',Nickname:'小明'}};
 const first=n.normalize(grabEvent({Type:5,Data:{...gift,MsgId:'1',GiftCount:1,RepeatCount:1}}));assert.equal(first.count,1);assert.equal(first.triggerSkill,true);
 const next=n.normalize(grabEvent({Type:5,Data:{...gift,MsgId:'2',GiftCount:3,RepeatCount:4}}));assert.equal(next.count,3);assert.equal(next.triggerSkill,false);
 assert.equal(n.normalize(grabEvent({Type:5,Data:{...gift,MsgId:'3',GiftCount:0,RepeatCount:4}})),null);
 const again=n.normalize(grabEvent({Type:5,Data:{...gift,MsgId:'4',GroupId:'combo2',GiftCount:1,RepeatCount:1}}));assert.equal(again.count,1);assert.equal(again.triggerSkill,true);
});
test('网页文字识别礼物与数量，观众伪造送礼文本仍是评论',()=>{
 const e=domEvent('小明 送出了 玫瑰 × 3',{id:'dom1'});assert.equal(e.type,'gift');assert.equal(e.giftName,'玫瑰');assert.equal(e.repeatCount,3);
 assert.equal(domEvent('小明：我送出了火箭').type,'comment');assert.equal(domEvent('小明 加入了粉丝团').type,'member');assert.equal(domEvent('小明 关注了主播').type,'follow');assert.equal(domEvent('系统公告不是观众消息'),null);
});
test('弹幕服务地址仅限本机，拒绝凭据、远程地址与无效JSON',()=>{
 assert.equal(loopbackWebSocket('ws://127.0.0.1:8888'),'ws://127.0.0.1:8888/');for(const u of ['https://127.0.0.1','ws://example.com','ws://user:pass@localhost:8888'])assert.throws(()=>loopbackWebSocket(u));assert.throws(()=>grabEvent('invalid'));
});

test('有结构化礼物类型时识别昵称冒号后的礼物，普通观众仿写仍是弹幕',()=>{const text='幕白：送出了 小心心 × 1';assert.equal(domEvent(text).type,'comment');const e=domEvent(text,{kind:'gift',name:'幕白',id:'real-system'});assert.equal(e.type,'gift');assert.equal(e.giftName,'小心心');assert.equal(e.repeatCount,1);assert.equal(domEvent('幕白：送出了 小心心 × 1',{kind:'comment',name:'幕白'}).type,'comment');});
