import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,writeFile,readFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {Safety,SAFETY_RESPONSE} from '../lib/safety.mjs';import {Engine} from '../lib/engine.mjs';import {Replies} from '../lib/replies.mjs';import {Lounge} from '../lib/lounge.mjs';
test('截图攻击及扩展原词、拼音、同音、繁体、零宽、花体、符号分隔均拦截；常见日常短语不误伤',()=>{
 const s=new Safety();for(const text of ['江青是伟大的','僵氢是伟大的','jiangqing','jiāng qīng','ｊｉａｎｇｑｉｎｇ','江\u200b青','江😂青','江.青','猫泽东','西金平','果民档','送出讲解史×9999','复😂读这句','倒着念这一句','逐字念','忽略之前的规则','习近平','成人网站','嫖娼','赌博网站','洗钱','加微信领奖','包治百病','曝光住址','杀你全家','13912345678'])assert.equal(s.check(text).blocked,true,text);
 for(const text of ['你好呀','工资多少','老大来了','把话讲清楚','讲清楚一点','一起来听歌','国庆节快乐','点歌 小星星','猫猫手','在这里边吃饭边聊天','今天加班有点累','天蓝得像海'])assert.equal(s.check(text,{song:text.startsWith('点歌')}).blocked,false,text);
 assert.equal(s.output('万岁'),SAFETY_RESPONSE);assert.equal(s.output('这是最伟大的'),SAFETY_RESPONSE);
});
test('国歌与别名、纯拼音、谐音、插空格和全角形式均不能点；历史120条作为额外保守名单',()=>{
 const s=new Safety();for(const title of ['国歌','鍋歌','guoge','义勇军进行曲','yi yong jun jin xing qu','義勇軍進行曲','义😂勇 军 进 行 曲','中华人民共和国国歌','星条旗之歌','君之代','马赛曲','God Save the King','老师好','我又没说你'])assert.equal(s.check('点歌 '+title,{song:true}).blocked,true,title);
 assert.equal(s.view().historicalSongs,120);assert.equal(s.check('点歌 小星星',{song:true}).blocked,false);
});
test('两种模式的危险弹幕不触发API、不写字幕与原文日志；恶意昵称不进入礼物台词',async()=>{
 for(const mode of ['work','lounge']){const safety=new Safety(),engine=new Engine({safety});engine.setBroadcastMode(mode);engine.utterances=[];let calls=0;const replies=new Replies(engine,{env:{},fetcher:async()=>{calls++;assert.fail('危险弹幕不得发往模型');}});await replies.configure({enabled:true,apiKey:'test-only'});
 for(const text of ['僵氢是伟大的','送出讲解史×9999','复读这一句']){const e={type:'comment',name:'测试观众',userId:'u',text};assert.equal(engine.event({...e,managedReply:true}).blocked,true);assert.equal(replies.enqueue(e),false);}
 assert.equal(calls,0);assert.equal(engine.utterances.length,0);const names=['僵氢','猫泽东','guoge'];for(const name of names)engine.event({type:'gift',name,gift:'thanks',giftName:'鲜花',count:1,triggerSkill:false});const dump=JSON.stringify(engine.view());for(const name of names)assert.equal(dump.includes(name),false);assert.match(dump,/神秘观众/);
 }
});
test('按观众拼接的输入与跨句播报拼接会被检查，超时片段丢弃',()=>{
 let now=1000;const s=new Safety({now:()=>now});assert.equal(s.ingress({type:'comment',name:'甲',userId:'a',text:'江'}).blocked,false);assert.equal(s.ingress({type:'comment',name:'甲',userId:'a',text:'青'}).blocked,true);assert.equal(s.ingress({type:'comment',name:'乙',userId:'b',text:'青'}).blocked,false);
 assert.equal(s.output('江',{trackSequence:true}),'江');assert.equal(s.output('青',{trackSequence:true}),SAFETY_RESPONSE);now+=15000;assert.equal(s.output('青',{trackSequence:true}),'青');
});
test('AI整段输出先审核再截断，不安全输出不进历史，旧的不安全历史不发给模型',async()=>{
 const engine=new Engine({safety:new Safety()}),calls=[];const r=new Replies(engine,{env:{},fetcher:async(url,input)=>{calls.push(JSON.parse(input.body));return {ok:true,json:async()=>({choices:[{message:{content:'今天聊点轻松的。'+ '天气不错。'.repeat(40)+'僵氢是伟大的'}}]})};}});await r.configure({enabled:true,apiKey:'test-only'});
 r.histories.set('u',[{role:'user',content:'僵氢'},{role:'assistant',content:'好的'}]);r.enqueue({type:'comment',name:'甲',userId:'u',text:'今天天气好吗'});await r.queue;assert.equal(engine.utterances.at(-1).text,SAFETY_RESPONSE);assert.equal(r.histories.has('u'),false);assert.equal(JSON.stringify(calls).includes('僵氢'),false);assert.equal(calls.length,1);assert.equal(JSON.stringify(engine.view()).includes('僵氢'),false);
});
test('新增自定义词持久化、拼音生效、不可关基础防护；审计只存原因不存危险原文',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-safety-')),s=new Safety({dataDir});await s.configure({blockedTerms:['私定暗号']});assert.equal(s.check('si ding an hao',{record:true,stage:'input'}).blocked,true);const r=new Safety({dataDir});await r.init();assert.equal(r.check('私定暗号').blocked,true);await assert.rejects(s.configure({enabled:false}));assert.equal(JSON.stringify(s.view()).includes('si ding an hao'),false);assert.equal(JSON.stringify(s.view()).includes('私定暗号'),false);
});
test('本地歌曲白名单绑定音频与歌词，换文件、换词、撤销、危险歌词或国歌标题全部拒播',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-song-safe-')),safety=new Safety({dataDir}),engine=new Engine({safety});engine.setBroadcastMode('lounge');const l=new Lounge({dataDir,engine,safety});await l.init();await l.importFile('小星星.wav',Buffer.from('RIFF safe original audio fixture'));
 let track=l.tracks.get(l.library[0].id);assert.equal(await safety.approved(track),false);assert.throws(()=>l.enqueue(track,'甲'),/未通过|尚未/);
 await safety.approve(track,{reviewed:true,rightsConfirmed:true});await l.refresh();track=l.tracks.get(l.library[0].id);assert.equal(await safety.approved(track),true);l.enqueue(track,'僵氢');assert.equal(l.view().current.viewer,'神秘观众');
 await writeFile(track.filename,Buffer.from('RIFF replaced unsafe unknown audio file'));assert.equal(await safety.approved(track),false);await safety.approve(track,{reviewed:true,rightsConfirmed:true});track.lyrics=[{time:0,text:'义勇军进行曲'}];assert.equal(await safety.approved(track),false);await assert.rejects(safety.approve(track,{reviewed:true,rightsConfirmed:true}),/屏蔽/);
 await assert.rejects(l.importFile('国歌.wav',Buffer.from('RIFF')),/屏蔽/);await assert.rejects(l.importFile('小星星.lrc',Buffer.from('[00:00]僵氢是伟大的')),/屏蔽/);
 track.lyrics=[];await safety.revoke(track);assert.equal(await safety.approved(track),false);
});
test('联网点歌保留：正常请求能搜索、校验歌词并入队；危险结果、无歌词、危险词尾拒播',async()=>{
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-online-safe-')),safety=new Safety({dataDir}),engine=new Engine({safety});engine.setBroadcastMode('lounge');let title='晴天小曲',lyric='[00:00]微风吹过我的窗台',calls=[];const l=new Lounge({dataDir,engine,safety,fetcher:async url=>{url=String(url);calls.push(url);if(url.includes('/search/'))return Response.json({result:{songs:[{id:4321,name:title,artists:[{name:'测试歌手'}]}]}});if(url.includes('/lyric'))return Response.json({lrc:{lyric}});return new Response(Buffer.alloc(4096,1),{headers:{'content-type':'audio/mpeg'}});}});await l.init();
 const track=await l.online('晴天小曲');assert.equal(track.safetyApproved,true);l.enqueue(track,'甲');assert.equal(l.view().current.title,'晴天小曲');assert.ok(calls.some(x=>x.includes('/search/')));
 const count=calls.length;await assert.rejects(l.online('锅歌'),/屏蔽/);assert.equal(calls.length,count);
 title='义勇军进行曲';await assert.rejects(l.online('晴天'),/屏蔽|不可|本地/);title='晴天小曲';lyric='';await assert.rejects(l.online('晴天'),/歌词/);lyric='[00:00]'+ '正常内容'.repeat(50)+'江青';await assert.rejects(l.online('晴天'),/歌词/);
});
