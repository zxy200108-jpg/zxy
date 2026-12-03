import path from 'node:path';
import rig from '../public/avatar/packs/whale-maid/rig.json' with {type:'json'};
import {Storage,readSave} from './storage.mjs';
import model from '../public/avatar/live2d/ds-whale-girl/c_0120.model3.json' with {type:'json'};
import catalog from '../public/avatar/live2d/ds-whale-girl/catalog.json' with {type:'json'};
import {avatarCatalog} from '../public/lounge-avatar-policy.js';
const LOUNGE_ITEMS=avatarCatalog(model,catalog);
const LOUNGE_DEFAULTS={replies:{neutral:'preset:normal',focus:'preset:normal',happy:'preset:happy',love:'preset:love',angry:'preset:hammer',excited:'preset:happy',shock:'preset:cat',dizzy:'preset:normal'},events:{heart:'preset:love',beer:'preset:cat',candy:'preset:hammer',sunglasses:'preset:happy',flower:'preset:happy',follow:'preset:happy',enter:'preset:normal',member:'preset:love',superchat:'preset:happy'}};

export const AVATAR_EMOTIONS=Object.freeze(Object.keys(rig.emotions));
export const DEFAULT_EXPRESSION_MAP=Object.freeze({
 replies:{neutral:'neutral',focus:'neutral',happy:'happy',love:'shy',angry:'angry',excited:'happy',shock:'surprised',surprised:'surprised',dizzy:'dizzy',smug:'smug',shy:'shy',playful:'happy',confused:'surprised'},
 lounge:LOUNGE_DEFAULTS,
 events:{heart:'shy',beer:'happy',candy:'dizzy',sunglasses:'excited',flower:'happy',follow:'happy',enter:'happy',member:'excited',superchat:'happy',slack:'smug',patrol:'surprised',caught:'surprised'}
});
export class AvatarExpressionSettings{
 constructor({dataDir}={}){this.store=dataDir?new Storage(path.join(dataDir,'avatar-expressions.json')):null;this.mapping=structuredClone(DEFAULT_EXPRESSION_MAP);}
 async init(){const saved=this.store?await readSave(this.store.filename):null;if(saved)this.mapping=this.validate(saved.mapping||saved);}
 validate(input){if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['replies','events','lounge'].includes(k)))throw new Error('表情映射格式无效');const next=structuredClone(DEFAULT_EXPRESSION_MAP);for(const group of ['replies','events']){const map=input[group]??{};if(!map||typeof map!=='object'||Array.isArray(map))throw new Error(group+'表情映射无效');for(const [key,value]of Object.entries(map)){if(!Object.hasOwn(next[group],key))throw new Error('未知表情映射：'+key);if(value!=='none'&&!AVATAR_EMOTIONS.includes(value))throw new Error('角色没有该表情：'+value);next[group][key]=value;}}if(input.lounge!==undefined){if(!input.lounge||typeof input.lounge!=='object'||Object.keys(input.lounge).some(k=>!['replies','events'].includes(k)))throw new Error('点歌角色表情映射无效');for(const group of ['replies','events']){const entries=input.lounge[group]||{};if(typeof entries!=='object'||Array.isArray(entries))throw new Error('点歌角色映射无效');for(const [key,value]of Object.entries(entries)){if(!Object.hasOwn(next.lounge[group],key))throw new Error('未知点歌角色事件：'+key);if(value!=='none'&&!LOUNGE_ITEMS.some(x=>x.id===value))throw new Error('点歌角色没有该表情或动作');next.lounge[group][key]=value;}}}return next;}
 async configure(input){this.mapping=this.validate(input);if(this.store)await this.store.save({version:1,mapping:this.mapping});return this.view();}
 view(){return {available:true,emotions:AVATAR_EMOTIONS,loungeItems:LOUNGE_ITEMS,mapping:structuredClone(this.mapping)};}
}
export function mapAvatarEmotion(emotion,mapping,context='reply'){
 const value=mapping?.[context]?.[emotion]??mapping?.replies?.[emotion]??emotion;
 return value==='none'?'neutral':AVATAR_EMOTIONS.includes(value)?value:'neutral';
}
