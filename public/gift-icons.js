// Transparent cutouts from the user's Douyin gift screenshots, bundled offline.
const localIcons={加油鸭:'duck',鲜花:'flowers',玫瑰:'rose',棒棒糖:'candy',小心心:'heart',爱心:'heart',比心:'heart',啤酒:'beer',大啤酒:'beer',真好看:'pretty',你最好看:'pretty',粉丝灯牌:'fanclub',粉丝团灯牌:'fanclub',粉丝团:'fanclub',灯牌:'fanclub'};
export function giftIconSource(names=[],catalog=[]){for(const name of names){if(localIcons[name])return '/media/gifts/'+localIcons[name]+'.png';}return catalog.find(x=>names.some(n=>n===x.name||n==='id:'+x.id))?.url||'';}
export function renderGiftIcon(target,{names=[],catalog=[],fallback='🎁',follow=false,clear=false}={}){
 if(follow){target.textContent='➕关注';target.classList?.add('gift-follow-label');return;}
 target.classList?.remove('gift-follow-label');const base=giftIconSource(names,[]),local=clear&&base?base.replace('/media/gifts/','/media/gifts/clear/'):base,src=clear&&local?local:giftIconSource(names,catalog);if(!src){target.textContent=fallback;return;}
 const img=document.createElement('img');img.src=src;img.alt=names.join(' / ');img.decoding='async';img.loading='eager';img.referrerPolicy='no-referrer';img.onerror=()=>{if(local&&img.getAttribute('src')!==local){img.src=local;return;}target.textContent=fallback;};target.replaceChildren(img);
}
