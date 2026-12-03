export class ConversationContext {
 constructor({now=Date.now,safety}={}){this.now=now;this.safety=safety;this.entries=[];this.seen=new Set();}
 reset(){this.entries=[];this.seen.clear();}
 prune(){const cutoff=this.now()-180000;this.entries=this.entries.filter(x=>x.at>=cutoff).slice(-32);this.seen=new Set(this.entries.map(x=>x.key));}
 add(row){this.prune();if(!row.text||this.safety?.check(row.text).blocked||this.seen.has(row.key))return;this.entries.push({...row,text:String(row.text).slice(0,180),at:this.now()});this.prune();}
 observe(event){if(event.type!=='comment'&&event.eventKind!=='superchat')return;this.add({key:'viewer:'+event.source+':'+(event.id||[event.userId,event.name,event.text].join(':')),role:'观众弹幕',source:event.source||'test',userId:String(event.userId||''),name:this.safety?.cleanName(event.name)||'朋友',text:event.text,eventId:event.id||''});}
 confirm(item){if(!item?.spokenAt||item.deliveryFailed||!item.conversation)return;const c=item.conversation;this.add({key:'spoken:'+item.id,role:'主播已播出',source:c.source||'test',userId:c.userId||'',name:item.viewer||'',text:item.text,eventId:c.eventId||'',utteranceId:item.id});}
 view(){this.prune();let used=0;const rows=[];for(const row of [...this.entries].reverse()){if(this.safety?.check(row.text).blocked)continue;used+=row.text.length;if(used>1800)break;const {key,...entry}=row;rows.unshift(entry);}return rows.slice(-12);}
}
