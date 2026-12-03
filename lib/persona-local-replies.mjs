import {sceneGiftGuide} from './gift-guide.mjs';
import {personaTemplate} from './personas.mjs';
export function personaLocalReply({name,text},engine){
 const p=personaTemplate(engine.replyPersona),q=String(text||''),snack=engine.config.sceneTheme==='snack'&&engine.state.broadcastMode!=='lounge',lounge=engine.state.broadcastMode==='lounge';
 const program=engine.config.sceneTheme==='program'&&!lounge;
 if(/礼物|怎么玩|玩法/.test(q)){const lead={toolgirl:'哼，听好啦。',moyu:'摸鱼搭子，安排如下。',genki:'来啦，一起看看。',sharp:'看清楚菜单再玩哦。',gentle:'我们慢慢看。'}[p.id]||'';return lead+sceneGiftGuide(engine);}
 const variants={
  toolgirl:{hello:'哼，才没等你呢，坐这儿吧。',comfort:'今天辛苦啦，偷偷歇会儿，本鱼陪你。',praise:'哼，算你有眼光，本鱼有点开心。',question:'这事本鱼得琢磨琢磨，你先说说看。',general:'这句本鱼记下啦，陪你慢慢聊。',name:'我是NAME，嘴硬心软的小鱼娘。'},
  moyu:{hello:'摸鱼搭子来了，今天一起喘口气。',comfort:'累了就歇会儿，生活也得留点摸鱼时间。',praise:'被你一夸，本鱼的摸鱼效率都翻倍了。',question:'这问题比上班还费脑，你怎么看？',general:'这事值得摸鱼研究，你再讲讲。',name:'我是NAME，摸鱼界的勤奋打工人。'},
  genki:{hello:'你来啦，今天的快乐分你一半。',comfort:'先给自己喘口气，元气咱们慢慢充。',praise:'嘿嘿，夸得本鱼尾巴都翘起来啦。',question:'有意思，你先选，本鱼陪你想。',general:'哇，有新鲜事！快给本鱼讲讲。',name:'我是NAME，负责给你补充一点元气。'},
  sharp:{hello:'哟，终于舍得来啦，给你留座了。',comfort:'别跟自己较劲，你已经够努力啦。',praise:'眼光不错嘛，来，也夸夸你自己。',question:'把本鱼当百科啦？来，咱俩一起想。',general:'你这话挺会整活，别说，还真想听。',name:'我是NAME，嘴上拆台，心里给你撑腰。'},
  gentle:{hello:'你来啦，慢慢坐，我在这里陪你。',comfort:'听起来今天不容易，先歇一会儿吧。',praise:'谢谢你，你的这份温柔我收到了。',question:'不着急，我们可以一起慢慢想。',general:'我在听呢，你可以慢慢讲。',name:'我是NAME，愿意听你慢慢说话。'}
 };
 if(program){
  const scene={
   toolgirl:{rules:'哼，节目都写在左边啦，演完本鱼就回来陪你。',work:'今天只演节目，不查岗，别吓本鱼啦。'},
   moyu:{rules:'左边节目单安排上，演完接着摸鱼聊天。',work:'这间只演节目，工资查岗今天都休假。'},
   genki:{rules:'看左边节目单，表演结束继续陪你玩。',work:'今天是演出室，没有查岗，安心看节目呀。'},
   sharp:{rules:'节目单就在左边，别光看本鱼发呆嘛。',work:'演出室不查岗，放心，今天没人扣你工资。'},
   gentle:{rules:'节目都在左边，演完会回来继续听你说。',work:'这里是演出室，不查岗，我们慢慢聊。'}
  };
  if(/老板|领导|巡查|工资/.test(q))return scene[p.id].work;
  if(/怎么玩|节目|玩法|跳舞|唱歌|礼物/.test(q))return scene[p.id].rules;
 }
 if(!program&&!snack&&!lounge&&engine.config.workGameEnabled===false&&/领导|老板|巡查|工资|摸鱼|玩法|怎么玩|墨镜|跳舞/.test(q))return '今天是办公室陪伴聊天，打工剧已暂停。可以聊天、切人设、爱心比心，鲜花切到点歌。';
 if(/怎么玩|人设|卡片|玩法/.test(q))return lounge?'发点歌加歌名就能排队，也能换五种人设。':snack?'发换人设加名字能换语气，翻牌看今日签。':'五种人设随时切换，互动玩法看屏幕菜单。';
 if(/是否.*AI|你是AI|人工智能|机器人/i.test(q))return '我是AI虚拟主播'+engine.config.characterName+'，陪你聊天。';
 if(/领导|老板|巡查/.test(q)&&snack)return '这里是零食铺，今天没有领导查岗，安心坐。';
 if(/跳舞|唱歌/.test(q))return lounge?'发点歌加歌名可以排队播放，咱们一起听。':snack?'舞蹈按互动触发，先陪你聊聊。':'互动动作按菜单触发，先陪你聊聊。';
 const key=/叫啥|叫什么|名字|你是谁/.test(q)?'name':/累|难过|烦|失眠|不开心|辛苦/.test(q)?'comfort':/可爱|好看|喜欢|爱你|加油/.test(q)?'praise':/你好|哈喽|哈啰|早安|晚上好|hello|hi\b/i.test(q)?'hello':/[？?]|怎么|为什么|如何|多少/.test(q)?'question':'general';
 const who=name||'朋友',topic=q.trim().slice(0,22);const count=(engine.localReplySequence=(engine.localReplySequence||0)+1);
 if(key==='general'){const lines=[who+'，你说的「'+topic+'」本鱼看到啦，你最在意的是哪一点？',who+'，聊到「'+topic+'」，本鱼想先听听你的想法。',who+'，这个话题接住啦，你愿意多讲一点吗？',who+'，本鱼在呢，我们接着聊「'+topic+'」。'];return lines[(count-1)%lines.length];}
 return who+'，'+variants[p.id][key].replace('NAME',engine.config.characterName);
}
