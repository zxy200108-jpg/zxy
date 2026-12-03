const personaEmotions={默认:['neutral','happy','confused','playful'],傲娇:['smug','pout','shy','neutral'],毒舌:['smug','playful','confused','neutral'],高冷:['neutral','smug','neutral','shy'],病娇:['shy','happy','starry','playful']};
export function snackMotion(t,{persona='默认',mode='working',speaking=false,level=0,reaction=null}={}){
 const list=personaEmotions[persona]||personaEmotions.默认,cycle=Math.floor(t/6),phase=t%12;
 let emotion=list[cycle%list.length];const age=reaction?t-reaction.at:Infinity;
 if(age>=0&&age<3.1)emotion=({gift:'starry',heart:'shy',beer:'happy',card:'starry',comment:'confused',enter:'happy',persona:'playful'})[reaction.type]||'happy';
 if(mode==='stunned')emotion='dizzy';else if(mode==='dancing')emotion='excited';
 const quiet=persona==='高冷'?.55:1,chew=!speaking&&phase>8.2&&phase<10.1&&mode==='working';
 const pose={yaw:Math.sin(t*.73)*.23*quiet,pitch:Math.sin(t*.97+.8)*.12*quiet,roll:Math.sin(t*.83)*.26*quiet,bodyX:Math.sin(t*.69)*9*quiet,bodyY:Math.sin(t*1.25)*5,bodyRoll:Math.sin(t*.83)*1.15*quiet,gazeX:Math.sin(t*.48)*.4,gazeY:Math.sin(t*.6)*.17};
 if(emotion==='pout'){pose.cheekPuff=.8;pose.brow=.3;}if(emotion==='shy'){pose.blush=1;pose.gazeX+=.2;}
 if(age>=0&&age<.85)pose.bodyY-=Math.sin(age/.85*Math.PI)*17;
 if(speaking){pose.pitch+=Math.sin(t*7)*Math.min(.12,level*.8);pose.roll+=Math.sin(t*6)*Math.min(.12,level*.7);}
 if(chew){pose.cheekPuff=.25+Math.sin(t*11)*.2;pose.pitch+=Math.sin(t*10)*.025;}
 return {emotion,pose,mouthKey:chew?(Math.sin(t*10)>.15?'half':'N'):undefined,chewing:chew};
}
