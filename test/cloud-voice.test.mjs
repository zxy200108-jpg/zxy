import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,stat} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {CloudVoice,CLOUD_VOICE_DEFAULTS,VOICE_ENDPOINT,voiceRequest,gptSovitsRequest,validateGptSovitsUrl,validateVoiceSettings,readVoiceStream} from '../lib/cloud-voice.mjs';
const mp3=Buffer.concat([Buffer.from('ID3'),Buffer.alloc(125,1)]);
const audioResponse=()=>new Response('event: message\ndata: '+JSON.stringify({code:0,data:mp3.toString('base64')})+'\n\ndata: '+JSON.stringify({code:20000000,message:'OK'})+'\n\n');
async function fixture(fetcher=async()=>audioResponse()){
 const dataDir=await mkdtemp(path.join(os.tmpdir(),'fish-cloud-')),audioDir=path.join(dataDir,'audio');await mkdir(audioDir);let edgeCalls=0;
 const edgeSpeech=async p=>{edgeCalls++;await writeFile(p.output,mp3);return {ok:true};};const edgeStatus=()=>({available:true,checking:false,message:'Edge ready'});
 return {dataDir,audioDir,edgeStatus,edgeSpeech,get edgeCalls(){return edgeCalls;},service:new CloudVoice({dataDir,audioDir,fetcher,edgeSpeech,edgeStatus})};
}
test('清理只删除助手合成音频并报告释放量，保留音色库和其他音频',async()=>{
 const f=await fixture(),s=f.service,generated=Buffer.alloc(128,1),protectedAudio=Buffer.from('voice reference');
 await writeFile(path.join(f.audioDir,'speech-preview.wav'),generated);await writeFile(path.join(f.audioDir,'fallback-preview.mp3'),generated);await writeFile(path.join(f.audioDir,'reference.wav'),protectedAudio);await writeFile(path.join(f.audioDir,'voices.json'),'{"profiles":[]}');
 assert.deepEqual(await s.cacheStats(),{count:2,bytes:256});const result=await s.clearCache();assert.equal(result.removedCount,2);assert.equal(result.removedBytes,256);assert.equal(result.count,0);assert.equal(result.bytes,0);assert.equal((await readFile(path.join(f.audioDir,'reference.wav'))).toString(),'voice reference');assert.equal(await readFile(path.join(f.audioDir,'voices.json'),'utf8'),'{"profiles":[]}');
 await assert.rejects(stat(path.join(f.audioDir,'speech-preview.wav')),{code:'ENOENT'});
});
const settings={voiceName:'zh-CN-XiaoxiaoNeural',speechRate:1,voicePitch:6};
test('云端语音密钥持久化但不进入公开视图，空值保留、显式清除，缺凭据不可启用',async()=>{
 const f=await fixture(),s=f.service;assert.equal(s.view().provider,'edge');await assert.rejects(()=>s.configure({provider:'volcengine'}),/API Key/);
 await s.configure({apiKey:'private-test-key'});assert.equal(JSON.stringify(s.view()).includes('private-test-key'),false);await s.configure({apiKey:''});assert.equal(s.config.apiKey,'private-test-key');
 const r=new CloudVoice({...f,fetcher:async()=>audioResponse()});await r.init();assert.equal(r.config.apiKey,'private-test-key');await r.configure({clearKey:true});assert.equal(r.view().hasKey,false);
 assert.throws(()=>validateVoiceSettings({apiKey:'bad\r\nheader'}));assert.throws(()=>validateVoiceSettings({speechRate:101}));assert.throws(()=>validateVoiceSettings({speaker:'中文名字'}));assert.throws(()=>validateVoiceSettings({baseUrl:'https://example.invalid'}));
});
test('豆包2.0通过独立context表达情绪，不修改正文；1.0和复刻不发送不兼容的2.0指令',()=>{
 const c={...CLOUD_VOICE_DEFAULTS,provider:'volcengine'};const body=voiceRequest({text:'讨厌！别敲我了！',emotion:'angry'},c);assert.equal(body.req_params.text,'讨厌！别敲我了！');assert.match(JSON.parse(body.req_params.additions).context_texts[0],/生气/);assert.equal(body.req_params.audio_params.format,'mp3');
 const old=voiceRequest({text:'你好',emotion:'happy'},{...c,resourceId:'seed-tts-1.0'});assert.equal(old.req_params.audio_params.emotion,'happy');assert.equal(JSON.parse(old.req_params.additions).context_texts,undefined);
 const clone=voiceRequest({text:'你好',emotion:'happy'},{...c,resourceId:'seed-icl-2.0'});assert.equal(JSON.parse(clone.req_params.additions).context_texts,undefined);
});
test('真实协议请求使用官方固定地址和API Key头，SSE分块重组完成后落盘；缓存包含音色情绪',async()=>{
 const calls=[],f=await fixture(async(url,opts)=>{calls.push({url,opts});return audioResponse();}),s=f.service;await s.configure({apiKey:'test-key',provider:'volcengine'});
 const item={text:'你好呀',emotion:'happy'},a=await s.render(item,settings);assert.equal(a.provider,'volcengine');assert.equal(calls[0].url,VOICE_ENDPOINT);assert.equal(calls[0].opts.headers['X-Api-Key'],'test-key');assert.equal(calls[0].opts.headers['X-Api-Resource-Id'],'seed-tts-2.0');assert.equal(calls[0].opts.redirect,'error');assert.ok(calls[0].opts.signal);assert.deepEqual(await readFile(path.join(f.audioDir,path.basename(a.url))),mp3);
 assert.equal(s.view().verified,true);assert.equal((await s.render(item,settings)).url,a.url);assert.equal(calls.length,1);
 await s.render({...item,emotion:'angry'},settings);assert.equal(calls.length,2);await s.configure({speaker:'another_voice'});await s.render(item,settings);assert.equal(calls.length,3);
 assert.equal(f.edgeCalls,0);
});
test('旧版AppID与Token鉴权、请求ID与资源头正确，接口错误和密钥不进入错误信息',async()=>{
 let request;const f=await fixture(async(url,opts)=>{request=opts;return new Response(JSON.stringify({code:45000000,message:'token-is-secret leaked in provider error'}));}),s=f.service;
 await s.configure({authMode:'legacy',appId:'123',accessToken:'token-is-secret',provider:'volcengine'});
 await assert.rejects(()=>s.render({text:'测试'},settings,{strict:true,force:true}),/资源 ID/);assert.equal(request.headers['X-Api-App-Id'],'123');assert.equal(request.headers['X-Api-Access-Key'],'token-is-secret');assert.equal(request.headers['X-Api-Key'],undefined);assert.equal(request.headers['X-Api-Request-Id'].length,36);
 assert.equal(JSON.stringify(s.view()).includes('token-is-secret'),false);assert.equal(f.edgeCalls,0);
});
test('云端失败自动备用明确标记，不把备用音频缓存成云端；真实试听从不备用',async()=>{
 let calls=0;const f=await fixture(async()=>{calls++;return new Response(null,{status:401});}),s=f.service;await s.configure({apiKey:'secret',provider:'volcengine'});const item={text:'你好',emotion:'happy'};
 const first=await s.render(item,settings);assert.equal(first.provider,'edge');assert.equal(first.fallback,true);assert.match(first.warning,/鉴权失败/);assert.equal(s.view().verified,false);assert.match(first.url,/fallback-/);
 await s.render(item,settings);assert.equal(calls,2);assert.equal(f.edgeCalls,2);
 await assert.rejects(()=>s.render(item,settings,{strict:true,force:true}),/鉴权失败/);assert.equal(f.edgeCalls,2);
 await s.configure({fallback:false});await assert.rejects(()=>s.render(item,settings),/鉴权失败/);
});
test('SSE数据跨UTF8和换行边界仍能解码，提前断开和结尾错误不接受半段音频',async()=>{
 const payload=': keepalive\r\ndata: '+JSON.stringify({code:0,data:mp3.toString('base64'),message:'中文'})+'\r\n\r\ndata: {"code":20000000}\r\n\r\n',bytes=Buffer.from(payload);
 const stream=new ReadableStream({start(controller){for(let i=0;i<bytes.length;i+=7)controller.enqueue(bytes.subarray(i,i+7));controller.close();}});
 assert.deepEqual(await readVoiceStream(new Response(stream),CLOUD_VOICE_DEFAULTS),mp3);
 await assert.rejects(()=>readVoiceStream(new Response('data: '+JSON.stringify({code:0,data:mp3.toString('base64')})+'\n'),CLOUD_VOICE_DEFAULTS),/提前中断/);
 await assert.rejects(()=>readVoiceStream(new Response('data: '+JSON.stringify({code:0,data:mp3.toString('base64')})+'\ndata: {"code":55000000,"message":"失败"}\n'),CLOUD_VOICE_DEFAULTS),/失败/);
 await assert.rejects(()=>readVoiceStream(new Response('data: {"code":20000000,"data":"PGh0bWw+"}\n'),CLOUD_VOICE_DEFAULTS),/有效音频/);
});
test('缓存按凭据与配置隔离，旧Edge音色库试听不被云端配置覆盖',async()=>{
 let cloudCalls=0;const f=await fixture(async()=>{cloudCalls++;return audioResponse();}),s=f.service;await s.configure({provider:'volcengine',apiKey:'key1'});
 const first=await s.render({text:'一样的话',emotion:'happy'},settings);await s.configure({apiKey:'key2'});const second=await s.render({text:'一样的话',emotion:'happy'},settings);assert.notEqual(first.url,second.url);assert.equal(cloudCalls,2);
 const edge=await s.render({text:'试听原有音色'},settings,{provider:'edge'});assert.equal(edge.provider,'edge');assert.equal(f.edgeCalls,1);assert.equal(cloudCalls,2);
});
test('GPT-SoVITS 使用本机 API v2、用户参考音频和 WAV 响应，可回退 Edge 且缓存隔离',async()=>{
 const ref=path.join(os.tmpdir(),'fish-gpt-reference.wav');await writeFile(ref,Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(8),Buffer.from('WAVE'),Buffer.alloc(1200)]));const calls=[];
 const wav=Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WAVE'),Buffer.alloc(1024)]);
 const f=await fixture(async(url,opts)=>{calls.push({url,opts});return new Response(wav,{status:200,headers:{'content-type':'audio/wav'}});}),s=f.service;
 await s.configure({provider:'gpt-sovits',gptSovitsRefAudioPath:ref,gptSovitsPromptText:'参考音频台词',gptSovitsTextLang:'zh',gptSovitsPromptLang:'zh'});
 const body=gptSovitsRequest({text:'今天也来直播间坐坐。'},s.config);assert.equal(body.text,'今天也来直播间坐坐。');assert.equal(body.ref_audio_path,ref);assert.equal(body.media_type,'wav');
 const first=await s.render({text:'今天也来直播间坐坐。'},settings);assert.equal(first.provider,'gpt-sovits');assert.ok(first.url.endsWith('.wav'));assert.deepEqual(await readFile(path.join(f.audioDir,path.basename(first.url))),wav);assert.equal(calls[0].url,'http://127.0.0.1:9880/tts');assert.equal(calls[0].opts.method,'POST');assert.equal(calls[0].opts.redirect,'error');assert.equal((await s.render({text:'今天也来直播间坐坐。'},settings)).url,first.url);assert.equal(calls.length,1);
 assert.equal(validateGptSovitsUrl('http://localhost:9880/tts'),'http://localhost:9880/tts');assert.throws(()=>validateGptSovitsUrl('http://example.com/tts'));assert.throws(()=>validateGptSovitsUrl('http://127.0.0.1:9880/control?command=exit'));
});
test('GPT-SoVITS 服务离线或返回无效音频时按设置回退Edge，不接受HTML伪装为WAV',async()=>{
 const ref=path.join(os.tmpdir(),'fish-gpt-reference-2.wav');await writeFile(ref,Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(8),Buffer.from('WAVE'),Buffer.alloc(1200)]));
 const failed=await fixture(async()=>{throw new Error('offline');}),s=failed.service;await s.configure({provider:'gpt-sovits',gptSovitsRefAudioPath:ref,fallback:true});const result=await s.render({text:'你好'},settings);assert.equal(result.provider,'edge');assert.equal(result.fallback,true);assert.match(result.warning,/GPT-SoVITS/);
 const bad=await fixture(async()=>new Response('<html/>',{status:200}));await bad.service.configure({provider:'gpt-sovits',gptSovitsRefAudioPath:ref,fallback:false});await assert.rejects(()=>bad.service.render({text:'你好'},settings),/WAV/);
});
test('排队合成固定请求时的晓伊音色，不被后续设置覆盖，缓存也报告真实音色',async()=>{
 const f=await fixture(),calls=[];let release;const gate=new Promise(r=>release=r);f.service.tail=gate;
 f.service.edgeSpeech=async p=>{calls.push({...p});await writeFile(p.output,mp3);};
 const selected={voiceName:'zh-CN-XiaoyiNeural',speechRate:0,voicePitch:0};
 const pending=f.service.render({text:'谢谢小明送来的鲜花'},selected);selected.voiceName='zh-CN-XiaoxiaoNeural';release();
 const result=await pending;assert.equal(calls[0].voice,'zh-CN-XiaoyiNeural');assert.equal(result.voice,'zh-CN-XiaoyiNeural');assert.equal(result.provider,'edge');assert.equal(result.fallback,false);
 const cached=await f.service.render({text:'谢谢小明送来的鲜花'},{...selected,voiceName:'zh-CN-XiaoyiNeural'});assert.equal(cached.voice,'zh-CN-XiaoyiNeural');assert.equal(cached.url,result.url);assert.equal(calls.length,1);
 f.service.edgeSpeech=async()=>{throw Error('network unavailable');};await assert.rejects(()=>f.service.render({text:'另一句'},selected),/network unavailable/);
});
