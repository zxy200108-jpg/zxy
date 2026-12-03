const $=id=>document.getElementById(id);
const box=document.createElement('section');box.id='lounge-overlay';box.setAttribute('aria-label','暖灯小客厅聊天点歌场景');
box.innerHTML=`<div class="room-brand"><span>WHALE'S LITTLE ROOM</span><b>大肥鱼的小客厅<i>陪你听歌，慢慢聊天。</i></b></div>
<div class="room-card room-stats"><div class="room-card-label"><span class="room-led"></span><b id="lounge-tag">本鱼营业中</b><small>LIVE ROOM</small></div><dl><div><dt>收到礼物</dt><dd id="lounge-gifts">0 份</dd></div><div><dt>聊过的弹幕</dt><dd id="lounge-comments">0 条</dd></div><div><dt>待播歌曲</dt><dd id="lounge-total-queue">0 首</dd></div></dl></div>
<div class="room-card room-gift-wall"><div class="room-card-label"><b>✿ 暖心留言墙</b><small>谢谢陪伴</small></div><div id="lounge-gift-list"><p class="room-empty">这里记录收到的礼物<br>每一份心意，本鱼都有看到。</p></div></div>
<div class="room-card room-now"><div class="room-card-label"><b>正在播放</b><span class="room-vinyl" aria-hidden="true">♫</span></div><h2 id="lounge-song">等你点一首</h2><p id="lounge-viewer">弹幕点歌，整首听完</p><div class="room-progress"><i id="lounge-song-progress"></i></div></div>
<div class="room-card room-queue"><div class="room-card-label"><b>点歌队列</b><small id="lounge-queue-count">0 首</small></div><ol id="lounge-queue-list"></ol><p class="room-empty" id="lounge-queue-empty">小板凳摆好了<br>下一首，由你来选。</p><span class="room-queue-note">整首播完 · 依次播放</span></div>
<div class="room-request"><span>想听什么？</span><b>点歌 歌名 / 歌手</b><i>随机点歌也可以</i></div>
<div class="room-lyric-box"><span>♪</span><p id="lounge-lyric">把喜欢的歌，留在这个小房间。</p><span>♪</span></div>
<div class="room-gift-guide"><div><i>♡</i><span>小心心<b>暖心祝福</b></span></div><div><i>✿</i><span>鲜花 / 玫瑰<b>切换模式</b></span></div><div><i>🍭</i><span>棒棒糖<b>敲敲脑袋</b></span></div><div><i>✨</i><span>真好看<b>快乐跳舞</b></span></div></div>
<div class="room-caption"><span>温暖的小房间</span><i>一首歌的时间，陪你放松一下。</i></div>`;
$('stage').append(box);const css=document.createElement('link');css.rel='stylesheet';css.href='/lounge-scene.css?v=20261109-program6';document.head.append(css);
let lastBroadcast,queueSignature='',giftSignature='';
const clock=seconds=>{const n=Math.max(0,Math.floor(seconds||0));return Math.floor(n/60)+':'+String(n%60).padStart(2,'0');};
export function renderLoungeScene(data){
 const active=data.state.broadcastMode==='lounge';$('stage').dataset.broadcast=active?'lounge':'work';
 if(lastBroadcast!==active){document.querySelector('.live-tag').innerHTML='<i></i> LIVE <span>/</span> '+(active?'暖灯小客厅':'打工进行时');document.querySelector('.scene-bottom>span').textContent=active?'形象：上善无形 / ZipZipPipe / 氵六青 · CC BY-NC-SA 4.0':'形象：上善无形 / ZipZipPipe · CC BY-NC-SA 4.0';lastBroadcast=active;}
 if(!active)return;const l=data.lounge,c=l?.current,queue=l?.queue||[],state=data.state;
 $('lounge-tag').textContent=state.running?'本鱼营业中':'小憩一下';$('lounge-gifts').textContent=state.gifts+' 份';$('lounge-comments').textContent=state.comments+' 条';$('lounge-total-queue').textContent=queue.length+' 首';
 $('lounge-song').textContent=c?c.title:'等你点一首';$('lounge-viewer').textContent=c?c.viewer+' 点播 · '+clock(c.offset)+(c.duration?' / '+clock(c.duration):''):'发一条弹幕，把歌单交给本鱼。';
 $('lounge-song-progress').style.width=(c?.duration?Math.min(100,c.offset/c.duration*100):0)+'%';$('lounge-overlay').dataset.playing=String(Boolean(c&&state.running));
 let lyric='把喜欢的歌，留在这个小房间。';if(c){lyric=c.lyrics?.length?'前奏中，好好听。':'纯享音乐 · 暂无同步歌词';for(const row of c.lyrics||[]){if(row.time>c.offset+.15)break;lyric=row.text;}if(c.error)lyric='播放中断，歌曲已保留，请恢复声音。';}
 $('lounge-lyric').textContent=lyric;$('lounge-queue-count').textContent=queue.length+' 首';$('lounge-queue-empty').hidden=queue.length>0;
 const qs=JSON.stringify(queue.slice(0,3));if(qs!==queueSignature){queueSignature=qs;$('lounge-queue-list').replaceChildren();for(const [index,item]of queue.slice(0,3).entries()){const li=document.createElement('li'),number=document.createElement('span'),title=document.createElement('b'),viewer=document.createElement('small');number.textContent=String(index+1).padStart(2,'0');title.textContent=item.title;viewer.textContent=item.viewer+' 点播';li.append(number,title,viewer);$('lounge-queue-list').append(li);}}
 const gifts=(data.logs||[]).filter(x=>x.kind==='gift').slice(0,3),gs=JSON.stringify(gifts.map(x=>x.id));if(gs!==giftSignature){giftSignature=gs;if(gifts.length){$('lounge-gift-list').replaceChildren();for(const gift of gifts){const row=document.createElement('div'),name=document.createElement('b'),detail=document.createElement('span');name.textContent=(gift.detail||'观众').split(' · ')[0];detail.textContent=gift.title.replace(/^收到/,'送来 ');row.append(name,detail);$('lounge-gift-list').append(row);}}else $('lounge-gift-list').innerHTML='<p class="room-empty">这里记录收到的礼物<br>每一份心意，本鱼都有看到。</p>';}
}
