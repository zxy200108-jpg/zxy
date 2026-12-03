import {cuteMotion} from './program-cute-motion.js';
import {programIdleAction} from './program-motion-options.js';
// Radians on normalized humanoid bones; no model edits or prerecorded motion assets.
export function programMotion(time,{speaking=false,level=0,reaction=null,age=Infinity,performance=null,override=null,overrideTime=0,autoMotion=true}={}){
 const idleState=programIdleAction(time),gesture=reaction&&age>=0&&age<4?({gift:'thanks',follow:'wave',enter:'wave',member:'thanks',comment:'listen',superchat:'thanks'})[reaction]:null;
 const idle=autoMotion?idleState.action:'look';
 const action=performance||gesture||(speaking?'talk':override||idle);
 const actionTime=override?overrideTime:idleState.phase;
 const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};
 const weight=performance||gesture||speaking?1:override?smooth(actionTime/.7)*smooth((7.5-actionTime)/.9):idleState.weight;
 const ease=gesture?Math.sin(Math.PI*Math.min(1,age/4)):1,breath=Math.sin(time*1.6);
 const bones={hips:[0,0,0],leftUpperLeg:[0,0,0],rightUpperLeg:[0,0,0],leftLowerLeg:[0,0,0],rightLowerLeg:[0,0,0],leftFoot:[0,0,0],rightFoot:[0,0,0],leftUpperArm:[0,0,-1.12],rightUpperArm:[0,0,1.12],leftLowerArm:[0,-.12,-.12],rightLowerArm:[0,.12,.12],leftHand:[0,0,0],rightHand:[0,0,0],neck:[Math.sin(time*.68)*.025,Math.sin(time*.41)*.07,Math.sin(time*.59)*.03],head:[0,0,0],chest:[breath*.018,Math.sin(time*.4)*.012,Math.sin(time*.61)*.012]};
 const neutral=Object.fromEntries(Object.entries(bones).map(([name,a])=>[name,[...a]]));
 if(action==='wave'){bones.rightUpperArm=[-.15,.1,.26];bones.rightLowerArm=[-.10,-.12,-1.75];bones.rightHand=[0,0,Math.sin(time*7)*.28];bones.neck[2]=-.055;}
 if(action==='thanks'){bones.chest[0]=.09*ease;bones.neck[0]=.08*ease;bones.leftUpperArm=[-.18,0,-.65];bones.rightUpperArm=[-.18,0,.65];bones.leftLowerArm=[-.24,-.5,-.9];bones.rightLowerArm=[-.24,.5,.9];}
 if(action==='listen'){bones.neck[2]=.10+Math.sin(time)*.018;bones.neck[0]=-.025;}
 if(action==='sway'){bones.chest[2]=Math.sin(time*1.1)*.035;bones.neck[2]=-Math.sin(time*1.1)*.055;}
 if(action==='talk'){bones.neck[0]=Math.sin(time*3.2)*.035*level;bones.chest[2]=Math.sin(time*.9)*.018;bones.leftLowerArm[2]-=Math.sin(time*1.8)*.12;}
 if(action==='stretch'){const reach=.5+.5*Math.sin(time*.8);bones.chest=[-.12*reach,0,0];bones.neck=[-.12*reach,0,0];bones.leftUpperArm=[-.25,0,-2.35];bones.rightUpperArm=[-.25,0,2.35];bones.leftLowerArm=[0,0,-.18];bones.rightLowerArm=[0,0,.18];}
 if(action==='roll'){const roll=time*.8;bones.chest=[Math.sin(roll)*.12,0,Math.sin(roll)*.2];bones.neck=[-.08,0,-Math.sin(roll)*.12];bones.leftUpperArm=[-.3,.15,-.25];bones.rightUpperArm=[-.3,-.15,.25];bones.leftLowerArm=[-.55,-.1,-.65];bones.rightLowerArm=[-.55,.1,.65];}
 if(action==='sleep'){bones.chest=[.018,0,.015];bones.neck=[.09,.015,.045];bones.leftUpperArm=[-.05,0,-1.1];bones.rightUpperArm=[-.05,0,1.1];bones.leftLowerArm=[-.08,-.08,-.12];bones.rightLowerArm=[-.08,.08,.12];}
 if(action==='fly'){const glide=Math.sin(time*1.6);bones.chest=[-.025,glide*.015,glide*.02];bones.neck=[-.02,-glide*.015,-glide*.015];bones.leftUpperArm=[0,.025,-1.05+glide*.04];bones.rightUpperArm=[0,-.025,1.05-glide*.04];bones.leftLowerArm=[-.08,-.05,-.1];bones.rightLowerArm=[-.08,.05,.1];}
 if(action==='spin'){const spin=Math.sin(time*3.1);bones.chest=[0,spin*.58,spin*.06];bones.neck=[-.03,-spin*.25,-spin*.04];bones.leftUpperArm=[-.18,.15,-.85];bones.rightUpperArm=[-.18,-.15,.85];}
 if(action==='space'){const hop=Math.max(0,Math.sin(time*3.7));bones.chest=[-.08+hop*.18,Math.sin(time*2.1)*.08,Math.sin(time*2.8)*.16];bones.neck=[-.06,Math.sin(time*2.1)*.14,-bones.chest[2]*.35];bones.leftUpperArm=[-.35,.18,-.45-Math.sin(time*3.7)*.45];bones.rightUpperArm=[-.35,-.18,.45+Math.sin(time*3.7)*.45];bones.leftLowerArm=[-.45,-.25,-.65];bones.rightLowerArm=[-.45,.25,.65];}
 if(action==='turn'){const spin=Math.sin(time*2.8),step=Math.sin(time*5.6);bones.chest=[step*.08,spin*.48,spin*.12];bones.neck=[-.03,-spin*.28,-spin*.08];bones.leftUpperArm=[-.22,.2,-.35-step*.32];bones.rightUpperArm=[-.22,-.2,.35+step*.32];bones.leftLowerArm=[-.35,-.35,-.75];bones.rightLowerArm=[-.35,.35,.75];}
 if(action==='arrival'){const bounce=Math.max(0,Math.sin(time*4.5));bones.chest=[bounce*.16,0,Math.sin(time*2.25)*.08];bones.neck=[-.08*bounce,0,-Math.sin(time*2.25)*.06];bones.leftUpperArm=[-.25,.1,-.7+bounce*.55];bones.rightUpperArm=[-.25,-.1,.7-bounce*.55];bones.leftLowerArm=[-.45,-.25,-.85];bones.rightLowerArm=[-.45,.25,.85];}
 if(action==='sway'){const swing=Math.sin(time*2.15),counter=Math.cos(time*2.15);bones.chest=[counter*.06,swing*.08,swing*.22];bones.neck=[-.02,-swing*.07,-swing*.16];bones.leftUpperArm=[-.2,.1,-.7-counter*.24];bones.rightUpperArm=[-.2,-.1,.7+counter*.24];bones.leftLowerArm=[-.28,-.4,-.7+swing*.18];bones.rightLowerArm=[-.28,.4,.7+swing*.18];}
 if(action==='happy'){const bounce=Math.max(0,Math.sin(actionTime*5));bones.chest=[-.04,0,Math.sin(actionTime*2.5)*.09];bones.leftUpperArm=[-.25,0,-.45-bounce*.5];bones.rightUpperArm=[-.25,0,.45+bounce*.5];bones.leftLowerArm=[-.5,-.2,-.8];bones.rightLowerArm=[-.5,.2,.8];}
 if(action==='wink'){bones.neck=[-.025,.035,-.045];bones.rightUpperArm=[-.2,-.05,.52];bones.rightLowerArm=[-.6,.3,1.65];bones.rightHand=[-.1,0,.15];}
 if(action==='shy'){bones.neck=[.055,Math.sin(actionTime*1.1)*.025,.035];bones.chest=[.025,0,.015];bones.leftUpperArm=[-.12,.03,-.95];bones.rightUpperArm=[-.12,-.03,.95];bones.leftLowerArm=[-.15,-.08,-.3];bones.rightLowerArm=[-.15,.08,.3];}
 if(action==='surprise'){bones.neck=[-.035,0,0];bones.chest=[-.02,0,0];bones.leftUpperArm=[-.4,0,-.55];bones.rightUpperArm=[-.4,0,.55];bones.leftLowerArm=[-.8,0,-.8];bones.rightLowerArm=[-.8,0,.8];}
 const performanceY=action==='arrival'?Math.max(0,Math.sin(time*4.5))*.035:action==='space'?Math.max(0,Math.sin(time*3.7))*.025:0;
 let bodyX=0,bodyY=performanceY,rootZ=0,rootY=0;
 if(action==='roll'){rootZ=Math.sin(actionTime/7.5*Math.PI*2)*.24;bodyX=Math.sin(actionTime/7.5*Math.PI*2)*.025;bodyY=-.015;}
 if(action==='sleep'){rootZ=-.10;bodyY=-.012+Math.sin(actionTime*1.6)*.002;bodyX=-.006;}
 if(action==='fly'){bodyY=.035+Math.sin(actionTime*1.2)*.012;bodyX=Math.sin(actionTime*.7)*.012;rootZ=Math.sin(actionTime*1.2)*.025;}
 if(action==='spin'){rootY=Math.sin(actionTime/7.5*Math.PI*2)*.14;bodyY=Math.max(0,Math.sin(actionTime*2.4))*.008;}
 if(action==='happy')bodyY=Math.max(0,Math.sin(actionTime*5))*.012;
 if(action==='surprise')bodyY=Math.sin(Math.min(1,actionTime/1.2)*Math.PI)*.025;
 for(const [name,angles]of Object.entries(bones))for(let i=0;i<3;i++)angles[i]=neutral[name][i]+(angles[i]-neutral[name][i])*weight*.55;
 const happy=['arrival','sway','fly','spin','happy','wink'].includes(action)?.28:action==='thanks'?.3:action==='wave'?.22:action==='shy'?.16:.06;
 const cute=cuteMotion(action,actionTime,weight,bones);if(cute)return cute;
 return {action,bones,weight,happy:happy*weight,relaxed:(action==='sleep'?.45:action==='shy'?.15:0)*weight,surprised:(action==='surprise'?.25:action==='roll'?.08:action==='fly'?.06:0)*weight,blink:action==='sleep'?weight:0,blinkLeft:action==='wink'?weight:0,bodyX:bodyX*weight,bodyY:breath*.002+bodyY*weight,rootZ:rootZ*weight,rootY:rootY*weight};
}
