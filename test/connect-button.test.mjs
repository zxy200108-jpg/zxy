import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
test('安装后依赖状态未刷新时，连接按钮仍允许点击重试',async()=>{
 const node=()=>({addEventListener(){},append(){},after(){},before(){},closest(){return this;},style:{},value:'',disabled:false});const nodes=new Map();const get=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);};
 const context=vm.createContext({document:{getElementById:get,createElement:node},structuredClone});
 const source=(await readFile(new URL('../public/douyin-panel.js',import.meta.url),'utf8')).replace('export function renderPlatform','function renderPlatform');
 vm.runInContext(source,context);context.renderPlatform({douyin:{state:'disconnected',message:'missing',dependency:'missing',dependencyError:'缺少模块',giftMap:{},room:''}});assert.equal(get('douyin-connect').disabled,false);assert.equal(get('douyin-connect').textContent,'检查依赖并连接');
});
