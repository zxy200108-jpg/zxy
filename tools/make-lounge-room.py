"""项目原生 SVG 房间插画：静态矢量、无远程图片和逐帧绘制，保持低GPU负载。"""
from pathlib import Path
import math
import random
random.seed(24)
out=[]
def add(s):out.append(s)
def path(d,fill,stroke='#43394e',width=2,extra=''):
    add(f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{width}" stroke-linejoin="round" stroke-linecap="round" {extra}/>')
def rect(x,y,w,h,fill,rx=0,stroke='none',sw=1,extra=''):
    add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" {extra}/>')
def ellipse(x,y,rx,ry,fill,stroke='none',sw=1):
    add(f'<ellipse cx="{x}" cy="{y}" rx="{rx}" ry="{ry}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>')
def line(x1,y1,x2,y2,color,width=1,extra=''):
    add(f'<path d="M{x1} {y1}L{x2} {y2}" stroke="{color}" stroke-width="{width}" fill="none" {extra}/>')
def plant(x,y,scale=1):
    add(f'<g transform="translate({x} {y}) scale({scale})">')
    for dx,dy in [(-32,-64),(30,-76),(-24,-98),(18,-112),(0,-132)]:
        path(f'M0 0 Q{dx*.5} {dy*.8} {dx} {dy}', 'none','#5b654d',2.5)
        path(f'M{dx} {dy} Q{dx-25} {dy-28} {dx-13} {dy-35} Q{dx+14} {dy-32} {dx} {dy}', '#617c5d','#465b4e',1)
        path(f'M{dx} {dy} Q{dx+25} {dy-19} {dx+29} {dy-4} Q{dx+17} {dy+10} {dx} {dy}', '#8caa72','#526a50',1)
    path('M-27 -7 Q-24 25 -19 30 L20 30 Q26 22 28 -7 Z','url(#pot)','#654a4c',2)
    ellipse(0,-7,28,8,'#a77f69','#684f4c',1.5);ellipse(0,-8,22,5,'#4e4d3a')
    add('</g>')
def whale(x,y,scale=1,rotate=0):
    add(f'<g transform="translate({x} {y}) rotate({rotate}) scale({scale})">')
    path('M-58 8 Q-68 -39 -24 -46 Q21 -56 44 -13 Q57 -13 67 -32 Q83 -8 62 8 Q48 18 38 18 Q10 52 -32 37 Q-49 33 -58 8Z','url(#whale)','#3a5474',2.5)
    path('M-49 17 Q-18 34 24 16 Q21 40 -14 40 Q-43 38 -49 17Z','#c0d8e6','#7896b0',1)
    ellipse(-33,-6,4,5,'#233b62');ellipse(-34,-8,1.4,1.8,'#fff6e4');ellipse(-45,6,7,3,'#dfb5ba')
    path('M-18 11 Q0 9 4 27 Q-13 30 -18 11Z','#6496bf','#46678e',1.5)
    path('M-18 -44 Q-7 -57 0 -62 Q1 -46 10 -44','#86bfd8','#4e7594',1.5)
    add('</g>')

add('<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 540 960"><defs>')
for name,x1,y1,x2,y2,stops in [
 ('wall',0,0,1,1,[('#51465d',0),('#ab8c88',.45),('#deb99c',1)]),
 ('sky',0,0,0,1,[('#64718f',0),('#b18fa3',.45),('#f1b99c',.8),('#f7d5aa',1)]),
 ('floor',0,0,0,1,[('#b98576',0),('#e4b699',.45),('#8f716f',1)]),
 ('wood',0,0,0,1,[('#ebc097',0),('#b88168',.5),('#815b59',1)]),
 ('curtain',0,0,1,0,[('#273b60',0),('#4b6387',.22),('#354b73',.5),('#667b98',.76),('#2c4167',1)]),
 ('sofa',0,0,0,1,[('#9bafc7',0),('#6c84a5',1)]),
 ('rug',0,0,0,1,[('#ebd5b7',0),('#d6c2ab',1)]),
 ('pot',0,0,1,1,[('#e5b798',0),('#ad7b6d',1)]),
 ('whale',0,0,1,1,[('#aacddc',0),('#6d9fc6',.5),('#506f9c',1)]),
 ('glass',0,0,1,1,[('#fff8e5',0),('#cce3e8',1)])]:
    add(f'<linearGradient id="{name}" x1="{x1*100}%" y1="{y1*100}%" x2="{x2*100}%" y2="{y2*100}%">')
    for color,offset in stops:add(f'<stop offset="{offset*100}%" stop-color="{color}"/>')
    add('</linearGradient>')
add('''<radialGradient id="sun"><stop stop-color="#fff5c3" stop-opacity=".9"/><stop offset="1" stop-color="#ffd8a4" stop-opacity="0"/></radialGradient>
<radialGradient id="lamp"><stop stop-color="#fff3b4"/><stop offset=".28" stop-color="#ffdfa2" stop-opacity=".65"/><stop offset="1" stop-color="#ffdb9f" stop-opacity="0"/></radialGradient>
<pattern id="boards" width="90" height="42" patternUnits="userSpaceOnUse"><path d="M0 42H90 M45 0V42" stroke="#816468" stroke-opacity=".35" stroke-width="1"/><path d="M6 10H37M53 27H84" stroke="#ffe3ba" stroke-opacity=".16"/></pattern>
<pattern id="fabric" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M0 1H6M1 0V6" stroke="#fff6df" stroke-opacity=".06" stroke-width=".6"/></pattern>
<filter id="soft"><feGaussianBlur stdDeviation="12"/></filter><filter id="smallsoft"><feGaussianBlur stdDeviation="2"/></filter>
<clipPath id="window"><rect x="93" y="66" width="355" height="548" rx="4"/></clipPath>
<clipPath id="rugclip"><ellipse cx="280" cy="748" rx="215" ry="110"/></clipPath>
</defs>''')
rect(0,0,540,960,'url(#wall)')
rect(12,32,516,20,'#3f394c',0,'#ba9a91',2)
rect(62,54,410,581,'url(#wood)',5,'#453a4c',4)
rect(80,61,381,564,'#433c4f',2)
rect(93,66,355,548,'url(#sky)',3)
add('<g clip-path="url(#window)">')
ellipse(364,330,145,230,'url(#sun)');ellipse(364,375,33,33,'#ffe1b0')
for y,opacity in [(325,.18),(390,.12),(445,.13)]:
    path(f'M75 {y} Q170 {y-50} 256 {y+2}T475 {y+5}L480 {y+40}H70Z','#f9d6bc','none',extra=f'opacity="{opacity}"')
for n in range(22):
    x=90+n*17;h=random.randint(25,110);y=585-h
    rect(x,y,14,h,'#7e7c8c')
    for j in range(2):
        for k in range(int(h/17)):
            if random.random()>.45:rect(x+3+j*6,y+5+k*16,3,6,'#ebc6a5',1)
path('M80 594Q151 559 218 591T452 583V632H80Z','#586d7f','none')
for x in range(108,452,43):line(x,515,x,625,'#596479',3)
rect(88,520,370,8,'#6a6b7b')
add('</g>')
for x in [88,261,449]:rect(x,60,9,566,'#554858',0,'#d5b59f',1)
rect(87,236,369,8,'#5a4b5a',0,'#c8a28e',1)
rect(87,410,369,7,'#5a4b5a',0,'#c8a28e',1)
rect(69,616,405,18,'url(#wood)',2,'#68515a',2)
line(99,79,246,79,'#f5dcc2',2);line(100,82,100,217,'#f7e0c5',1)
rect(41,47,448,7,'#625262',3,'#cfb09b',1)
path('M0 0H102Q93 111 86 202Q80 282 112 418L74 440Q44 310 47 190L30 960H0Z','url(#curtain)','#37465f',2.2)
path('M540 0H446Q451 95 456 194Q461 291 434 411L467 438Q495 296 488 169L520 960H540Z','url(#curtain)','#34455d',2.2)
for x in [13,27,42,58,76]:path(f'M{x} 4Q{x-8} 205 {x+7} 353T{x+7} 439','none','#8c9db7',1,extra='opacity=".28"')
for x in [464,480,499,520]:path(f'M{x} 4Q{x+14} 167 {x-7} 377','none','#a6b1c3',1,extra='opacity=".25"')
path('M82 50H121Q120 157 103 258Q94 318 115 397L98 409Q73 316 83 237Q97 148 82 50Z','#e5d4bc','#9c96a0',1.5,extra='opacity=".83"')
path('M437 50H414Q415 155 427 244Q438 323 418 404L435 413Q459 325 449 243Q436 159 437 50Z','#eadbc2','#aaa2a5',1.5,extra='opacity=".88"')
path('M74 410Q89 401 112 412L117 425Q92 421 77 430Z','#c8ac91','#5b5260',1.5)
path('M430 411Q444 407 467 421L462 432Q448 424 427 425Z','#c8ac91','#5b5260',1.5)
for x,y in [(119,123),(206,115),(289,119),(367,123),(419,117)]:
    path(f'M{x-40} {y-10}Q{x} {y+15} {x+40} {y-6}','none','#4b4556',1)
    ellipse(x,y+5,4,5,'#ffe9b0');ellipse(x,y+6,16,20,'url(#lamp)')
# Floor, perspective seams, sunset wash.
path('M0 615L540 607V960H0Z','url(#floor)','#725968',2)
path('M0 615L540 607V960H0Z','url(#boards)','none')
for x in [-300,-140,10,180,350,515,680,860]:line(278,593,x,960,'#745e68',1,extra='opacity=".28"')
path('M124 633L413 631L510 843L86 864Z','#ffe3aa','none',extra='opacity=".11"')
# Shelf and warm reading lamp on left.
rect(3,255,73,8,'url(#wood)',2,'#594959',1.5)
for i,(h,col) in enumerate([(32,'#516e8c'),(38,'#b78376'),(27,'#d2b68f'),(43,'#677e85')]):
    rect(8+i*13,255-h,11,h,col,1,'#5c5262',1);line(10+i*13,249-h+10,16+i*13,249-h+10,'#e3c7a4',1)
plant(56,250,.35)
rect(10,373,76,14,'url(#wood)',4,'#6d5158',2)
rect(18,386,60,112,'#785e63',3,'#503f4f',2)
rect(24,397,48,38,'#ae8c79',2,'#5c4d59',1)
rect(24,444,48,42,'#9a756a',2,'#5c4d59',1)
for y in [416,463]:ellipse(48,y,3,2,'#d5be91')
ellipse(45,332,81,95,'url(#lamp)')
ellipse(43,366,24,5,'#78666b','#4d4151',1.5)
path('M43 365L43 321Q32 310 30 302','none','#c7ac8a',5)
path('M21 279Q40 266 60 283L63 309Q39 320 17 309Z','#f3d49d','#89736f',2)
ellipse(39,310,23,5,'#ffecc0','#c0a080',1)
ellipse(39,321,44,62,'url(#lamp)')
plant(83,367,.46)
# Sofa at left, pillows and quilt.
ellipse(84,658,129,25,'#574959',extra if False else 'none')
path('M-15 466Q-17 445 8 444L116 460Q138 464 143 493L150 619L-12 610Z','url(#sofa)','#4b4b65',3)
path('M-16 558Q50 530 143 565L167 621Q79 663 -12 636Z','#b5c1cb','#59566c',3)
path('M-8 606Q68 631 162 611L156 646Q63 678 -10 640Z','#6d87a7','#514d64',2)
path('M-9 491Q3 474 21 488L33 593L3 619L-13 599Z','#99afc3','#55566e',2)
path('M122 495Q143 477 153 495L173 603Q168 624 144 619L134 558Z','#a5b8c8','#56546c',2)
path('M21 483Q49 469 68 489L79 535Q55 561 29 545Z','#ebdbc4','#7e7580',2)
path('M37 491Q56 486 65 497L70 531Q53 542 39 534Z','#90aec6','#718ba5',1)
whale(53,516,.22,-15)
path('M75 478Q104 471 118 488L132 544Q109 558 89 544Z','#6a87a8','#4f5873',2)
for x,y in [(94,499),(116,520),(98,536)]:path(f'M{x-4} {y}Q{x} {y-7} {x+4} {y}Q{x} {y+6} {x-4} {y}Z','#d3d9d3','none')
path('M-8 573Q44 560 92 579L97 662L58 689L51 631Q17 617 -9 633Z','#c8b29e','#877a80',1.8)
for i in range(4):path(f'M{12+i*18} 573L{29+i*18} 670','none','#e6d3b7',1.5)
for i in range(5):path(f'M0 {581+i*16}L94 {598+i*13}','none','#a28c85',1)
# Desk, monitor and chair at right.
rect(445,340,98,8,'url(#wood)',2,'#5e4b57',1.5);plant(507,337,.5)
path('M402 436L541 429L555 489L385 499Z','url(#wood)','#5d4c58',2)
path('M388 494L541 482L540 503L389 513Z','#9d776b','#6a5360',2)
path('M405 510L416 669L430 670L426 508Z','#8a6d6b','#655363',1.5)
path('M524 501L514 672L528 673L540 502Z','#85696b','#605264',1.5)
path('M431 350L526 354L526 429L423 433Z','#34445d','#3f3d55',4)
path('M434 355L521 359L520 421L428 426Z','#8bb8cb','#86a8b6',1.5)
ellipse(471,386,40,29,'#a6cfdd');whale(475,389,.35)
rect(441,363,8,9,'#d7dba9',2);rect(441,377,8,9,'#c0d1df',2)
path('M469 432L467 446L488 449L486 431Z','#718494','#4a4d61',1.8)
path('M448 448L500 447L507 453L443 456Z','#8295a4','#575d70',1.3)
path('M440 461L499 456L518 472L452 480Z','#c8d1ca','#797c86',1.5)
for y in [463,467,471]:line(449,y,499,y-4,'#8493a1',1)
ellipse(524,461,8,11,'#95afb5','#5c667b',1)
rect(393,447,23,29,'#e5c6a1',5,'#7e6a6f',1.5);path('M416 451Q435 449 429 462Q426 469 416 463','none','#c8ac8e',4)
ellipse(394,610,65,18,'#595063')
path('M379 428Q412 415 422 444L417 548Q407 573 374 562L359 481Z','#5f769b','#474a68',3)
path('M385 436Q405 431 411 449L404 538Q387 552 373 541L370 484Z','#8198b5','#9dafc0',1.3)
path('M360 554Q389 543 418 558L427 581Q384 600 348 581Z','#94a9bf','#4f526d',2.5)
path('M385 592V651M385 635L355 665M385 635L416 659M385 651L384 676','none','#555c72',5)
for x,y in [(354,665),(418,661),(384,678)]:ellipse(x,y,8,4,'#464a60')
# Whale rug: flattened ellipse gives a low stage for the character.
ellipse(280,754,226,117,'#665d71')
ellipse(280,748,220,115,'#c2c8cc','#ede0bd',4)
ellipse(280,744,210,103,'url(#rug)','#9fadc2',3)
add('<g clip-path="url(#rugclip)">')
for x,y,s in [(151,732,.42),(354,787,.31),(260,683,.33),(423,715,.33),(222,802,.25),(94,778,.21)]:whale(x,y,s,-12)
for n in range(80):
    x=random.randrange(70,485);y=random.randrange(651,842)
    line(x,y,x+3,y+1,'#fff4d9',.7,extra='opacity=".32"')
add('</g>')
# Low foreground table and whale cushions.
path('M-23 744Q56 708 124 744L142 799Q63 844 -21 807Z','url(#wood)','#695766',3)
path('M-16 796Q63 830 139 791L133 812Q53 851 -17 816Z','#8b685f','#67505e',1.5)
path('M12 817L18 913L30 913L33 822Z','#967263','#624d5d',2)
path('M111 823L103 905L117 905L128 814Z','#927063','#624d5d',2)
ellipse(60,763,39,15,'#c5bea8','#787688',1.5)
for x,y in [(37,760),(57,770),(78,758)]:
    ellipse(x,y,10,7,'#bb926a','#7e695e',1)
    for dx,dy in [(-3,-2),(3,1),(0,3)]:ellipse(x+dx,y+dy,1,1,'#765d59')
path('M88 741L106 737L111 758L91 763Z','#d4d8ce','#7b7c87',1.5)
path('M107 740Q123 737 118 751L111 754','none','#d4d8ce',3)
whale(38,909,.92,-13);whale(524,915,.88,22)
# Fine foreground framing, firefly glints, wall prints.
rect(0,0,540,960,'url(#fabric)')
for x,y,s in [(23,162,3),(486,285,3),(154,465,2),(468,679,3),(181,799,2),(332,894,2),(47,704,2),(517,391,2)]:
    ellipse(x,y,13,13,'url(#lamp)');path(f'M{x-s} {y}L{x} {y-s*2}L{x+s} {y}L{x} {y+s*2}Z','#ffe7a2','none')
rect(8,66,47,81,'#a08e83',2,'#e2c7ab',3)
rect(13,71,37,71,'#a3b7c2',0,'#52637e',1)
whale(34,109,.23,-22)
path('M0 953Q270 935 540 953V960H0Z','#344359','none',extra='opacity=".17"')
add('</svg>')
target=Path(__file__).resolve().parents[1]/'public/media/lounge-room.svg'
target.write_text('\n'.join(out),encoding='utf-8')
print(str(target)+' · '+str(target.stat().st_size)+' bytes')
