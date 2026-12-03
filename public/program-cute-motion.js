const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>{x=clamp(x);return x*x*(3-2*x);};
export function cuteMotion(action,t,weight,bones){
 if(!['run','spin','roll','hop','paw'].includes(action))return null;
 const neutral={leftUpperArm:[0,0,-1.12],rightUpperArm:[0,0,1.12],leftLowerArm:[0,-.10,-.12],rightLowerArm:[0,.10,.12],leftHand:[0,0,0],rightHand:[0,0,0],chest:[0,0,0],neck:[0,0,0],head:[0,0,0],hips:[0,0,0],leftUpperLeg:[0,0,0],rightUpperLeg:[0,0,0],leftLowerLeg:[0,0,0],rightLowerLeg:[0,0,0],leftFoot:[0,0,0],rightFoot:[0,0,0]};
 const pose=structuredClone(neutral);let bodyX=0,bodyY=0,rootY=0,rootZ=0,scale=1,happy=.34,blink=0;
 if(action==='run'){
  const stride=Math.sin(t*7.4);
  pose.leftUpperLeg=[stride*.31,0,.012];pose.rightUpperLeg=[-stride*.31,0,-.012];
  pose.leftLowerLeg=[Math.max(0,-stride)*.43,0,0];pose.rightLowerLeg=[Math.max(0,stride)*.43,0,0];
  pose.leftFoot=[-stride*.10,0,0];pose.rightFoot=[stride*.10,0,0];
  pose.leftUpperArm=[-stride*.24-.08,.03,-1.0];pose.rightUpperArm=[stride*.24-.08,-.03,1.0];
  pose.leftLowerArm=[-.22,-.08,-.30];pose.rightLowerArm=[-.22,.08,.30];
  pose.chest=[-.025,stride*.025,-stride*.022];pose.neck[0]=-.015;
  bodyX=Math.sin(t*.95)*.023;bodyY=Math.abs(Math.sin(t*7.4))*.014;rootY=Math.sin(t*.95)*.11;
 }
 if(action==='spin'){
  rootY=Math.PI*2*smooth((t-1.15)/4.65);scale=1-.10*weight;
  pose.leftUpperArm=[-.08,.02,-1.32];pose.rightUpperArm=[-.08,-.02,1.32];
  pose.leftUpperLeg=[0,0,-.025];pose.rightUpperLeg=[-.06,0,.025];pose.rightLowerLeg=[.1,0,0];
  bodyY=Math.sin(clamp((t-1.15)/4.65)*Math.PI)*.012;happy=.40;
 }
 if(action==='roll'){
  // One gentle, centered tumble with a tuck and a steady front-facing landing.
  const progress=smooth((t-1.1)/4.4);rootZ=-Math.PI*2*progress;
  scale=1-.24*weight;bodyX=Math.sin(progress*Math.PI*2)*.025;bodyY=-.012;
  pose.neck=[.035,0,0];pose.chest=[.025,0,0];
  pose.leftUpperArm=[-.14,0,-.90];pose.rightUpperArm=[-.14,0,.90];
  pose.leftLowerArm=[-.20,-.10,-.32];pose.rightLowerArm=[-.20,.10,.32];
  pose.leftUpperLeg=[-.12,0,-.025];pose.rightUpperLeg=[-.12,0,.025];
  pose.leftLowerLeg=[.18,0,0];pose.rightLowerLeg=[.18,0,0];
  happy=.40;blink=progress>.1&&progress<.9?.35:0;
 }
 if(action==='hop'){
  const bounce=Math.max(0,Math.sin((t-.5)*4.6));bodyY=bounce*.026;
  pose.leftUpperLeg=[-.06*(1-bounce),0,-.015];pose.rightUpperLeg=[-.06*(1-bounce),0,.015];
  pose.leftLowerLeg=[.1*(1-bounce),0,0];pose.rightLowerLeg=[.1*(1-bounce),0,0];
  pose.leftUpperArm=[-.08,0,-1.03-bounce*.12];pose.rightUpperArm=[-.08,0,1.03+bounce*.12];happy=.38;
 }
 if(action==='paw'){
  const paw=.5+.5*Math.sin(t*3.5);
  pose.leftUpperArm=[-.28,.04,-.75];pose.rightUpperArm=[-.28,-.04,.75];
  pose.leftLowerArm=[-.4-paw*.08,-.16,-.4];pose.rightLowerArm=[-.4-(1-paw)*.08,.16,.4];
  pose.leftHand=[-.12,0,-.05];pose.rightHand=[-.12,0,.05];pose.neck[2]=Math.sin(t*1.3)*.04;happy=.32;
 }
 for(const [name,a]of Object.entries(pose)){bones[name]=a.map((v,i)=>neutral[name][i]+(v-neutral[name][i])*weight);}
 return {action,bones,weight,scale,happy:happy*weight,relaxed:0,surprised:0,blink:blink*weight,blinkLeft:0,bodyX:bodyX*weight,bodyY:bodyY*weight,rootY:action==='spin'?rootY:rootY*weight,rootZ:action==='roll'?rootZ:rootZ*weight};
}
