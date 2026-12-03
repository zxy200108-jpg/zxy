const clean=v=>String(v??'').trim().slice(0,160);
export class RoomIdentity {
 constructor({webRoomId='',ownerUserId='',ownerSecUid=''}={}){this.expected={webRoomId:clean(webRoomId),ownerUserId:clean(ownerUserId),ownerSecUid:clean(ownerSecUid)};this.session='';this.owner=null;this.rejected=0;this.accepted=0;this.reason='等待目标直播间身份确认';}
 accept(e){
  const x=this.expected,o=e.owner||{},companion=/直播伴侣|livecompanion|live_companion/i.test(e.processName||'');
  const fail=reason=>{this.rejected++;this.reason=reason;return false;};
  if(x.ownerUserId&&o.userId&&o.userId!==x.ownerUserId)return fail('主播ID不匹配，已拒绝其他直播间');
  if(x.ownerSecUid&&o.secUid&&o.secUid!==x.ownerSecUid)return fail('主播SecUid不匹配，已拒绝其他直播间');
  const bound=Boolean(x.ownerUserId||x.ownerSecUid);
  const ownerMatch=Boolean((x.ownerUserId&&o.userId===x.ownerUserId)||(x.ownerSecUid&&o.secUid===x.ownerSecUid));
  if(bound&&!ownerMatch)return fail('缺少已绑定主播身份，不凭房间文字推测');
  if(!bound&&(companion||!e.webRoomId||e.webRoomId!==x.webRoomId))return fail(companion?'直播伴侣房号含义不同，请先绑定目标主播ID或SecUid':'Web房间号缺失或不匹配');
  if(this.owner&&((o.userId&&this.owner.userId&&o.userId!==this.owner.userId)||(o.secUid&&this.owner.secUid&&o.secUid!==this.owner.secUid)))return fail('同一连接中主播身份发生变化');
  if(e.room&&this.session&&e.room!==this.session&&!ownerMatch)return fail('直播场次变化且未确认主播身份，请重新连接');
  if(e.room)this.session=e.room;if(o.userId||o.secUid)this.owner={userId:o.userId||'',secUid:o.secUid||''};
  this.accepted++;this.reason=ownerMatch?'已按绑定主播确认房间':'已按浏览器Web房间号确认';return true;
 }
 view(){return {verified:this.accepted>0,accepted:this.accepted,rejected:this.rejected,roomSessionId:this.session,reason:this.reason};}
}
