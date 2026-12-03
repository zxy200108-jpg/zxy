import path from 'node:path';
import {Storage,readSave} from './storage.mjs';
import {PERSONA_TEMPLATES,normalizePersona} from './personas.mjs';
import {improvedPersona} from './conversation-prompt.mjs';
export class PersonaSettings{
 constructor({dataDir,safety}={}){this.store=dataDir?new Storage(path.join(dataDir,'persona-templates.json')):null;this.safety=safety;this.overrides={};this.revision=0;}
 async init(){const saved=this.store?await readSave(this.store.filename):null;for(const row of PERSONA_TEMPLATES){const text=saved?.prompts?.[row.name];if(typeof text==='string'&&text.trim()&&text.length<=6000)this.overrides[row.name]=text;}return this;}
 view(){return PERSONA_TEMPLATES.map(row=>({...row,sourcePrompt:this.overrides[row.name]||improvedPersona(row.name),defaultPrompt:improvedPersona(row.name),originalPrompt:row.sourcePrompt,customized:Boolean(this.overrides[row.name])}));}
 async configure(input){const name=normalizePersona(input.persona);if(!name)throw new Error('请选择要编辑的人设');const next={...this.overrides};if(input.reset===true)delete next[name];else{if(typeof input.prompt!=='string'||!input.prompt.trim()||input.prompt.length>6000)throw new Error('人设话术需要1至6000字');next[name]=input.prompt.trim();}if(this.store)await this.store.save({version:1,prompts:next});this.overrides=next;this.revision++;return this.view();}
 prompt(name,characterName){const row=this.view().find(x=>x.name===normalizePersona(name))||this.view()[0];return row.sourcePrompt.replaceAll('小鱼娘',characterName).replaceAll('小安',characterName)+'\n补充规则：当前主播名字以工作台设置为准。场景事实与系统安全规则优先；人设里的投票、老板和上班只是风格背景，不得声称当前场景不存在的功能或事件。询问是否为AI时如实说明虚拟主播身份。';}
}
