// Deliberately small offline replies: these do not pretend to be model answers.
export function localConversation(text){
 const q=String(text||'').trim();
 if(/面试/.test(q)&&/没过|失败|被拒|挂了/.test(q))return '连续碰壁真的挺消耗人的。对方有给具体反馈吗？';
 if(/考过|考上|拿到.*录取|拿到.*驾照/.test(q)&&!/没|没有|还没/.test(q))return '这下终于能松口气了，今天值得给自己加点好吃的。';
 if(/老板|领导/.test(q)&&/下班.*消息|加班/.test(q))return '人下班了，消息还在替你坐工位。是偶尔急事，还是经常这样？';
 if(/失恋|分手/.test(q))return '这会儿难受很正常，不用急着装没事。想说的话，本鱼听着。';
 if(/饿了|没吃饭/.test(q))return '先找点东西垫垫肚子，别光顾着陪本鱼把自己饿着。';
 if(/^(?:不是|然后呢|他也是|就是刚才|刚才那个|昨天那家)/.test(q))return '本鱼这会儿接不上前文，提醒我一下你指的是哪件事？';
 return null;
}
