export function programClockParts(date=new Date()){
 const pad=value=>String(value).padStart(2,'0');
 return {date:date.getFullYear()+'年'+pad(date.getMonth()+1)+'月'+pad(date.getDate())+'日',time:pad(date.getHours())+':'+pad(date.getMinutes())+':'+pad(date.getSeconds())};
}
export class ProgramClock{
 constructor(dateNode,timeNode){this.dateNode=dateNode;this.timeNode=timeNode;this.timer=null;this.onVisibility=()=>{if(!document.hidden&&this.timer)this.tick();};document.addEventListener('visibilitychange',this.onVisibility);}
 tick(){const parts=programClockParts();this.dateNode.textContent=parts.date;this.timeNode.textContent=parts.time;this.timeNode.dateTime=new Date().toISOString();}
 update(active){if(active){if(!this.timer){this.tick();this.timer=setInterval(()=>this.tick(),1000);}}else if(this.timer){clearInterval(this.timer);this.timer=null;}}
}
