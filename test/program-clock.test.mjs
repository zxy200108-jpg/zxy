import test from 'node:test';
import assert from 'node:assert/strict';
import {programClockParts,ProgramClock} from '../public/program-clock.js';
test('节目单时钟显示年月日和24小时制秒数，零点和跨年正确',()=>{assert.deepEqual(programClockParts(new Date(2026,10,10,0,5,9)),{date:'2026年11月10日',time:'00:05:09'});assert.deepEqual(programClockParts(new Date(2026,11,31,23,59,59)),{date:'2026年12月31日',time:'23:59:59'});assert.equal(programClockParts(new Date(2028,1,29,12,0,0)).date,'2028年02月29日');});
test('时钟独立于营业暂停，切换出节目单时清理计时器',()=>{const old=globalThis.document;globalThis.document={addEventListener(){}};try{const date={},time={},clock=new ProgramClock(date,time);clock.update(true);const timer=clock.timer;assert.ok(timer);assert.match(time.textContent,/[0-9]{2}:[0-9]{2}:[0-9]{2}/);clock.update(true);assert.equal(clock.timer,timer);clock.update(false);assert.equal(clock.timer,null);}finally{globalThis.document=old;}});
