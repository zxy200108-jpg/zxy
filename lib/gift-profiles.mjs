export const GIFT_PROFILES=Object.freeze({
 douyin:{map:{heart:['爱心','小心心'],beer:['大啤酒','啤酒'],candy:['棒棒糖'],sunglasses:['你最好看','真好看']},switchNames:['鲜花','玫瑰']},
 kuaishou:{map:{heart:['小心心'],beer:['啤酒'],candy:['棒棒糖'],sunglasses:['甜甜圈']},switchNames:['玫瑰']},
 bilibili:{map:{heart:['小心心'],beer:['打call'],candy:['辣条'],sunglasses:['牛哇牛哇']},switchNames:['小花花']}
});
export function displayGiftNames(names,catalog=[]){return names.map(name=>name.startsWith('id:')?(catalog.find(x=>String(x.id)===name.slice(3))?.name||'礼物ID'+name.slice(3)):name);}
