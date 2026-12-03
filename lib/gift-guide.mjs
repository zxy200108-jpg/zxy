import {GIFT_PROFILES} from './gift-profiles.mjs';
export function sceneGiftGuide(engine){
 const saved=typeof engine.giftBindings==='function'?engine.giftBindings():null;const profile=saved||GIFT_PROFILES.douyin;const map=profile.map||{};
 const names=k=>(map[k]||[]).join(' / ')||'未绑定';const flower=(profile.switchNames||[]).join(' / ')||'未绑定';
 const lounge=engine.state.broadcastMode==='lounge',snack=engine.config.sceneTheme==='snack'&&!lounge,program=engine.config.sceneTheme==='program'&&!lounge;
 if(program)return '节目按已保存绑定触发：'+(engine.program?.view().items||[]).filter(x=>x.enabled!==false).map(x=>x.title+'：'+(x.trigger==='follow'?'关注':x.trigger==='fanclub'?'加入粉丝团 / '+x.giftNames.join(' / '):x.giftNames.join(' / '))).join('；')+'。爱心 / 小心心在未另绑节目时触发比心爱心特效，其他未绑定节目礼物仍点名感谢，不承诺未绑定表演。';
 const rules=[[names('heart'),lounge?'暖心祝福＋比心':'比心'],[names('beer'),snack?'投喂加餐':lounge?'举杯感谢':engine.workGameActive?'领导巡查':'点名感谢（打工玩法已关闭）'],[names('candy'),snack?'敲头＋翻牌':lounge||engine.workGameActive?'敲头互动':'点名感谢（打工玩法已关闭）'],[names('sunglasses'),snack||lounge?'快乐跳舞':engine.workGameActive?'砸电脑后跳舞':'点名感谢（打工玩法已关闭）']];
 if(engine.config.flowerSwitchEnabled)rules.push([flower,'切换'+(lounge?'回原场景':'到聊天点歌')]);
 return rules.map(([gift,action])=>gift+'：'+action).join('；')+'。所有有效礼物均按平台实际名称感谢；玩法以当前开关和绑定为准。';
}
