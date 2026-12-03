import {writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
// 本项目生成的柔和正弦音氛围底乐，不采样歌曲；24秒一循环，峰值小于0.25。
const rate=24000,seconds=24,n=rate*seconds,buffer=Buffer.alloc(44+n*2);
buffer.write('RIFF');buffer.writeUInt32LE(36+n*2,4);buffer.write('WAVEfmt ',8);buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);buffer.writeUInt32LE(rate,24);buffer.writeUInt32LE(rate*2,28);buffer.writeUInt16LE(2,32);buffer.writeUInt16LE(16,34);buffer.write('data',36);buffer.writeUInt32LE(n*2,40);
const chords=[[130.8128,164.8138,195.9977],[110,130.8128,164.8138],[87.3071,130.8128,174.6141],[97.9989,146.8324,195.9977]];
for(let i=0;i<n;i++){const t=i/rate,k=Math.min(3,Math.floor(t/6)),phase=t%6,envelope=Math.sin(Math.PI*phase/6)**2;let value=0;for(const f of chords[k])value+=Math.sin(2*Math.PI*f*t)*.038*envelope;value+=Math.sin(2*Math.PI*chords[k][2]*2*t)*.016*envelope;buffer.writeInt16LE(Math.round(value*32767),44+i*2);}
const folder=fileURLToPath(new URL('../public/media/',import.meta.url));await mkdir(folder,{recursive:true});await writeFile(folder+'lounge-bgm.wav',buffer);console.log('原创海底氛围底乐：24秒，24000Hz mono，'+buffer.length+' bytes');
