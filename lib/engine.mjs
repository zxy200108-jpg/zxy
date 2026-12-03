import {giftMatches} from './gift-identity.mjs';
import defaults from '../config.default.json' with { type: 'json' };
import voices from '../voices.json' with { type: 'json' };
import {defaultSafety} from './safety.mjs';

export const DEFAULTS = Object.freeze({ ...defaults });
const MODES = new Set(['working', 'slacking', 'caught', 'celebrating', 'stunned', 'repairing', 'dancing']);
const BOUNDS = {
  target: [100, 1000000], workSeconds: [5, 600], reward: [1, 10000], penalty: [0, 10000],
  slackSeconds: [2, 60], caughtSeconds: [1, 30], commentChance: [0, 1],
  patrolMinSeconds: [5, 3600], patrolMaxSeconds: [5, 3600], boostMultiplier: [1, 5],
  boostSeconds: [2, 300], likesPerBoost: [1, 10000], speechRate: [-5, 5], volume: [0, 1],
  voicePitch: [-30, 30], keyboardVolume: [0, 1], musicVolume: [0, 1], keyboardSpeechLevel: [0, 1],
  stunSeconds: [2, 20], heartSeconds: [2, 15], visitSeconds: [4, 15], repairSeconds: [3, 30], smashSeconds: [2, 10], danceSeconds: [1, 300],
  switchCooldown:[3,300],loungeVolume:[0,1],bgmVolume:[0,1],landscapeSubtitleTop:[260,480],subtitleTop:[450,820],loungeSubtitleTop:[410,880]
};

export function validateConfig(input, current = DEFAULTS) {
  if (!input || Array.isArray(input) || typeof input !== 'object') throw new Error('配置必须是对象');
  const next = { ...current };
  for (const [key, value] of Object.entries(input)) {
    if (!(key in DEFAULTS)) throw new Error(`未知配置：${key}`);
    if(key==='canvasOrientation'){if(!['portrait','landscape'].includes(value))throw new Error('画幅需要选择横屏或竖屏');next[key]=value;}else if(key==='sceneTheme'){if(!['office','snack','program'].includes(value))throw new Error('场景不存在');next[key]=value;} else if (key === 'title' || key === 'characterName') {
      if (typeof value !== 'string' || !value.trim() || value.trim().length > 24) throw new Error(`${key} 需要 1～24 个字符`);
      next[key] = value.trim();
    } else if (key === 'voiceName') {
      if (!voices.some(voice=>voice.id===value)) throw new Error('音色不在可选列表中');
      next[key] = value;
    } else if (key === 'flowerNames') {
      if(typeof value!=='string'||value.length>300)throw new Error('鲜花礼物名称过长');
      const names=[...new Set(value.split(/[,，]/).map(x=>x.trim()).filter(Boolean))];
      if(!names.length||names.length>10||names.some(x=>x.length>32))throw new Error('请填写1～10个礼物名称，每个不超过32字');
      next[key]=names.join(',');
    } else if (key === 'bgmTrack') {
      if(!['ambient','room','local'].includes(value))throw new Error('背景音乐选项无效');next[key]=value;
    } else if (['autoPatrol','keyboardEnabled','flowerSwitchEnabled','loungeOnlineSearch','loungeWelcome','loungeAvatarAuto','workGameEnabled','bgmEnabled'].includes(key)) {
      if (typeof value !== 'boolean') throw new Error('开关设置需要布尔值');
      next[key] = value;
    } else {
      const [min, max] = BOUNDS[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${key} 需要在 ${min}～${max} 之间`);
      if (['target', 'reward', 'penalty', 'likesPerBoost', 'speechRate'].includes(key) && !Number.isInteger(value)) throw new Error(`${key} 需要整数`);
      next[key] = value;
    }
  }
  if (next.patrolMaxSeconds < next.patrolMinSeconds) throw new Error('巡查最长间隔应大于或等于最短间隔');
  return next;
}

export class Engine {
  constructor({ saved, rng = Math.random, now = () => new Date().toISOString(), safety=defaultSafety } = {}) {
    this.safety=safety;
    this.rng = rng;
    this.now = now;
    this.config = validateConfig(saved?.config || {});
    this.sequence = 0;
    this.logs = [];
    this.utterances = (Array.isArray(saved?.pendingUtterances)?saved.pendingUtterances:[]).filter(x=>x&&Number.isSafeInteger(x.id)&&typeof x.text==='string'&&!x.spokenAt&&Date.now()-Date.parse(x.at)<180000).slice(-96).map(x=>({...x,text:this.safety.output(x.text,{stage:'restore'})}));
    this.sequence=Math.max(0,...this.utterances.map(x=>x.id));
    this.recentEventIds = new Set(Array.isArray(saved?.recentEventIds)?saved.recentEventIds.filter(x=>typeof x==='string').slice(-2000):[]);this.skillQueue=[];
    this.state = this.fresh();
    if (saved?.version === 1 && saved.state) {
      const s = saved.state;
      for (const key of ['salary', 'cycles', 'wasted', 'caught', 'likes', 'gifts', 'comments', 'elapsed', 'focusSeconds', 'progress', 'modeRemaining', 'boostRemaining', 'likeRemainder', 'patrolRemaining','switchRemaining','enters','follows','members','superChats']) {
        if (Number.isFinite(s[key]) && s[key] >= 0) this.state[key] = s[key];
      }
      if (MODES.has(s.mode)) this.state.mode = s.mode;
      this.state.broadcastMode=s.broadcastMode==='lounge'?'lounge':'work';
      // Action timelines resume from the saved offset, without counting offline time.
      for (const key of ['smash','dance','hammer','gesture','patrolVisit']) {
        const a=s[key];
        if(a && Number.isFinite(a.remaining) && Number.isFinite(a.duration) && a.remaining>0 && a.remaining<=a.duration) {
          this.state[key]={...a};this.sequence=Math.max(this.sequence,Number(a.id)||0);
        }
      }
      this.state.emotion = ({ working: 'focus', slacking: 'happy', caught: 'shock', celebrating: 'happy', stunned: 'dizzy', repairing: 'angry', dancing: 'excited' })[this.state.mode];
      this.state.progress = Math.min(this.state.progress, this.config.workSeconds);
      this.skillQueue=Array.isArray(saved.skillQueue)?saved.skillQueue.filter(x=>['heart','beer','candy','sunglasses'].includes(x.gift)&&typeof x.name==='string').slice(0,24):[];
      // 重启后保持暂停，关闭软件的时间不会被计入工作或巡查。
      this.state.running = false;
      this.log('system', '已恢复本地存档', '进度已保留，点击开始继续工作');
    } else this.log('system', '工作台已就绪', '今天也要努力工作，偶尔摸鱼');
    this.applyScenePolicy();
  }

  fresh() {
    return {
      running: false, mode: 'working', modeRemaining: 0, emotion: 'focus', emotionRemaining: 0,broadcastMode:'work',switchRemaining:0,
      salary: 0, cycles: 0, wasted: 0, caught: 0, likes: 0, gifts: 0, comments: 0,
      elapsed: 0, focusSeconds: 0, progress: 0, boostRemaining: 0, likeRemainder: 0,
      patrolRemaining: this.nextPatrol(), subtitle: '今天的目标：认真工作，早点下班。', subtitleRemaining: 0,
      lastEvent: null, enters:0, follows:0, members:0, superChats:0, gesture: null, patrolVisit: null, hammer: null, smash: null, dance: null, sessionStartedAt: this.now()
    };
  }

  get officeActive(){return this.config.sceneTheme==='office'&&this.state.broadcastMode!=='lounge';}
  get workGameActive(){return this.officeActive&&this.config.workGameEnabled!==false;}
  applyScenePolicy(){
    if(this.workGameActive)return;
    const s=this.state;s.patrolVisit=null;if(/领导|敲代码|回工位|工资到账|继续认真工作/.test(s.subtitle||''))s.subtitle=this.config.sceneTheme==='snack'?'零食已备好，来陪本鱼聊聊天吧。':'今天想聊些什么？';if(this.officeActive&&!this.config.workGameEnabled){this.skillQueue=[];s.hammer=null;s.smash=null;s.dance=null;if(['stunned','dancing'].includes(s.mode)){s.mode='working';s.modeRemaining=0;}}
    this.skillQueue=this.skillQueue.filter(x=>x.gift!=='beer');
    if(['slacking','caught','celebrating','repairing'].includes(s.mode)){
      s.mode='working';s.modeRemaining=0;s.smash=null;s.emotion='happy';
    }
  }
  nextPatrol() {
    return this.config.patrolMinSeconds + this.rng() * (this.config.patrolMaxSeconds - this.config.patrolMinSeconds);
  }

  log(kind, title, detail = '', source = 'local') {
    const entry = { id: ++this.sequence, at: this.now(), kind, title, detail, source };
    this.logs.unshift(entry);
    this.logs.length = Math.min(this.logs.length, 100);
    return entry;
  }

  say(text, emotion = 'happy', priority = 0) {
    text=this.safety.output(text,{stage:'speech-queue',trackSequence:true});
    // 有界队列：大量礼物不能造成无限增长的语音积压。
    const item = { id: ++this.sequence, at: this.now(), text, emotion, priority };
    this.utterances.push(item);
    if (this.utterances.length > 96) this.utterances.shift();
    this.state.subtitle = text;
    this.state.subtitleRemaining = 7;
    this.state.emotion = emotion;
    this.state.emotionRemaining = 4;
    return item;
  }

  start() {
    if (this.state.running) return;
    this.state.running = true;
    this.log('system', '开始工作', '本地互动引擎运行中');
    if(this.config.sceneTheme==='program'&&this.state.broadcastMode!=='lounge'){this.say('节目单准备好啦，本鱼在这里陪你聊天。','happy');return;}
    this.say(this.config.sceneTheme==='snack'&&this.state.broadcastMode!=='lounge'?'零食铺开张啦！发换人设加名字，或者发翻牌，本鱼边吃边陪你聊。':this.state.broadcastMode==='lounge'?'海底茶话会开张！发弹幕聊天，也可以发点歌加歌名。':this.config.workGameEnabled?'好啦好啦，开工！今天一定要把下班钱赚够。':'营业开始啦，今天想聊些什么？', 'happy');
  }

  pause() {
    if (!this.state.running) return;
    this.state.running = false;
    this.log('system', '场景已暂停', '工作、巡查和加速倒计时均已冻结');
  }

  setSalary(value) {
    if(!Number.isSafeInteger(value)||value<0||value>1000000)throw new Error('工资需要为 0～1000000 的整数');
    const previous=this.state.salary;
    this.state.salary=value;
    this.log('salary',value===0?'今日工资已清零':'今日工资已修改',previous+' → '+value+' token；工作进度与互动记录保留');
  }

  setBroadcastMode(mode,{name='场控',source='local',gift=false}={}) {
    if(!['work','lounge'].includes(mode))throw new Error('直播模式无效');
    const s=this.state;if(mode===s.broadcastMode)return false;
    if(gift&&s.switchRemaining>0){this.log('system','鲜花切换冷却中',Math.ceil(s.switchRemaining)+'秒后可再次切换',source);return false;}
    s.broadcastMode=mode;s.mode='working';s.modeRemaining=0;s.emotion='happy';s.emotionRemaining=0;
    for(const key of ['gesture','patrolVisit','hammer','smash','dance'])s[key]=null;
    this.skillQueue=[];this.utterances=[];s.switchRemaining=this.config.switchCooldown;
    this.log('system','直播模式已切换',name+' → '+(mode==='lounge'?'海底聊天点歌':'打工模式'),source);
    this.applyScenePolicy();this.say(mode!=='lounge'&&this.config.sceneTheme==='snack'?'零食铺开张啦，来陪本鱼聊聊天吧。':mode==='lounge'?'下班铃一响，本鱼开始营业！来海底聊聊天，发点歌加歌名就能排队。':'茶话会先歇会儿，本鱼回工位继续攒下班钱！','happy',3);return true;
  }

  slack(name = '观众') {
    const s = this.state;
    if (!this.workGameActive||s.mode !== 'working') return false;
    // 只结算一笔白干；摸鱼结束重新开始完整的工作周期。
    s.wasted++;
    s.progress = 0;
    s.mode = 'slacking';
    s.modeRemaining = this.config.slackSeconds;
    this.log('slack', '摸鱼时间', `${name}把她的注意力拐走了，本轮白干`);
    this.say('嘘，就摸一小会儿。帮我看着点领导哦。', 'happy');
    return true;
  }

  patrol({ name = '场控', source = 'local' } = {}) {
    const s = this.state;
    if(!this.workGameActive)return false;
    // 到访状态与工作模式分开：认真工作时也能看到领导，不必等到被抓。
    s.patrolVisit = { id: ++this.sequence, remaining: this.config.visitSeconds, duration: this.config.visitSeconds, source, name, caught: s.mode === 'slacking' };
    s.gesture = null;
    s.patrolRemaining = this.nextPatrol();
    if (s.mode === 'slacking') {
      const deducted = Math.min(s.salary, this.config.penalty);
      s.salary = Math.max(0, s.salary - this.config.penalty);
      s.caught++;
      s.mode = 'caught';
      s.modeRemaining = this.config.caughtSeconds;
      s.progress = 0;
      this.log('caught', '摸鱼被抓！', `扣除 ${deducted} token，工资余额不低于 0`);
      this.say('啊？领导！我在查资料呢，真的！', 'shock', 2);
    } else {
      this.log('patrol', '领导巡查', '检查通过，继续认真工作');
      this.say('领导好！我一直在认真敲代码。', 'focus');
    }
  }

  event(input) {
    if (!input || typeof input !== 'object') throw new Error('事件格式不正确');
    const { type } = input;
    if (!['like', 'comment', 'gift','enter','follow','member','superchat','share'].includes(type)) throw new Error('不支持的事件类型');
    const source = input.source || 'local';
    if (!['local', 'douyin', 'bilibili', 'kuaishou', 'test'].includes(source)) throw new Error('事件来源不正确');
    if (input.id !== undefined && (typeof input.id !== 'string' || input.id.length > 128)) throw new Error('事件 ID 无效');
    if (input.id && this.recentEventIds.has(input.id)) return { duplicate: true };
    const gate=this.safety.ingress(input);if(gate.blocked)return {duplicate:false,blocked:true};input=gate.next;
    const name = typeof input.name === 'string' ? input.name.trim().slice(0, 24) || '路过的朋友' : '路过的朋友';
    const count = input.count === undefined ? 1 : input.count;
    if (!Number.isSafeInteger(count) || count < 1 || count > 10000) throw new Error('数量需要为 1～10000 的整数');
    const text = typeof input.text === 'string' ? input.text.trim().slice(0, 160) : '';
    if (type === 'comment' && !text) throw new Error('请填写弹幕内容');
    if (type === 'gift' && !['heart', 'beer', 'candy', 'sunglasses', 'thanks','flower'].includes(input.gift)) throw new Error('礼物类型不正确');
    if (input.id) {
      this.recentEventIds.add(input.id);
      if (this.recentEventIds.size > 2000) this.recentEventIds.delete(this.recentEventIds.values().next().value);
    }
    const s = this.state;
    s.lastEvent = { id: ++this.sequence, at:this.now(),type, name, text, gift: input.gift || '', count, amount:Number(input.amount)||0, source };
    if(type==='share'){s.shares=(s.shares||0)+1;this.log('share','观众分享',name+'分享了直播间',source);return {duplicate:false};}if(type==='enter'){s.enters=(s.enters||0)+1;this.log('enter','观众进场',name+'进入直播间',source);return {duplicate:false};}
    if(type==='follow'){s.follows=(s.follows||0)+1;this.log('follow','收到关注',name+'关注了直播间',source);return {duplicate:false};}
    if(type==='member'){s.members=(s.members||0)+1;this.log('member','加入粉丝团',name+'加入直播间粉丝团',source);return {duplicate:false};}
    if(type==='superchat'){s.superChats=(s.superChats||0)+1;this.log('superchat','醒目留言',name+' · '+text,source);return {duplicate:false};}
    if (type === 'like') {
      s.likes += count;
      s.likeRemainder += count;
      if(!this.workGameActive){this.log('like','收到'+count+'个赞',name+'送来点赞',source);}else if (s.likeRemainder >= this.config.likesPerBoost) {
        s.likeRemainder %= this.config.likesPerBoost;
        // 连击刷新持续时间，不累加倍率，防止速度失控。
        s.boostRemaining = this.config.boostSeconds;
        this.log('like', '点赞加速已触发', `${name}送出 ${count} 个赞 · ×${this.config.boostMultiplier} 持续 ${this.config.boostSeconds} 秒`, source);
      } else this.log('like', `收到 ${count} 个赞`, `${name} · 再收 ${this.config.likesPerBoost - s.likeRemainder} 个赞触发加速`, source);
    } else if (type === 'comment') {
      s.comments++;
      this.log('comment', name, text, source);
      if (!input.managedReply && !this.slackByComment(name)) this.say(this.config.sceneTheme==='snack'?name+'，我听见啦，边吃边聊！':`${name}，我看见啦，等我把这段写完就回你。`, 'happy');
    } else {
      s.gifts += count;
      const label = input.giftName || { heart:'爱心',beer:'啤酒',candy:'棒棒糖',sunglasses:'真好看',thanks:'礼物',flower:'鲜花' }[input.gift];
      this.log('gift','收到'+label+' ×'+count,name+' · '+(input.gift==='thanks'?'点名感谢':'触发礼物技能'),source);
      if(this.config.sceneTheme==='program'&&s.broadcastMode!=='lounge')return {duplicate:false};
      const flower=input.gift==='flower'||this.config.flowerNames.split(',').some(binding=>giftMatches(binding,input));
      if(flower&&this.config.flowerSwitchEnabled){if(input.triggerSkill!==false)this.setBroadcastMode(s.broadcastMode==='work'?'lounge':'work',{name,source,gift:true});const thanks=this.say('谢谢'+name+'送来的'+count+'个'+label+'！','love',3);thanks.kind='gift';thanks.eventIds=input.id?[input.id]:[];return {duplicate:false};}
      if(s.broadcastMode==='lounge'&&input.gift==='heart'){
        const thanks=this.say('谢谢'+name+'送来的'+count+'个'+label+'！愿你今天的烦恼像泡泡一样，一戳就散。','love',3);thanks.kind='gift';thanks.eventIds=input.id?[input.id]:[];
        if(input.triggerSkill!==false)s.gesture={id:++this.sequence,type:'heart',remaining:this.config.heartSeconds,duration:this.config.heartSeconds,name};
        return {duplicate:false};
      }
      if(!this.officeActive&&input.gift==='beer'){const thanks=this.say('谢谢'+name+'送来的'+count+'个'+label+'！'+(this.config.sceneTheme==='snack'&&s.broadcastMode!=='lounge'?'加餐收到，本鱼再吃一口。':'海底举杯，烦恼下班！'),'happy',3);thanks.kind='gift';thanks.eventIds=input.id?[input.id]:[];return {duplicate:false};}
      if(this.officeActive&&!this.config.workGameEnabled&&['beer','candy','sunglasses'].includes(input.gift)){const thanks=this.say('谢谢'+name+'送来的'+count+'个'+label+'，本鱼收到啦！','love',3);thanks.kind='gift';thanks.eventIds=input.id?[input.id]:[];return {duplicate:false};}
      const thanks=this.say('谢谢'+name+'送来的'+count+'个'+label+'！'+(input.gift==='heart'?'给你比心！':''),'love',3);thanks.kind='gift';thanks.eventIds=input.id?[input.id]:[];
      if(!['thanks','flower'].includes(input.gift) && input.triggerSkill!==false){
        const skill={gift:input.gift,name,source,giftName:label,eventId:input.id};
        if(['stunned','repairing','dancing','celebrating','caught'].includes(s.mode)){
          if(this.skillQueue.length<24){this.skillQueue.push(skill);this.log('skill','礼物技能已排队',name+' · '+label,source);}
          else this.log('skill','技能队列已满',name+'的礼物已计数，动作未排队',source);
        }else this.performSkill(skill);
      }
    }
    return { duplicate: false };
  }

  performSkill({gift,name,source,giftName}) {
    const s=this.state;
    if(gift==='beer'){if(this.workGameActive)this.patrol({name,source});return;}
    if(gift==='heart'){s.gesture={id:++this.sequence,type:'heart',remaining:this.config.heartSeconds,duration:this.config.heartSeconds,name};return;}
    if(gift==='candy'){
      this.say('讨厌！别敲我了！','angry',3);
      s.emotion='dizzy';s.emotionRemaining=0;
      s.mode='stunned';s.modeRemaining=this.config.stunSeconds+.65;
      s.hammer={id:++this.sequence,duration:s.modeRemaining,remaining:s.modeRemaining};s.gesture=null;s.smash=null;s.dance=null;
      return;
    }
    if(gift==='sunglasses'){
      if(s.broadcastMode==='lounge'||(this.config.sceneTheme==='snack'&&s.broadcastMode!=='lounge')){
        s.mode='dancing';s.modeRemaining=this.config.danceSeconds;s.smash=null;s.hammer=null;s.gesture=null;s.patrolVisit=null;
        s.dance={id:++this.sequence,duration:s.modeRemaining,remaining:s.modeRemaining};s.emotion='excited';
        this.say('本鱼给你跳一段！','excited',3);return;
      }
      s.mode='repairing';s.modeRemaining=this.config.smashSeconds;s.smash={id:++this.sequence,duration:s.modeRemaining,remaining:s.modeRemaining};
      s.hammer=null;s.gesture=null;s.dance=null;s.patrolVisit=null;
      this.say('我的胆子就是肥嘟嘟的','angry',2);
    }
  }
  reply(event,text){text=this.safety.output(text,{stage:'reply'});const name=this.safety.cleanName(event.name),item=this.say(text,'happy',Math.max(2,Math.min(4,Number(event.priority)||((event.eventKind==='superchat')?3:2))));item.kind=event.eventKind==='superchat'?'superchat':'comment';item.viewer=name;this.log('reply','回复 '+name,item.text,event.source||'local');return item;}

  slackByComment(name) {
    return this.workGameActive&&this.state.mode === 'working' && this.rng() < this.config.commentChance && this.slack(name);
  }

  tick(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) throw new Error('时间增量无效');
    if (!this.state.running) return;
    // 按 0.1 秒切片，跨越加速结束、巡查和结算边界时保持相同结算顺序。
    while (seconds > 1e-8) {
      const dt = Math.min(seconds, 0.1);
      seconds -= dt;
      this.step(dt);
    }
  }

  step(dt) {
    const s = this.state;
    s.elapsed += dt;
    s.switchRemaining=Math.max(0,s.switchRemaining-dt);
    const boost = s.boostRemaining > 1e-8 ? this.config.boostMultiplier : 1;
    s.boostRemaining = Math.max(0, s.boostRemaining - dt);
    s.subtitleRemaining = Math.max(0, s.subtitleRemaining - dt);
    s.emotionRemaining = Math.max(0, s.emotionRemaining - dt);
    if (s.gesture) {
      s.gesture.remaining = Math.max(0, s.gesture.remaining - dt);
      if (s.gesture.remaining <= 1e-8) s.gesture = null;
    }
    if (s.patrolVisit) {
      s.patrolVisit.remaining = Math.max(0, s.patrolVisit.remaining - dt);
      if (s.patrolVisit.remaining <= 1e-8) s.patrolVisit = null;
    }
    if (s.hammer) {
      s.hammer.remaining = Math.max(0, s.hammer.remaining - dt);
      if (s.hammer.remaining <= 1e-8) s.hammer = null;
    }
    if (s.smash) {
      s.smash.remaining = Math.max(0, s.smash.remaining - dt);
      if (s.smash.remaining <= 1e-8) s.smash = null;
    }
    if (s.emotionRemaining === 0) s.emotion = ({ working: 'focus', slacking: 'happy', caught: 'shock', celebrating: 'excited', stunned: 'dizzy', repairing: 'angry', dancing: 'excited' })[s.mode];
    if (s.dance) {
      s.dance.remaining = Math.max(0, s.dance.remaining - dt);
      if (s.dance.remaining <= 1e-8) s.dance = null;
    }
    if (s.mode === 'working'&&this.workGameActive) {
      s.focusSeconds += dt;
      s.progress += dt * boost;
      if (s.progress + 1e-8 >= this.config.workSeconds) {
        s.progress = Math.max(0, s.progress - this.config.workSeconds);
        const previousSalary = s.salary;
        s.salary += this.config.reward;
        s.cycles++;
        this.log('reward', `工资到账 +${this.config.reward}`, `完成第 ${s.cycles} 轮专注工作`);
        if (previousSalary < this.config.target && s.salary >= this.config.target) {
          s.mode = 'celebrating';
          s.modeRemaining = 6;
          s.progress = 0;
          this.log('goal', '今日目标达成！', `已赚 ${s.salary} / ${this.config.target} token · 庆祝后继续工作`);
          this.say('今天的目标达成！谢谢你们陪我一起打工。', 'excited', 2);
        }
      }
    } else if(s.mode!=='working') {
      s.modeRemaining = Math.max(0, s.modeRemaining - dt);
      if (s.modeRemaining <= 1e-8) {
        const previous = s.mode;
        if (previous === 'repairing') {
          s.smash = null; s.mode = 'dancing'; s.modeRemaining = this.config.danceSeconds;
          s.dance = { id: ++this.sequence, duration: s.modeRemaining, remaining: s.modeRemaining };
          s.emotion = 'excited'; s.subtitle = '礼物真好看，快乐开跳！'; s.subtitleRemaining = s.modeRemaining;
          this.log('dance', '收到真好看礼物，舞蹈开始', '播放原视频与原声，播完恢复工作');
          return;
        }
        s.mode = 'working';
        s.emotion = 'focus';
        s.dance = null;
        this.log('system', '回到工作', previous === 'slacking' ? '摸鱼结束，重新开始本轮工作' : '继续积累下一轮工资');
      }
    }
    if(s.mode==='working' && !s.gesture && !s.patrolVisit && this.skillQueue.length)this.performSkill(this.skillQueue.shift());
    if (this.workGameActive&&this.config.autoPatrol && !['repairing','dancing'].includes(s.mode)) {
      s.patrolRemaining -= dt;
      if (s.patrolRemaining <= 1e-8) this.patrol({ name: '自动巡查' });
    }
  }

  configure(patch) {
    const next = validateConfig(patch, this.config);
    for(const key of ['title','characterName','flowerNames'])if(patch[key]!==undefined&&this.safety.check(patch[key],{stage:'config',record:true}).blocked)throw new Error('配置文字命中直播屏蔽规则，请换个日常名称');
    // 改变一轮时长时保留完成比例，不能借修改配置凭空领取工资。
    this.state.progress = this.state.progress / this.config.workSeconds * next.workSeconds;
    const themeChanged=this.config.sceneTheme!==next.sceneTheme;
    const gameDisabled=this.config.workGameEnabled&&next.workGameEnabled===false;
    this.config = next;
    if(themeChanged){this.skillQueue=[];this.utterances=[];this.state.patrolVisit=null;this.state.subtitle=next.sceneTheme==='snack'?'零食已备好，来陪本鱼聊聊天吧。':'回到工位，继续认真工作。'}
    if(themeChanged&&next.sceneTheme==='program'){this.state.mode='working';this.state.modeRemaining=0;this.state.subtitle='节目单已准备好，来陪本鱼聊聊天。';for(const key of ['smash','hammer','dance','gesture'])this.state[key]=null;}
    if(gameDisabled&&this.officeActive){this.utterances=[];this.state.subtitle='打工剧暂停，今天想聊些什么？';this.state.subtitleRemaining=7;this.state.boostRemaining=0;this.state.likeRemainder=0;this.skillQueue=[];this.state.patrolVisit=null;this.state.gesture=null;this.state.hammer=null;this.state.smash=null;this.state.dance=null;if(['slacking','caught','celebrating','stunned','repairing','dancing'].includes(this.state.mode)){this.state.mode='working';this.state.modeRemaining=0;}this.state.emotion='focus';this.state.emotionRemaining=0;this.log('system','打工互动剧已暂停','工资、查岗和摸鱼机制已关闭，场景与礼物点名感谢继续运行。');}
    this.applyScenePolicy();
    this.state.patrolRemaining = Math.min(this.state.patrolRemaining, next.patrolMaxSeconds);
    this.log('system', '配置已保存', '新规则已立即生效');
  }

  reset() {
    this.logs = [];
    this.utterances = [];
    this.recentEventIds.clear();this.skillQueue=[];
    this.state = this.fresh();
    this.log('system', '新的一班已准备好', '上一班存档已备份；玩法配置保留');
  }

  view() {
    const s = this.state;
    return {
      config: this.config, state: { ...s, skillQueueLength:this.skillQueue.length,
        speed: s.boostRemaining > 0 ? this.config.boostMultiplier : 1,
        remaining: s.mode === 'working' ? Math.max(0, (this.config.workSeconds - s.progress) / (s.boostRemaining > 0 ? this.config.boostMultiplier : 1)) : s.modeRemaining,
        progressRatio: Math.min(1, s.progress / this.config.workSeconds),
        goalRatio: Math.min(1, s.salary / this.config.target)
      }, logs: this.logs, utterances: this.utterances
    };
  }

  serialize() { return { version: 1, savedAt: this.now(), config: this.config, state: this.state, skillQueue:this.skillQueue, pendingUtterances:this.utterances.filter(x=>!x.spokenAt),recentEventIds:[...this.recentEventIds] }; }
}
