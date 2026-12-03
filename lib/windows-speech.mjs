import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
export function windowsSpeech(input){
 return new Promise((resolve,reject)=>{
  const executable=path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
  const child=spawn(executable,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./windows-speech.ps1',import.meta.url))],{windowsHide:true,stdio:['pipe','ignore','pipe']});let error='',done=false;
  const finish=e=>{if(done)return;done=true;clearTimeout(timer);e?reject(e):resolve();};
  const timer=setTimeout(()=>{child.kill();finish(Error('系统备用语音生成超时'));},12000);
  child.stderr.on('data',b=>error+=b);child.stdin.on('error',finish);child.on('error',finish);child.on('exit',code=>finish(code===0?null:Error('系统备用语音不可用')));child.stdin.end(JSON.stringify(input));
 });
}
