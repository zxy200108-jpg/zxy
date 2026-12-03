import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import path from 'node:path';
export function hasDouyinSession(cookie){return typeof cookie==='string'&&/(?:^|;\s*)(?:sessionid|sessionid_ss)=[^;\s]+/.test(cookie);}
export class DouyinAuth{
 constructor({root,dataDir,onCookie,onChange=()=>{},spawnProcess=spawn}){Object.assign(this,{root,dataDir,onCookie,onChange,spawnProcess});this.state={state:'idle',message:'可扫码提供登录态，礼物接收仍需实测验证'};this.child=null;this.pending=Promise.resolve();}
 view(){return {...this.state};}
 start(){
  if(this.child)return this.view();this.state={state:'opening',message:'正在打开抖音专用登录窗口'};this.onChange();
  const child=this.spawnProcess(process.execPath,[path.join(this.root,'integrations/douyin/login.mjs')],{cwd:this.root,windowsHide:true,stdio:['pipe','pipe','pipe']});this.child=child;
  const lines=createInterface({input:child.stdout});lines.on('line',line=>{if(this.child!==child)return;try{const m=JSON.parse(line);if(m.kind==='credentials'){if(!hasDouyinSession(m.cookie)||m.cookie.length>12000||/[\r\n]/.test(m.cookie))throw Error('invalid credentials');this.state={state:'saving',message:'登录已完成，正在更新连接'};this.onChange();this.pending=Promise.resolve().then(()=>this.onCookie(m.cookie)).then(()=>{this.state={state:'ready',message:'登录态已保存，等待真实礼物验证'};this.onChange();},()=>{this.state={state:'error',message:'登录态保存或重连失败，请重试'};this.onChange();});}else if(m.kind==='status'&&['waiting','closed','expired','error'].includes(m.state)){this.state={state:m.state,message:String(m.message||'').slice(0,180)};this.onChange();}}catch{this.state={state:'error',message:'登录窗口返回内容无效，请重试'};this.onChange();}});
  child.stderr.on('data',()=>{});child.stdin.on('error',()=>{});child.on('error',()=>{if(this.child!==child)return;this.child=null;this.state={state:'error',message:'登录窗口启动失败'};this.onChange();});
  child.on('close',()=>{lines.close();if(this.child!==child)return;this.child=null;if(['opening','waiting'].includes(this.state.state))this.state={state:'closed',message:'登录窗口已关闭，可重新打开'};this.onChange();});
  child.stdin.write(JSON.stringify({profileDir:path.join(this.dataDir,'douyin-collector-profile')})+'\n');return this.view();
 }
 async stop(){const child=this.child;this.child=null;if(child){try{child.stdin.end('{"action":"stop"}\n');}catch{}const t=setTimeout(()=>child.kill(),3000);t.unref?.();}await this.pending;}
}
