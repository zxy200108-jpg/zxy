export const SMASH_HIT=.8,HEAD_HIT=.65;
const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};
export function smashPose(t){
 const lift=smooth(t/.4),strike=smooth((t-.4)/.4),recover=smooth((t-1.4)/.55);
 const angle=(12+38*lift-115*strike)*(1-recover),grip={x:310-12*strike,y:675-22*lift+22*strike},rad=angle*Math.PI/180;
 return {angle,grip,head:{x:grip.x+130*Math.sin(rad),y:grip.y-130*Math.cos(rad)},lean:-7*strike*(1-recover),visible:t<1.95,broken:t>=SMASH_HIT};
}
export function headPose(t){const down=smooth(t/HEAD_HIT),up=smooth((t-1.05)/.45);return {x:363+120*(1-down)+55*up,y:405-160*(1-down)-170*up,angle:-120+35*(1-down)-20*up,visible:t<1.5,impact:t>=HEAD_HIT&&t<1.15};}
