import {randomUUID} from 'node:crypto';

// Use the same normalizer, deduplication and receiveEvent chain as connected gifts.
export async function testProgramInteraction(input,{program,engine,platform}){
 if(!input||typeof input!=='object'||!['gift','like','egg','comment'].includes(input.action))throw new Error('请选择礼物、点赞、弹幕或下一次彩蛋测试');
 if(!program.active(engine))throw new Error('请先进入节目单场景');
 if(!engine.state.running)throw new Error('节目单已暂停，请先点击开始营业再测试');
 const name=program.text(input.name??'测试观众','测试昵称',24),item=input.action==='gift'?program.items.find(x=>x.id===input.id&&x.enabled!==false):null;
 if(input.action==='comment'){const text=program.text(input.text,'测试弹幕',160);await platform.ingest({type:'comment',id:'program-test-'+randomUUID(),name,userId:'program-lab',text},'test');return {ok:true,message:'测试弹幕已送达，等待生成回复；开启工作台声音后可测试说话嘴型。',program:program.view()};}
 if(input.action==='gift'&&(!item||(!item.giftNames.length&&item.trigger!=='follow')))throw new Error('该节目未启用或尚未绑定礼物');
 if(input.action!=='gift'&&!program.items.some(x=>x.enabled!==false))throw new Error('请先启用至少一个节目');
 const count=input.action==='egg'?program.view().nextEgg-program.likes:(input.count??1);
 if(program.queue.length>=24&&(item||input.action==='egg'||count>=program.view().nextEgg-program.likes))throw new Error('节目队列已满，请先结束或清空队列再测试');
 if(!Number.isSafeInteger(count)||count<1||count>(input.action==='gift'?10000:1000000))throw new Error('测试数量超出允许范围');
 const key=item?.giftNames[0],batchId=randomUUID(),results=[];
 for(let remaining=count;remaining>0;){
  if(!program.active(engine)||!engine.state.running)throw new Error('场景已切换或暂停，测试已停止');
  const amount=Math.min(10000,remaining),raw={type:input.action==='gift'?'gift':'like',id:'program-test-'+batchId+'-'+results.length,name,userId:'program-lab',count:amount};
  if(item?.trigger==='follow'){raw.type='follow';}else if(item)Object.assign(raw,{giftName:key.startsWith('id:')?'测试礼物 #'+key.slice(3):key,giftId:key.startsWith('id:')?key.slice(3):'',repeatCount:amount});
  const result=await platform.ingest(raw,'test');if(result.blocked)throw new Error('测试内容未通过检查');results.push(result);remaining-=amount;
 }
 const p=program.view();return {ok:true,action:input.action,count,batches:results.length,program:p,message:item?(item.trigger==='follow'?'测试关注已送达：':'测试礼物已送达：')+item.title+' 已加入队列':'已增加 '+count.toLocaleString('zh-CN')+' 赞'+(input.action==='egg'?'，点赞彩蛋已加入队列':'')};
}
