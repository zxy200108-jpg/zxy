const ANNOTATIONS='douju-model-annotations-v1';
const CATALOG='douju-model-catalog-v1';
function read(key){try{const value=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(value)?value:[]}catch{return []}}
function write(key,value){try{localStorage.setItem(key,JSON.stringify(value))}catch{}}
let annotationCache;function annotationRows(){if(!annotationCache)annotationCache=read(ANNOTATIONS);return annotationCache}
function writeAnnotations(rows){annotationCache=rows;write(ANNOTATIONS,rows);try{globalThis.__doujuModelAnnotations=rows}catch{}}
export function getModelAnnotation(source,id){return annotationRows().find(x=>x.source===source&&x.id===id)||{}}
export function setModelAnnotation(source,id,patch){if(!source||!id)return;const rows=annotationRows(),index=rows.findIndex(x=>x.source===source&&x.id===id),old=index>=0?rows[index]:{source,id},next={...old,...patch,source,id};if(patch.kind==='unknown'||patch.kind==='')delete next.kind;if(patch.routeHint==='')delete next.routeHint;if(typeof next.note==='string')next.note=next.note.trim();if(!next.kind&&!next.note&&!next.routeHint){if(index>=0)rows.splice(index,1)}else if(index>=0)rows[index]=next;else rows.push(next);writeAnnotations(rows)}
export function annotateModels(source,models){return models.map(m=>{const a=getModelAnnotation(source,m.id);return {...m,autoKind:m.autoKind||m.kind,kind:a.kind||m.kind,note:a.note||''}})}
export function rememberModelCatalog(source,base,models){const rows=read(CATALOG),next=rows.filter(x=>!(x.source===source&&x.base===base));next.push({source,base,updatedAt:Date.now(),models:models.map(({id,kind,autoKind,modalities,price,note})=>{const a=getModelAnnotation(source,id);return {id,kind:autoKind||kind,autoKind:autoKind||kind,modalities,price,note:a.note||note||''}})});write(CATALOG,next)}
export function readModelCatalog(){return read(CATALOG).flatMap(entry=>(entry.models||[]).map(m=>{const a=getModelAnnotation(entry.source,m.id);return {...m,source:entry.source,base:entry.base,kind:a.kind||m.kind||m.autoKind||'unknown',autoKind:m.autoKind||m.kind||'unknown',note:a.note||m.note||''}}))}
