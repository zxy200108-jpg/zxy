import {Storage,readSave} from './storage.mjs';
export class EventInbox {
 constructor(filename){this.store=new Storage(filename);this.items=new Map();this.error='';}
 async init(){const saved=await readSave(this.store.filename);for(const [key,row]of saved?.items||[])if(typeof key==='string'&&row?.raw)this.items.set(key,row);return this;}
 async save(){await this.store.save({version:1,items:[...this.items]});}
 async put(key,raw,source,targetRoom){if(!this.items.has(key)){if(this.items.size>=500)throw Error('事件恢复队列已满，请先处理失败事件');const row={raw,source,targetRoom,at:Date.now(),attempts:0};this.items.set(key,row);try{await this.save();}catch(error){this.items.delete(key);throw error;}}}
 async complete(key){const old=this.items.get(key);this.items.delete(key);try{await this.save();}catch(e){if(old)this.items.set(key,old);throw e;}}
 async failed(key,error){const row=this.items.get(key);if(row){row.attempts++;row.error=String(error?.message||'处理失败').slice(0,120);await this.save();}}
 view(){return {pending:this.items.size,failed:[...this.items.values()].filter(x=>x.attempts).length};}
}
