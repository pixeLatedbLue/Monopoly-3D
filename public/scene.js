/* Monopoly 3D scene: diorama room, board, tokens, houses, dice, camera. Exposes window.SCENE. */
(function(){
'use strict';
const TILES=BOARD.TILES;
const MOBILE=Math.min(screen.width,innerWidth)<820||(window.matchMedia&&matchMedia('(pointer:coarse)').matches);
const skin='dio';
let renderer;

const PI=Math.PI,TAU=PI*2;
const $=s=>document.querySelector(s);
const V3=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const rnd=(a,b)=>a+Math.random()*(b-a);
const easeIO=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
const easeO=t=>1-Math.pow(1-t,3);
const bounceO=t=>{const n=7.5625,d=2.75;if(t<1/d)return n*t*t;if(t<2/d)return n*(t-=1.5/d)*t+.75;if(t<2.5/d)return n*(t-=2.25/d)*t+.9375;return n*(t-=2.625/d)*t+.984375};
const money=n=>'$'+n.toLocaleString('en-US');

const B=10.6,S=9.8,TW=1.6,TD=2.6;
const UP=[[0,-1],[1,0],[0,1],[-1,0]];      /* toward board centre, world (x,z) */
const RIGHT=[[1,0],[0,1],[-1,0],[0,-1]];   /* reading direction */
const ROT=[0,PI/2,PI,-PI/2];               /* canvas rotation per side */
const CROT=[-PI/4,PI/4,3*PI/4,-3*PI/4];    /* corner diagonals */
const ROTY=[0,-PI/2,PI,PI/2];
const INFO=TILES.map((_,i)=>{
 if(i%10===0){const c=[[8.5,8.5],[-8.5,8.5],[-8.5,-8.5],[8.5,-8.5]][i/10];return{cx:c[0],cz:c[1],side:i/10,corner:true}}
 if(i<10)return{cx:6.4-1.6*(i-1),cz:8.5,side:0};
 if(i<20)return{cx:-8.5,cz:6.4-1.6*(i-11),side:1};
 if(i<30)return{cx:-6.4+1.6*(i-21),cz:-8.5,side:2};
 return{cx:8.5,cz:-6.4+1.6*(i-31),side:3};
});
function tileAt(x,z){
 if(Math.abs(x)>S||Math.abs(z)>S)return -1;
 const ix=Math.abs(x)>7.2,iz=Math.abs(z)>7.2;
 if(!ix&&!iz)return -1;
 if(ix&&iz)return x>0?(z>0?0:30):(z>0?10:20);
 if(z>7.2)return 1+clamp(Math.floor((7.2-x)/1.6),0,8);
 if(x<-7.2)return 11+clamp(Math.floor((7.2-z)/1.6),0,8);
 if(z<-7.2)return 21+clamp(Math.floor((x+7.2)/1.6),0,8);
 return 31+clamp(Math.floor((z+7.2)/1.6),0,8);
}
function localToWorld(i,lx,ly){const I=INFO[i];if(I.corner)return[I.cx+lx,I.cz+ly];const R=RIGHT[I.side],U=UP[I.side];return[I.cx+R[0]*lx-U[0]*ly,I.cz+R[1]*lx-U[1]*ly]}

const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(38,1,.5,700);
const rig=new THREE.Group();scene.add(rig);
const add=o=>{rig.add(o);return o};
const anims=[];                          /* per-frame callbacks for the current theme */
let T=0;                                 /* scene clock, seconds */

/* ---------- tweens ---------- */
const tweens=[];
function tween(dur,fn,delay=0){return new Promise(res=>{tweens.push({t0:T+delay,dur,fn,res})})}
function stepTweens(){
 for(let i=tweens.length-1;i>=0;i--){const w=tweens[i];if(T<w.t0)continue;const u=clamp((T-w.t0)/w.dur,0,1);w.fn(u);if(u>=1){tweens.splice(i,1);w.res()}}
}

/* ---------- textures ---------- */
function canvasTex(w,h,draw,srgb=true){const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'),w,h);const t=new THREE.CanvasTexture(c);if(srgb)t.encoding=THREE.sRGBEncoding;t.anisotropy=8;return t}
const KEEP=new Set();
const GLOW=canvasTex(128,128,(g,w,h)=>{const r=g.createRadialGradient(w/2,h/2,0,w/2,h/2,w/2);r.addColorStop(0,'rgba(255,255,255,1)');r.addColorStop(.3,'rgba(255,255,255,.35)');r.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=r;g.fillRect(0,0,w,h)},false);KEEP.add(GLOW);
const SOFT=canvasTex(256,256,(g,w,h)=>{for(let i=0;i<52;i++){const m=i*2.2;g.globalAlpha=.04;g.fillStyle='#fff';g.fillRect(m,m,w-2*m,h-2*m)}},false);KEEP.add(SOFT);
function rr(g,x,y,w,h,r){g.beginPath();g.moveTo(x+r,y);g.arcTo(x+w,y,x+w,y+h,r);g.arcTo(x+w,y+h,x,y+h,r);g.arcTo(x,y+h,x,y,r);g.arcTo(x,y,x+w,y,r);g.closePath()}


const THEMES={
 dio:{label:'Miniature diorama',tag:'CLASSIC EDITION',exposure:.78,tm:0,
  pal:['#955436','#aae0fa','#d93a96','#f7941d','#ed1b24','#fef200','#1fb25a','#0072bb'],
  tx:{font:'"Fredoka",sans-serif',big:'"Fredoka",sans-serif',w:600,tile:'#fbf3dd',edge:'#2a2018',lw:.03,ink:'#2a2018',price:'#2a2018',ic:'#2a2018',glow:null,field:'#cfe7d2',border:'#efe0bd',title:'#d9322b',title2:'#2a2018',pad:['#f5d44a','#f7941d']}}
};
const TH=()=>THEMES.dio;

function text(g,k,s,x,y,size,o){
 g.save();g.scale(1/k,1/k);
 g.font=`${o.w||600} ${size*k}px ${o.f}`;g.textAlign=o.a||'center';g.textBaseline='middle';g.fillStyle=o.c;
 if(o.glow){g.shadowColor=o.glow;g.shadowBlur=o.gb||12}
 if(o.ls&&('letterSpacing' in g))g.letterSpacing=(o.ls*k)+'px';
 g.fillText(s,x*k,y*k);g.restore();
}
function measure(g,k,s,size,o){g.save();g.font=`${o.w||600} ${size*k}px ${o.f}`;if(o.ls&&('letterSpacing' in g))g.letterSpacing=(o.ls*k)+'px';const w=g.measureText(s).width/k;g.restore();return w}
function wrapText(g,k,s,x,y,maxW,size,o,lh=1.12){
 const words=s.split(' ');let sz=size;
 for(let n=0;n<14;n++){if(words.every(w=>measure(g,k,w,sz,o)<=maxW))break;sz*=.92}
 const lines=[];let cur='';
 words.forEach(w=>{const t=cur?cur+' '+w:w;if(measure(g,k,t,sz,o)<=maxW||!cur)cur=t;else{lines.push(cur);cur=w}});
 lines.push(cur);
 const y0=y-(lines.length-1)*sz*lh/2;
 lines.forEach((l,i)=>text(g,k,l,x,y0+i*sz*lh,sz,o));
 return lines.length*sz*lh;
}
const icons={
 rail(g,x,y,s,c){g.save();g.translate(x,y);g.scale(s,s);g.fillStyle=c;rr(g,-.34,-.16,.68,.34,.07);g.fill();g.fillRect(-.12,-.34,.24,.2);g.fillRect(.18,-.28,.1,.14);g.beginPath();g.arc(-.2,.22,.09,0,TAU);g.arc(.2,.22,.09,0,TAU);g.fill();g.restore()},
 bulb(g,x,y,s,c){g.save();g.translate(x,y);g.scale(s,s);g.fillStyle=c;g.beginPath();g.arc(0,-.1,.22,0,TAU);g.fill();g.fillRect(-.1,.1,.2,.06);g.fillRect(-.08,.18,.16,.05);g.restore()},
 drop(g,x,y,s,c){g.save();g.translate(x,y);g.scale(s,s);g.fillStyle=c;g.beginPath();g.moveTo(0,-.32);g.bezierCurveTo(.26,-.02,.24,.3,0,.3);g.bezierCurveTo(-.24,.3,-.26,-.02,0,-.32);g.fill();g.restore()},
 chest(g,x,y,s,c){g.save();g.translate(x,y);g.scale(s,s);g.fillStyle=c;rr(g,-.32,-.04,.64,.36,.04);g.fill();g.beginPath();g.moveTo(-.32,-.04);g.quadraticCurveTo(0,-.4,.32,-.04);g.fill();g.globalCompositeOperation='destination-out';g.fillRect(-.04,.06,.08,.12);g.restore()},
 coin(g,x,y,s,c,tx){g.save();g.translate(x,y);g.scale(s,s);g.strokeStyle=c;g.lineWidth=.07;g.beginPath();g.arc(0,0,.3,0,TAU);g.stroke();g.restore()},
 car(g,x,y,s,c){g.save();g.translate(x,y);g.scale(s,s);g.fillStyle=c;rr(g,-.4,-.02,.8,.22,.06);g.fill();g.beginPath();g.moveTo(-.22,-.02);g.lineTo(-.12,-.22);g.lineTo(.14,-.22);g.lineTo(.26,-.02);g.fill();g.beginPath();g.arc(-.22,.22,.09,0,TAU);g.arc(.22,.22,.09,0,TAU);g.fill();g.restore()},
 siren(g,x,y,s,c){g.save();g.translate(x,y);g.scale(s,s);g.fillStyle=c;g.beginPath();g.arc(0,.05,.24,PI,0);g.fill();g.fillRect(-.3,.05,.6,.1);g.lineWidth=.05;g.strokeStyle=c;for(let a=-2;a<=2;a++){if(a===0)continue;g.beginPath();g.moveTo(Math.sin(a*.5)*.3,-.2*Math.cos(a*.5)+.02);g.lineTo(Math.sin(a*.5)*.44,-.36*Math.cos(a*.5)+.02);g.stroke()}g.restore()}
};
function drawEdgeTile(g,k,i,tx,pal){
 const t=TILES[i],w=TW,d=TD,o={f:tx.font,w:tx.w,c:tx.ink},op={f:tx.font,w:tx.w,c:tx.price};
 g.fillStyle=tx.tile;g.fillRect(-w/2,-d/2,w,d);
 g.lineWidth=tx.lw;g.strokeStyle=tx.edge;if(tx.glow){g.shadowColor=tx.glow;g.shadowBlur=10}
 g.strokeRect(-w/2,-d/2,w,d);g.shadowBlur=0;
 if(t.t==='prop'){
  g.fillStyle=pal[t.g];g.fillRect(-w/2,-d/2,w,.55);g.strokeRect(-w/2,-d/2,w,.55);
  wrapText(g,k,t.n.toUpperCase(),0,-.1,1.38,.2,o);
  text(g,k,'$'+t.p,0,1.0,.24,op);
 }else if(t.t==='rail'){
  icons.rail(g,0,-.55,.78,tx.ic);wrapText(g,k,t.n.toUpperCase(),0,.32,1.38,.2,o);text(g,k,'$'+t.p,0,1.0,.24,op);
 }else if(t.t==='util'){
  icons[t.k](g,0,-.5,.9,tx.ic);wrapText(g,k,t.n.toUpperCase(),0,.3,1.38,.2,o);text(g,k,'$'+t.p,0,1.0,.24,op);
 }else if(t.t==='chance'){
  text(g,k,'CHANCE',0,-.92,.22,o);text(g,k,'?',0,.2,1.15,{f:tx.big,w:700,c:tx.title2,glow:tx.glow});
 }else if(t.t==='chest'){
  wrapText(g,k,'COMMUNITY CHEST',0,-.82,1.38,.2,o);icons.chest(g,0,.3,1.1,tx.ic);
 }else if(t.t==='tax'){
  wrapText(g,k,t.n.toUpperCase(),0,-.82,1.38,.22,o);icons.coin(g,0,.15,1.0,tx.ic);text(g,k,'$',0,.15,.4,{f:tx.big,w:700,c:tx.ic});text(g,k,'PAY $'+t.p,0,1.0,.22,op);
 }
}
function drawCorner(g,k,i,tx){
 const t=TILES[i],h=1.3,o={f:tx.font,w:tx.w,c:tx.ink},ob={f:tx.big,w:700,c:tx.title,glow:tx.glow};
 g.fillStyle=tx.tile;g.fillRect(-h,-h,2*h,2*h);
 g.lineWidth=tx.lw;g.strokeStyle=tx.edge;if(tx.glow){g.shadowColor=tx.glow;g.shadowBlur=10}g.strokeRect(-h,-h,2*h,2*h);g.shadowBlur=0;
 if(t.t==='jail'){
  g.fillStyle=skin==='dio'?'#f7941d':skin==='deco'?'#a85a1c':skin==='neon'?'rgba(255,138,31,.55)':'rgba(255,178,90,.3)';g.fillRect(-.15,-1.3,1.45,1.45);g.lineWidth=tx.lw;g.strokeRect(-.15,-1.3,1.45,1.45);
  g.strokeStyle=tx.ink;g.lineWidth=.035;for(let b=0;b<5;b++){g.beginPath();g.moveTo(.0+b*.3,-1.2);g.lineTo(.0+b*.3,.05);g.stroke()}
  text(g,k,'IN JAIL',.58,-.62,.17,{f:tx.font,w:700,c:skin==='dio'?'#fff':tx.ink});
  text(g,k,'JUST',-.72,.35,.2,o);text(g,k,'VISITING',-.2,.95,.2,o);
 }else{
  g.save();g.rotate(CROT[i/10]);
  if(t.t==='go'){
   text(g,k,'COLLECT',0,-.78,.17,o);text(g,k,'$200 SALARY',0,-.56,.17,o);text(g,k,'AS YOU PASS',0,-.34,.17,o);text(g,k,'GO',0,.28,.82,{f:tx.big,w:700,c:tx.title,glow:tx.glow,gb:22});
  }else if(t.t==='park'){
   text(g,k,'FREE',0,-.62,.42,{f:tx.big,w:700,c:tx.title,glow:tx.glow});text(g,k,'PARKING',0,-.18,.3,o);icons.car(g,0,.52,1.5,tx.ic);
  }else{
   text(g,k,'GO TO',0,-.62,.34,o);text(g,k,'JAIL',0,-.2,.5,{f:tx.big,w:700,c:tx.title2,glow:tx.glow});icons.siren(g,0,.55,1.5,tx.title2);
  }
  g.restore();
  if(t.t==='go'){g.strokeStyle=tx.title;g.fillStyle=tx.title;g.lineWidth=.07;g.beginPath();g.moveTo(.9,1.02);g.lineTo(-.5,1.02);g.stroke();g.beginPath();g.moveTo(-.85,1.02);g.lineTo(-.45,.84);g.lineTo(-.45,1.2);g.closePath();g.fill()}
 }
}

function paintBoard(id){
 const th=THEMES[id],tx=th.tx,pal=th.pal;
 const SZ=Math.min(MOBILE?2048:4096,renderer.capabilities.maxTextureSize);
 const cv=document.createElement('canvas');cv.width=cv.height=SZ;const g=cv.getContext('2d');const k=SZ/(2*B);
 g.scale(k,k);g.translate(B,B);
 if(id!=='holo'){g.fillStyle=tx.border;g.fillRect(-B,-B,2*B,2*B)}
 /* border band decoration */
 g.save();g.lineWidth=.05;
 if(id==='neon'){g.strokeStyle='#19f0ff';g.shadowColor='#19f0ff';g.shadowBlur=18;g.strokeRect(-B+.22,-B+.22,2*B-.44,2*B-.44);g.strokeStyle='#ff2bd6';g.shadowColor='#ff2bd6';g.strokeRect(-S-.2,-S-.2,2*S+.4,2*S+.4)}
 if(id==='deco'){g.strokeStyle='#c9a24b';g.lineWidth=.04;g.strokeRect(-B+.3,-B+.3,2*B-.6,2*B-.6);g.lineWidth=.02;g.strokeRect(-B+.42,-B+.42,2*B-.84,2*B-.84);for(let a=-9;a<=9;a++){for(const s of[-1,1]){g.fillStyle='#c9a24b';g.fillRect(a*1.0-.12,s*(B-.36)-.12,.24,.24);g.fillRect(s*(B-.36)-.12,a*1.0-.12,.24,.24)}}}
 if(id==='dio'){g.strokeStyle='#2a2018';g.lineWidth=.06;g.strokeRect(-B+.18,-B+.18,2*B-.36,2*B-.36);g.lineWidth=.03;g.strokeRect(-S-.14,-S-.14,2*S+.28,2*S+.28)}
 if(id==='holo'){g.strokeStyle='#7cf9ff';g.shadowColor='#7cf9ff';g.shadowBlur=16;g.lineWidth=.04;g.strokeRect(-B+.2,-B+.2,2*B-.4,2*B-.4);g.lineWidth=.02;for(let a=-B+.6;a<B-.5;a+=.6){g.beginPath();g.moveTo(a,-B+.2);g.lineTo(a,-B+.5);g.moveTo(a,B-.2);g.lineTo(a,B-.5);g.moveTo(-B+.2,a);g.lineTo(-B+.5,a);g.moveTo(B-.2,a);g.lineTo(B-.5,a);g.stroke()}}
 g.restore();
 /* centre field */
 g.fillStyle=tx.field;g.fillRect(-7.2,-7.2,14.4,14.4);
 g.save();
 if(id==='neon'){g.strokeStyle='rgba(25,240,255,.09)';g.lineWidth=.02;for(let a=-7.2;a<=7.2;a+=.8){g.beginPath();g.moveTo(a,-7.2);g.lineTo(a,7.2);g.moveTo(-7.2,a);g.lineTo(7.2,a);g.stroke()}}
 if(id==='deco'){g.beginPath();g.rect(-7.2,-7.2,14.4,14.4);g.clip();for(let a=0;a<36;a++){g.fillStyle=a%2?'rgba(212,175,55,.07)':'rgba(0,0,0,.18)';g.beginPath();g.moveTo(0,0);g.arc(0,0,12,a*TAU/36,(a+1)*TAU/36);g.closePath();g.fill()}g.strokeStyle='rgba(212,175,55,.55)';g.lineWidth=.04;for(const r of[2.6,3.2,5.8]){g.beginPath();g.arc(0,0,r,0,TAU);g.stroke()}}
 if(id==='holo'){g.strokeStyle='rgba(124,249,255,.14)';g.lineWidth=.02;for(let a=-7.2;a<=7.2;a+=.6){g.beginPath();g.moveTo(a,-7.2);g.lineTo(a,7.2);g.moveTo(-7.2,a);g.lineTo(7.2,a);g.stroke()}g.strokeStyle='rgba(124,249,255,.6)';g.lineWidth=.03;g.beginPath();g.arc(0,0,5.4,0,TAU);g.stroke();g.setLineDash([.2,.2]);g.beginPath();g.arc(0,0,6.2,0,TAU);g.stroke()}
 g.restore();
 /* tiles */
 for(let i=0;i<40;i++){const I=INFO[i];g.save();g.translate(I.cx,I.cz);
  if(I.corner)drawCorner(g,k,i,tx);else{g.rotate(ROT[I.side]);drawEdgeTile(g,k,i,tx,pal)}
  g.restore()}
 /* centre title + card pads */
 g.save();g.rotate(-PI/4);
 const big={f:tx.big,w:700,c:tx.title,glow:tx.glow,gb:26,ls:id==='deco'?.12:.04};
 let fs=1.5;while(measure(g,k,'MONOPOLY',fs,big)>9.2)fs*=.96;
 text(g,k,'MONOPOLY',0,0,fs,big);
 text(g,k,th.tag,0,fs*.62,.3,{f:tx.font,w:700,c:tx.title2,ls:.2,glow:tx.glow,gb:10});
 g.restore();
 [[-4.3,-4.3,'COMMUNITY','CHEST',tx.pad[0]],[4.3,4.3,'CHANCE','',tx.pad[1]]].forEach(([x,z,a,b,c])=>{
  g.save();g.translate(x,z);g.rotate(-PI/4);g.fillStyle=c;g.globalAlpha=id==='holo'?.25:id==='neon'?.22:1;rr(g,-1.75,-1.2,3.5,2.4,.18);g.fill();g.globalAlpha=1;
  g.lineWidth=.04;g.strokeStyle=tx.edge;if(tx.glow){g.shadowColor=tx.glow;g.shadowBlur=10}g.stroke();g.shadowBlur=0;
  text(g,k,a,0,b?-.2:0,.26,{f:tx.font,w:700,c:id==='dio'?'#2a2018':tx.ink,ls:.06});if(b)text(g,k,b,0,.2,.26,{f:tx.font,w:700,c:id==='dio'?'#2a2018':tx.ink,ls:.06});
  g.restore()});
 const tex=new THREE.CanvasTexture(cv);tex.encoding=THREE.sRGBEncoding;tex.anisotropy=renderer.capabilities.getMaxAnisotropy();
 return tex;
}

/* ---------- geometry helpers ---------- */
function ringMesh(outer,inner,h,mat,bevel){
 const s=new THREE.Shape();s.moveTo(-outer,-outer);s.lineTo(outer,-outer);s.lineTo(outer,outer);s.lineTo(-outer,outer);s.closePath();
 const hole=new THREE.Path();hole.moveTo(-inner,-inner);hole.lineTo(-inner,inner);hole.lineTo(inner,inner);hole.lineTo(inner,-inner);hole.closePath();s.holes.push(hole);
 const g=new THREE.ExtrudeGeometry(s,{depth:h,bevelEnabled:bevel>0,bevelThickness:bevel,bevelSize:bevel,bevelSegments:2});g.rotateX(-PI/2);
 const m=new THREE.Mesh(g,mat);m.castShadow=true;m.receiveShadow=true;return m;
}
function roundSlab(half,r,h,bevel,mat){
 const s=new THREE.Shape(),a=half;
 s.moveTo(-a+r,-a);s.lineTo(a-r,-a);s.quadraticCurveTo(a,-a,a,-a+r);s.lineTo(a,a-r);s.quadraticCurveTo(a,a,a-r,a);s.lineTo(-a+r,a);s.quadraticCurveTo(-a,a,-a,a-r);s.lineTo(-a,-a+r);s.quadraticCurveTo(-a,-a,-a+r,-a);
 const g=new THREE.ExtrudeGeometry(s,{depth:h,bevelEnabled:true,bevelThickness:bevel,bevelSize:bevel,bevelSegments:4,curveSegments:10});g.rotateX(-PI/2);g.translate(0,-h-bevel,0);
 const m=new THREE.Mesh(g,mat);m.castShadow=true;m.receiveShadow=true;return m;
}
function roundedBox(s,r,seg){
 const g=new THREE.BoxGeometry(s,s,s,seg,seg,seg),p=g.attributes.position,n=g.attributes.normal,h=s/2-r,v=V3(),c=V3(),d=V3();
 for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i);c.set(clamp(v.x,-h,h),clamp(v.y,-h,h),clamp(v.z,-h,h));d.subVectors(v,c);if(d.lengthSq()>1e-9){d.normalize();v.copy(c).addScaledVector(d,r);n.setXYZ(i,d.x,d.y,d.z)}p.setXYZ(i,v.x,v.y,v.z)}
 return g;
}
function points(n,spread,h,color,size,opacity,speed,additive=true){
 const pos=new Float32Array(n*3);for(let i=0;i<n;i++){pos[i*3]=rnd(-spread,spread);pos[i*3+1]=rnd(0,h);pos[i*3+2]=rnd(-spread,spread)}
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
 const mat=new THREE.PointsMaterial({map:GLOW,color,size,transparent:true,opacity,depthWrite:false,sizeAttenuation:true,blending:additive?THREE.AdditiveBlending:THREE.NormalBlending});
 const pts=new THREE.Points(geo,mat);add(pts);
 anims.push((t,dt)=>{const a=geo.attributes.position.array;for(let i=0;i<n;i++){a[i*3+1]+=speed*dt*(.4+((i*37)%10)/12);a[i*3]+=Math.sin(t*.4+i)*.004;if(a[i*3+1]>h)a[i*3+1]=0}geo.attributes.position.needsUpdate=true});
 return pts;
}
function spill(color,size,opacity,rot,y=-.9){
 const m=new THREE.Mesh(new THREE.PlaneGeometry(size,size),new THREE.MeshBasicMaterial({map:SOFT,color,transparent:true,opacity,blending:THREE.AdditiveBlending,depthWrite:false}));
 m.rotation.x=-PI/2;m.rotation.z=rot;m.position.y=y;add(m);return m;
}


function gable(w,h,d){const s=new THREE.Shape();s.moveTo(-w/2,0);s.lineTo(w/2,0);s.lineTo(0,h);s.closePath();const g=new THREE.ExtrudeGeometry(s,{depth:d,bevelEnabled:false});g.translate(0,0,-d/2);return g}

/* ---------- the room around the table ---------- */
const FLOOR=-36,CEIL=82,RW=96,TOP=-1.2;      /* floor y, ceiling y, room half-width, table-top y */
const SEATS=[[-9,29,0],[9,29,0],[-35,-8,-PI/2],[-35,8,-PI/2],[35,-8,PI/2],[35,8,PI/2],[-9,-29,PI],[9,-29,PI]];
const chairCush=[];                            /* cushion materials, by seat */
let tray=null;
function stdM(o){return new THREE.MeshStandardMaterial(o)}
function boxM(w,h,d,mat,x,y,z,o={}){const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);m.position.set(x,y,z);m.castShadow=o.cast!==false;m.receiveShadow=o.recv!==false;if(o.ry)m.rotation.y=o.ry;add(m);return m}
function cylM(rt,rb,h,mat,x,y,z,seg=20,o={}){const m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg,1,o.open),mat);m.position.set(x,y,z);m.castShadow=o.cast!==false;m.receiveShadow=true;add(m);return m}
function glowSprite(x,y,z,size,color,op){const s=new THREE.Sprite(new THREE.SpriteMaterial({map:GLOW,color,transparent:true,opacity:op,blending:THREE.AdditiveBlending,depthWrite:false}));s.scale.set(size,size,1);s.position.set(x,y,z);add(s);return s}

function planksTex(){return canvasTex(1024,1024,(g,w,h)=>{
 const rows=8,ph=h/rows;
 for(let r=0;r<rows;r++){let x=-((r*173)%300);
  while(x<w){const len=rnd(260,520),sh=rnd(-9,9);
   g.fillStyle=`rgb(${128+sh|0},${86+sh*.7|0},${54+sh*.5|0})`;g.fillRect(x,r*ph,len,ph-2);
   g.fillStyle='rgba(30,15,5,.5)';g.fillRect(x+len-2,r*ph,2,ph);
   g.strokeStyle='rgba(50,25,8,.15)';
   for(let k=0;k<7;k++){g.lineWidth=rnd(.6,1.6);const y=r*ph+rnd(4,ph-4);g.beginPath();g.moveTo(x,y);g.bezierCurveTo(x+len*.3,y+rnd(-3,3),x+len*.6,y+rnd(-3,3),x+len,y+rnd(-2,2));g.stroke()}
   x+=len}
  g.fillStyle='rgba(30,15,5,.55)';g.fillRect(0,r*ph+ph-2,w,2)}
})}
function wallTex(Hp){return canvasTex(512,Hp,(g,w,h)=>{
 const split=h*.68;
 g.fillStyle='#8fb3a0';g.fillRect(0,0,w,split);
 for(let x=0;x<w;x+=64){g.fillStyle='rgba(255,255,255,.08)';g.fillRect(x,0,32,split)}
 g.strokeStyle='rgba(255,255,255,.2)';g.lineWidth=2;
 for(let y=60;y<split-30;y+=110)for(let x=32;x<w;x+=64){g.beginPath();g.moveTo(x,y-15);g.lineTo(x+10,y);g.lineTo(x,y+15);g.lineTo(x-10,y);g.closePath();g.stroke()}
 const sh=g.createLinearGradient(0,0,0,split);sh.addColorStop(0,'rgba(0,0,0,.28)');sh.addColorStop(.18,'rgba(0,0,0,0)');g.fillStyle=sh;g.fillRect(0,0,w,split);
 g.fillStyle='#f3e8cc';g.fillRect(0,split-16,w,32);g.fillStyle='rgba(0,0,0,.2)';g.fillRect(0,split+16,w,6);
 g.fillStyle='#e9dab6';g.fillRect(0,split+16,w,h-split-16);
 for(let x=0;x<w;x+=128){g.fillStyle='rgba(120,90,50,.10)';g.fillRect(x+14,split+52,100,h-split-136);g.strokeStyle='rgba(120,90,50,.5)';g.lineWidth=3;g.strokeRect(x+14,split+52,100,h-split-136)}
 g.fillStyle='#c4a572';g.fillRect(0,h-40,w,40);g.fillStyle='rgba(0,0,0,.28)';g.fillRect(0,h-40,w,4);
})}
function rugTex(){return canvasTex(1024,768,(g,w,h)=>{
 g.fillStyle='#d9c79a';g.fillRect(0,0,w,h);
 g.fillStyle='#8c2f39';g.fillRect(34,34,w-68,h-68);
 g.strokeStyle='#e0b24c';g.lineWidth=10;g.strokeRect(58,58,w-116,h-116);
 g.strokeStyle='#e9dfc2';g.lineWidth=4;g.strokeRect(80,80,w-160,h-160);
 for(let x=110;x<w-100;x+=46){for(const y of[104,h-104]){g.fillStyle='#e0b24c';g.beginPath();g.moveTo(x,y-14);g.lineTo(x+14,y);g.lineTo(x,y+14);g.lineTo(x-14,y);g.fill()}}
 for(let y=150;y<h-130;y+=46){for(const x of[104,w-104]){g.fillStyle='#e0b24c';g.beginPath();g.moveTo(x,y-14);g.lineTo(x+14,y);g.lineTo(x,y+14);g.lineTo(x-14,y);g.fill()}}
 g.save();g.translate(w/2,h/2);
 for(let k=0;k<4;k++){g.fillStyle=['#1f5f6b','#e0b24c','#f1e7c9','#b8473d'][k];const s=300-k*62;g.beginPath();g.moveTo(0,-s*.62);g.lineTo(s,0);g.lineTo(0,s*.62);g.lineTo(-s,0);g.closePath();g.fill()}
 g.restore();
 g.globalAlpha=.07;for(let i=0;i<9000;i++){g.fillStyle=Math.random()<.5?'#000':'#fff';g.fillRect(rnd(0,w),rnd(0,h),2,2)}
 g.globalAlpha=1;g.fillStyle='#efe4c4';for(let x=0;x<w;x+=8){g.fillRect(x,0,3,16);g.fillRect(x,h-16,3,16)}
})}
function skyTex(){return canvasTex(512,576,(g,w,h)=>{
 const s=g.createLinearGradient(0,0,0,h);s.addColorStop(0,'#7fc4ee');s.addColorStop(.62,'#cfeaf7');s.addColorStop(1,'#fdf2d0');g.fillStyle=s;g.fillRect(0,0,w,h);
 const sun=g.createRadialGradient(w*.7,h*.34,0,w*.7,h*.34,170);sun.addColorStop(0,'rgba(255,250,220,1)');sun.addColorStop(.12,'rgba(255,244,200,.9)');sun.addColorStop(1,'rgba(255,244,200,0)');g.fillStyle=sun;g.fillRect(0,0,w,h);
 g.fillStyle='rgba(255,255,255,.85)';for(const[x,y,r]of[[90,120,46],[150,138,38],[60,150,34],[360,80,34],[410,92,42]]){g.beginPath();g.ellipse(x,y,r*1.6,r*.6,0,0,TAU);g.fill()}
 g.fillStyle='#8fbf86';g.beginPath();g.moveTo(0,h*.78);g.bezierCurveTo(w*.2,h*.6,w*.4,h*.74,w*.55,h*.68);g.bezierCurveTo(w*.75,h*.6,w*.9,h*.74,w,h*.7);g.lineTo(w,h);g.lineTo(0,h);g.fill();
 g.fillStyle='#6aa56a';g.beginPath();g.moveTo(0,h*.88);g.bezierCurveTo(w*.3,h*.8,w*.6,h*.92,w,h*.84);g.lineTo(w,h);g.lineTo(0,h);g.fill();
 for(let i=0;i<9;i++){const x=40+i*52+rnd(-10,10),y=h*.88+rnd(-6,8);g.fillStyle='#4f8a55';g.beginPath();g.arc(x,y,rnd(12,20),0,TAU);g.fill()}
})}
function pictureTex(k){return canvasTex(256,192,(g,w,h)=>{
 const pals=[['#f6d8a8','#e98a5b','#b24a3a','#5b3a4a'],['#cfe8ee','#7db3c9','#3e7f9c','#1f4a63'],['#f3e4b6','#c7b96a','#7f9a4e','#3b5f3a']][k%3];
 g.fillStyle=pals[0];g.fillRect(0,0,w,h);
 g.fillStyle=pals[1];g.beginPath();g.arc(w*(.3+.2*k),h*.38,34,0,TAU);g.fill();
 g.fillStyle=pals[2];g.beginPath();g.moveTo(0,h*.72);g.quadraticCurveTo(w*.3,h*.42,w*.55,h*.7);g.quadraticCurveTo(w*.8,h*.52,w,h*.74);g.lineTo(w,h);g.lineTo(0,h);g.fill();
 g.fillStyle=pals[3];g.beginPath();g.moveTo(0,h*.85);g.quadraticCurveTo(w*.5,h*.66,w,h*.88);g.lineTo(w,h);g.lineTo(0,h);g.fill();
})}
function shaftTex(){return canvasTex(64,256,(g,w,h)=>{const l=g.createLinearGradient(0,0,0,h);l.addColorStop(0,'rgba(255,240,200,.9)');l.addColorStop(.5,'rgba(255,240,200,.35)');l.addColorStop(1,'rgba(255,240,200,0)');g.fillStyle=l;g.fillRect(0,0,w,h);const e=g.createLinearGradient(0,0,w,0);e.addColorStop(0,'rgba(0,0,0,1)');e.addColorStop(.2,'rgba(0,0,0,0)');e.addColorStop(.8,'rgba(0,0,0,0)');e.addColorStop(1,'rgba(0,0,0,1)');g.globalCompositeOperation='destination-out';g.fillStyle=e;g.fillRect(0,0,w,h)},false)}

function makeChair(si){
 const [x,z,ry]=SEATS[si],g=new THREE.Group(),wood=stdM({color:0x7a4a2a,roughness:.6});
 const cush=stdM({color:0xb9a98c,roughness:.8});chairCush[si]=cush;
 const sy=FLOOR+16;
 const add1=(w,h,d,m,px,py,pz)=>{const b=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);b.position.set(px,py,pz);b.castShadow=true;b.receiveShadow=true;g.add(b);return b};
 add1(8,1.4,8,wood,0,sy,0);add1(7,1.2,7,cush,0,sy+1.2,0);
 [[-3.4,-3.4],[3.4,-3.4],[-3.4,3.4],[3.4,3.4]].forEach(([a,b])=>add1(1,16,1,wood,a,FLOOR+8,b));
 add1(8,13,1,wood,0,sy+7.4,3.6);add1(6,8,.6,cush,0,sy+8.6,3.1);
 g.position.set(x,0,z);g.rotation.y=ry;add(g);return g;
}
function makeCat(x,z,ry){
 const g=new THREE.Group(),fur=stdM({color:0xd9893d,roughness:.9}),cream=stdM({color:0xf3dcb8,roughness:.9});
 const body=new THREE.Mesh(new THREE.SphereGeometry(1,20,14),fur);body.scale.set(4.2,2.4,2.9);body.position.y=2.2;body.castShadow=true;g.add(body);
 const head=new THREE.Mesh(new THREE.SphereGeometry(1.7,18,14),fur);head.position.set(4.2,2.4,.5);head.castShadow=true;g.add(head);
 const muz=new THREE.Mesh(new THREE.SphereGeometry(.8,12,10),cream);muz.position.set(5.5,2.0,.6);g.add(muz);
 [[4.2,-.2],[4.2,1.2]].forEach(([a,b],i)=>{const e=new THREE.Mesh(new THREE.ConeGeometry(.6,1.2,4),fur);e.position.set(a-.2,4.0,b-(i?-.1:.5));e.rotation.z=-.15;g.add(e)});
 const tail=new THREE.Mesh(new THREE.TorusGeometry(2.4,.5,8,24,PI*1.15),fur);tail.rotation.x=PI/2;tail.rotation.z=.4;tail.position.set(-2.4,.7,1.6);g.add(tail);
 g.position.set(x,FLOOR+.05,z);g.rotation.y=ry;add(g);
 anims.push(t=>{const s=1+.025*Math.sin(t*1.6);body.scale.set(4.2,2.4*s,2.9*s)});return g;
}
function makePlant(x,z){
 const g=new THREE.Group(),pot=stdM({color:0xb4553a,roughness:.7}),leaf=stdM({color:0x3f8f4e,roughness:.6}),leaf2=stdM({color:0x2f7a43,roughness:.6});
 const p=new THREE.Mesh(new THREE.CylinderGeometry(5,3.6,8,20),pot);p.position.y=FLOOR+4;p.castShadow=true;g.add(p);
 const soil=new THREE.Mesh(new THREE.CylinderGeometry(4.6,4.6,.6,16),stdM({color:0x3a2a1c}));soil.position.y=FLOOR+8;g.add(soil);
 for(let i=0;i<14;i++){const a=i/14*TAU,h=rnd(10,24),l=new THREE.Mesh(new THREE.SphereGeometry(1,10,8),i%2?leaf:leaf2);l.scale.set(1.5,h/2,.45);l.position.set(Math.cos(a)*2.2,FLOOR+8+h*.5,Math.sin(a)*2.2);l.rotation.z=Math.cos(a)*.5;l.rotation.x=-Math.sin(a)*.5;l.castShadow=true;g.add(l)}
 g.position.set(x,0,z);add(g);
}
function makeShelf(){
 const x=RW-4,z=-26,wood=stdM({color:0x6a4128,roughness:.6});
 const W=40,H=62,D=8,y0=FLOOR;
 boxM(2,H,D,wood,x,y0+H/2,z-W/2);boxM(2,H,D,wood,x,y0+H/2,z+W/2);boxM(D,H,1,wood,x+D/2-.4,y0+H/2,z,{ry:0});
 const shelves=5;for(let i=0;i<=shelves;i++)boxM(D,1.2,W+2,wood,x,y0+.6+i*(H-1.2)/shelves,z);
 const books=[],per=[];const cols=[0xb8473d,0x2f6f8f,0xe0b24c,0x4f8a55,0x7a4a8f,0xe4572e,0x2a2a35,0xd9c79a];
 const geo=new THREE.BoxGeometry(1,1,1),mat=stdM({roughness:.7}),n=170,im=new THREE.InstancedMesh(geo,mat,n);im.castShadow=true;im.receiveShadow=true;
 const m4=new THREE.Matrix4(),c=new THREE.Color();let k=0;
 for(let s=0;s<shelves&&k<n;s++){let zz=z-W/2+2;const base=y0+1.2+s*(H-1.2)/shelves;
  while(zz<z+W/2-2&&k<n){const w=rnd(.9,2),h=rnd(7.5,10.6),d=rnd(5,6.4);if(Math.random()<.08){zz+=rnd(3,5);continue}
   m4.compose(new THREE.Vector3(x-.3,base+h/2,zz+w/2),new THREE.Quaternion().setFromEuler(new THREE.Euler(0,0,Math.random()<.06?rnd(-.25,.25):0)),new THREE.Vector3(d,h,w));
   im.setMatrixAt(k,m4);c.setHex(cols[Math.random()*cols.length|0]);im.setColorAt(k,c);k++;zz+=w+.08}}
 im.count=k;im.instanceColor.needsUpdate=true;add(im);
 const gold=stdM({color:0xe0b24c,metalness:.8,roughness:.3});
 cylM(1.6,1.2,2.4,gold,x,y0+1.2+(H-1.2)/shelves*4+1.4,z+14,12);cylM(.4,.4,2,gold,x,y0+1.2+(H-1.2)/shelves*4+3.6,z+14,10);
}
function makeWindow(){
 const x=-RW+.3,zc=-18,yc=18,ww=44,hh=50,white=stdM({color:0xf6efe0,roughness:.5});
 const sky=new THREE.Mesh(new THREE.PlaneGeometry(ww,hh),new THREE.MeshBasicMaterial({map:skyTex()}));sky.rotation.y=PI/2;sky.position.set(x+.1,yc,zc);add(sky);
 boxM(1.4,hh+4,3,white,x+.8,yc,zc-ww/2-1);boxM(1.4,hh+4,3,white,x+.8,yc,zc+ww/2+1);
 boxM(1.4,3,ww+6,white,x+.8,yc+hh/2+1.4,zc);boxM(3,2.4,ww+9,white,x+1.6,yc-hh/2-1.2,zc);
 boxM(.8,hh,1.2,white,x+.9,yc,zc);boxM(.8,1.2,ww,white,x+.9,yc+4,zc);
 const cur=stdM({color:0xd9a441,roughness:.9});
 for(const s of[-1,1]){const cz=zc+s*(ww/2+4.5);for(let i=0;i<5;i++){const w=2.2;const b=boxM(2.4+(i%2)*.6,hh+14,w,cur,x+2.4,yc+3,cz-s*(i-2)*2.2*.9);b.castShadow=false}}
 boxM(1,2,ww+16,stdM({color:0x8a5a32,roughness:.5}),x+2.6,yc+hh/2+9,zc);
 /* light shaft: window rect projected along the sun ray down to the floor */
 const sun=SUN_DIR;const topY=yc+hh/2,botY=yc-hh/2,tt=(topY-FLOOR)/(-sun.y),tb=(botY-FLOOR)/(-sun.y);
 const p=new Float32Array([x+1,botY,zc-ww/2, x+1,botY,zc+ww/2, x+1+sun.x*tb,FLOOR+.2,zc-ww/2+sun.z*tb, x+1+sun.x*tb,FLOOR+.2,zc+ww/2+sun.z*tb, x+1,topY,zc-ww/2, x+1,topY,zc+ww/2, x+1+sun.x*tt,FLOOR+.2,zc-ww/2+sun.z*tt, x+1+sun.x*tt,FLOOR+.2,zc+ww/2+sun.z*tt]);
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(p,3));
 geo.setAttribute('uv',new THREE.BufferAttribute(new Float32Array([0,0,1,0,0,1,1,1, 0,0,1,0,0,1,1,1]),2));
 geo.setIndex([4,5,6,5,7,6, 0,1,2,1,3,2]);
 const mat=new THREE.MeshBasicMaterial({map:shaftTex(),color:0xfff0c8,transparent:true,opacity:.1,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide});
 const sh=new THREE.Mesh(geo,mat);sh.frustumCulled=false;add(sh);
 anims.push(t=>{mat.opacity=.085+.02*Math.sin(t*.5)});
}
const SUN_DIR=V3(.6,-.68,-.3).normalize();      /* direction the sunlight travels (from window, down and toward the table) */

function buildRoom(){
 scene.background=new THREE.Color(0x3a2a1c);scene.fog=null;
 const Hw=CEIL-FLOOR,Hp=Math.round(512*Hw/(2*RW/5));
 /* floor + rug */
 const fl=planksTex();fl.wrapS=fl.wrapT=THREE.RepeatWrapping;fl.repeat.set(7,7);
 const floor=new THREE.Mesh(new THREE.PlaneGeometry(2*RW,2*RW),stdM({map:fl,roughness:.55}));floor.rotation.x=-PI/2;floor.position.y=FLOOR;floor.receiveShadow=true;add(floor);
 const rug=new THREE.Mesh(new THREE.PlaneGeometry(132,100),stdM({map:rugTex(),roughness:1}));rug.rotation.x=-PI/2;rug.position.y=FLOOR+.12;rug.receiveShadow=true;add(rug);
 /* walls */
 const wt=wallTex(Hp);wt.wrapS=THREE.RepeatWrapping;wt.repeat.set(5,1);
 const wm=stdM({map:wt,roughness:.95});
 [[0,-RW,0],[0,RW,PI],[-RW,0,PI/2],[RW,0,-PI/2]].forEach(([x,z,ry])=>{const w=new THREE.Mesh(new THREE.PlaneGeometry(2*RW,Hw),wm);w.position.set(x,FLOOR+Hw/2,z);w.rotation.y=ry;w.receiveShadow=true;add(w)});
 /* ceiling and beams */
 const ceil=new THREE.Mesh(new THREE.PlaneGeometry(2*RW,2*RW),stdM({color:0xf1e6cc,roughness:1}));ceil.rotation.x=PI/2;ceil.position.y=CEIL;add(ceil);
 const beam=stdM({color:0x6a4128,roughness:.7});for(let i=-3;i<=3;i++)boxM(2*RW,4,5,beam,0,CEIL-2,i*28,{cast:false,recv:false});
 /* the table */
 const wood=canvasTex(1024,1024,(g,w,h)=>{g.fillStyle='#b98a55';g.fillRect(0,0,w,h);for(let y=0;y<h;y+=128){g.fillStyle=y%256?'#c29560':'#b3834d';g.fillRect(0,y,w,126);g.fillStyle='rgba(60,30,10,.35)';g.fillRect(0,y+126,w,2)}for(let i=0;i<500;i++){g.strokeStyle='rgba(80,45,15,'+rnd(.05,.16)+')';g.lineWidth=rnd(.5,2);const y=rnd(0,h),x=rnd(0,w);g.beginPath();g.moveTo(x,y);g.bezierCurveTo(x+60,y+rnd(-4,4),x+120,y+rnd(-4,4),x+rnd(160,320),y+rnd(-3,3));g.stroke()}});
 wood.wrapS=wood.wrapT=THREE.RepeatWrapping;wood.repeat.set(2,1.5);
 const t=new THREE.Mesh(new THREE.BoxGeometry(56,3,46),stdM({map:wood,roughness:.7}));t.position.y=TOP-1.5;t.receiveShadow=true;t.castShadow=true;add(t);
 const tw=stdM({color:0x8a5a32,roughness:.7});
 boxM(52,4,2,tw,0,TOP-5,21,{});boxM(52,4,2,tw,0,TOP-5,-21);boxM(2,4,42,tw,26,TOP-5,0);boxM(2,4,42,tw,-26,TOP-5,0);
 [[-25,-20],[25,-20],[-25,20],[25,20]].forEach(([a,b])=>boxM(4,-FLOOR+TOP-3,4,tw,a,(FLOOR+TOP-3)/2,b));
 /* felt mat under the board */
 const felt=canvasTex(256,256,(g,w,h)=>{g.fillStyle='#2f6b4c';g.fillRect(0,0,w,h);g.globalAlpha=.12;for(let i=0;i<6000;i++){g.fillStyle=Math.random()<.5?'#000':'#fff';g.fillRect(rnd(0,w),rnd(0,h),1.5,1.5)}g.globalAlpha=1;g.strokeStyle='#e9dfc2';g.setLineDash([6,5]);g.lineWidth=2;g.strokeRect(8,8,w-16,h-16)});
 const mat=new THREE.Mesh(new THREE.PlaneGeometry(28,28),stdM({map:felt,roughness:1}));mat.rotation.x=-PI/2;mat.position.y=TOP+.03;mat.receiveShadow=true;add(mat);
 /* props on the table */
 const coin=stdM({color:0xf6c94f,metalness:.25,roughness:.4,emissive:0x3a2a05,emissiveIntensity:.5});
 [[-22,-15,8],[-23.4,-12.6,5],[-20.6,-12.4,3],[-23,13,6],[21,-18,9],[23,-16.4,4]].forEach(([x,z,n])=>{for(let i=0;i<n;i++){const c=new THREE.Mesh(new THREE.CylinderGeometry(1.6,1.6,.34,26),coin);c.position.set(x+rnd(-.08,.08),TOP+.17+i*.35,z+rnd(-.08,.08));c.castShadow=true;add(c)}});
 const bill=[0xe8d9a0,0xd88a5a,0x8bbf8a,0xc9d6e8];
 bill.forEach((c,i)=>{for(let k=0;k<4;k++){const b=new THREE.Mesh(new THREE.BoxGeometry(4.6,.28,2.2),stdM({color:c,roughness:.8}));b.position.set(-21+i*5.4,TOP+.15+k*.3,19);b.rotation.y=rnd(-.08,.08);b.castShadow=true;add(b)}});
 const pen=new THREE.Mesh(new THREE.CylinderGeometry(.34,.34,9,12),stdM({color:0xe4572e,roughness:.5}));pen.rotation.z=PI/2;pen.rotation.y=.5;pen.position.set(-6,TOP+.35,19.5);pen.castShadow=true;add(pen);
 const tip=new THREE.Mesh(new THREE.ConeGeometry(.34,.9,12),stdM({color:0xf0d5a0}));tip.rotation.z=-PI/2;tip.rotation.y=.5;tip.position.set(-6+Math.cos(.5)*4.9,TOP+.35,19.5-Math.sin(.5)*4.9);add(tip);
 const mug=new THREE.Mesh(new THREE.CylinderGeometry(2.4,2.1,3.4,28),stdM({color:0x2a9d8f,roughness:.4}));mug.position.set(22,TOP+1.7,-8);mug.castShadow=true;add(mug);
 const hd=new THREE.Mesh(new THREE.TorusGeometry(1.2,.28,8,20),mug.material);hd.position.set(24.7,TOP+1.7,-8);add(hd);
 const coffee=new THREE.Mesh(new THREE.CircleGeometry(2.1,24),stdM({color:0x3a2314,roughness:.3}));coffee.rotation.x=-PI/2;coffee.position.set(22,TOP+3.35,-8);add(coffee);
 { const n=14,pos=new Float32Array(n*3),geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
   const st=new THREE.Points(geo,new THREE.PointsMaterial({map:GLOW,color:0xffffff,size:2.4,transparent:true,opacity:.22,depthWrite:false,sizeAttenuation:true}));add(st);
   anims.push(t=>{for(let i=0;i<n;i++){const u=((t*.25+i/n)%1);pos[i*3]=22+Math.sin(t+i*2)*.5*u;pos[i*3+1]=TOP+3.6+u*7;pos[i*3+2]=-8+Math.cos(t*.8+i)*.4*u}geo.attributes.position.needsUpdate=true}) }
 /* bank tray with the real house and hotel supply */
 tray=makeTray();
 /* game-night snacks */
 makeSnacks();
 /* chairs */
 SEATS.forEach((s,i)=>makeChair(i));
 /* wall dressing */
 makeWindow();makeShelf();makePlant(-RW+9,RW-9);makePlant(RW-9,RW-12);makeCat(-52,34,.6);
 /* pictures and clock (back wall) */
 const fr=stdM({color:0x5a3a22,roughness:.6});
 [[-56,24,34,26],[-6,30,24,32],[44,24,38,28]].forEach(([x,y,w,h],i)=>{boxM(w+3,h+3,1.6,fr,x,y,-RW+1);const p=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({map:pictureTex(i)}));p.position.set(x,y,-RW+1.9);add(p)});
 const clockFace=canvasTex(256,256,(g,w,h)=>{g.fillStyle='#f6eed8';g.beginPath();g.arc(128,128,124,0,TAU);g.fill();g.strokeStyle='#3b2a1d';g.lineWidth=6;g.stroke();for(let i=0;i<12;i++){const a=i/12*TAU;g.lineWidth=i%3?3:7;g.beginPath();g.moveTo(128+Math.sin(a)*100,128-Math.cos(a)*100);g.lineTo(128+Math.sin(a)*114,128-Math.cos(a)*114);g.stroke()}});
 const cl=new THREE.Mesh(new THREE.CircleGeometry(7,40),new THREE.MeshBasicMaterial({map:clockFace}));cl.position.set(-30,50,-RW+1.4);add(cl);
 cylM(7.6,7.6,1.4,fr,-30,50,-RW+.9,32);const hm=stdM({color:0x2a2018}),hand=(l,w)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(w,l,.3),hm);m.geometry.translate(0,l/2,0);const g=new THREE.Group();g.add(m);g.position.set(-30,50,-RW+1.8);add(g);return g};
 const hh=hand(3.6,.55),mh=hand(5.4,.4);anims.push(()=>{const d=new Date(),m=d.getMinutes()+d.getSeconds()/60;mh.rotation.z=-m/60*TAU;hh.rotation.z=-((d.getHours()%12)+m/60)/12*TAU});
 /* door on the wall behind the default camera */
 boxM(26,56,1.6,stdM({color:0x7a4a2a,roughness:.6}),20,FLOOR+28,RW-1);boxM(18,22,.5,stdM({color:0x8a5a32,roughness:.6}),20,FLOOR+40,RW-1.9);boxM(18,22,.5,stdM({color:0x8a5a32,roughness:.6}),20,FLOOR+14,RW-1.9);
 cylM(1,1,2,stdM({color:0xe0b24c,metalness:.8,roughness:.3}),26,FLOOR+28,RW-3,12).rotation.x=PI/2;
 /* floor lamp */
 { const x=-RW+14,z=44;cylM(4,4.6,1.2,stdM({color:0x2a2018,roughness:.5}),x,FLOOR+.6,z,20);cylM(.5,.5,52,stdM({color:0x2a2018,metalness:.5,roughness:.4}),x,FLOOR+27,z,10);
   cylM(5,8,8,stdM({color:0xf6e6bd,emissive:0xe7b866,emissiveIntensity:.55,roughness:.8,side:THREE.DoubleSide}),x,FLOOR+55,z,24,{open:true,cast:false});glowSprite(x,FLOOR+54,z,22,0xffd890,.5);const pl=new THREE.PointLight(0xffc880,.25,60,1.6);pl.position.set(x,FLOOR+52,z);add(pl) }
 /* pendant lamp over the board */
 { const gy=40,shade=stdM({color:0x2f6b5a,roughness:.5,side:THREE.DoubleSide,emissive:0x142e26,emissiveIntensity:.4});
   cylM(.22,.22,CEIL-gy-3,stdM({color:0x1a1410}),0,(CEIL+gy+3)/2,0,8,{cast:false});
   cylM(2.6,9,6,shade,0,gy,0,36,{open:true,cast:false});cylM(2,2,1.2,stdM({color:0xe0b24c,metalness:.7,roughness:.3}),0,gy+3.4,0,12,{cast:false});
   const bulb=new THREE.Mesh(new THREE.SphereGeometry(1.5,16,12),new THREE.MeshBasicMaterial({color:0xfff2c8}));bulb.position.y=gy-1.2;add(bulb);
   glowSprite(0,gy-1.6,0,18,0xffe2a0,.55);const pl=new THREE.PointLight(0xffe2b0,.32,110,1.3);pl.position.set(0,gy-3,0);add(pl) }
 /* string lights on the back wall */
 { const n=26,pos=new Float32Array(n*3),pts=[];for(let i=0;i<n;i++){const u=i/(n-1),x=-84+168*u,y=60-6*Math.sin(u*PI)*.0+(-5*Math.sin(u*PI*3.0)*-1)-2.5*Math.abs(Math.sin(u*PI*3));pos[i*3]=x;pos[i*3+1]=y;pos[i*3+2]=-RW+2;pts.push(V3(x,y,-RW+2))}
   const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
   add(new THREE.Points(geo,new THREE.PointsMaterial({map:GLOW,color:0xffd48a,size:5,transparent:true,opacity:.95,depthWrite:false,blending:THREE.AdditiveBlending,sizeAttenuation:true})));
   add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),new THREE.LineBasicMaterial({color:0x2a2018}))) }
 points(70,36,40,0xfff0c8,.5,.5,.2,false);
}
/* popcorn: puffy lumps (several displaced spheres per piece) merged into one vertex-coloured mesh */
function popcornGeo(){
 const P=[],N=[],C=[],I=[];let seed=11;const R=()=>{seed=(seed*16807)%2147483647;return seed/2147483647},rr=(a,b)=>a+R()*(b-a);
 const tpl=new THREE.SphereGeometry(1,8,6),tp=tpl.attributes.position,ti=tpl.index.array;
 /* one puff: lumpy sphere at (cx,cy,cz), radius r, base colour col, ao 0..1 */
 function puff(cx,cy,cz,r,col,ao){
  const ph=[R()*9,R()*9,R()*9,R()*9],o=P.length/3;
  for(let i=0;i<tp.count;i++){
   const x=tp.getX(i),y=tp.getY(i),z=tp.getZ(i);
   const k=1+.2*Math.sin(x*3.1+ph[0])*Math.sin(y*2.7+ph[1])*Math.sin(z*3.5+ph[2])+.1*Math.sin(x*7+y*5+ph[3]);
   P.push(cx+x*r*k,cy+y*r*k*.92,cz+z*r*k);
   const nl=Math.hypot(x,y,z)||1;N.push(x/nl,y/nl,z/nl);
   const sh=(.7+.3*(y*.5+.5))*ao;   /* darker underside and deep inside the pile */
   C.push(col[0]*sh,col[1]*sh,col[2]*sh);
  }
  for(let i=0;i<ti.length;i++)I.push(o+ti[i]);
 }
 /* one popped kernel = a small clump of puffs, some butter-gold */
 function piece(x,y,z,sc,ao){
  const k=4+(R()*3|0),gold=R()<.28,tone=R();
  for(let i=0;i<k;i++){
   const a=R()*6.283,e=rr(-.5,.9),d=rr(.12,.5)*sc,r=rr(.26,.4)*sc;
   const cream=[1,.95-.04*tone,.8-.07*tone],gd=[.95,.77,.38];
   puff(x+Math.cos(a)*d,y+Math.sin(e)*d*.8,z+Math.sin(a)*d,r,(gold&&i<2)?gd:cream,ao);
  }
  if(R()<.55)puff(x,y+.05*sc,z,.32*sc,[.93,.74,.4],ao*.95);   /* the seed-coat nub */
 }
 return{piece,build:()=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(N,3));g.setAttribute('color',new THREE.Float32BufferAttribute(C,3));g.setIndex(I);return g},R,rr};
}
function makeSnacks(){
 const bx=-20.5,bz=0,H=4.9,rT=3.7,rB=2.5,rimY=TOP+H;
 /* striped tub */
 const cv=document.createElement('canvas');cv.width=448;cv.height=8;const cx=cv.getContext('2d');
 for(let i=0;i<14;i++){cx.fillStyle=i%2?'#f4ecd8':'#c7342b';cx.fillRect(i*32,0,32,8)}
 const tex=new THREE.CanvasTexture(cv);tex.anisotropy=4;
 const tubM=stdM({map:tex,roughness:.55,side:THREE.DoubleSide}),red=stdM({color:0xc7342b,roughness:.5});
 cylM(rT,rB,H,tubM,bx,TOP+H/2,bz,36,{open:true});
 cylM(rB,rB,.18,red,bx,TOP+.09,bz,24);
 const rim=new THREE.Mesh(new THREE.TorusGeometry(rT,.2,8,36),red);rim.rotation.x=Math.PI/2;rim.position.set(bx,rimY,bz);rim.castShadow=true;add(rim);
 /* heap of popcorn: a surface layer on a dome plus an inner layer so no gaps show */
 const pc=popcornGeo(),Rm=rT-.25;
 for(let i=0;i<150;i++){
  const top=i<95,a=pc.R()*TAU,r=Math.sqrt(pc.R())*(top?Rm-.15:Rm-.5),u=Math.min(1,r/Rm),dome=2.5*Math.pow(Math.max(0,1-u*u),.75);
  const y=rimY-.55+dome+(top?pc.rr(-.12,.2):pc.rr(-1.1,-.5)),ao=top?.94+.06*(dome/2.5):.68;
  pc.piece(bx+Math.cos(a)*r,y,bz+Math.sin(a)*r,top?pc.rr(.85,1.1):.95,ao);
 }
 /* a few strays on the table */
 [[5.3,.6],[6.6,-1.1],[4.8,2.6],[7.4,1.3],[-5.6,3.4]].forEach(([dx,dz])=>pc.piece(bx+dx,TOP+.28,bz+dz,.7,1));
 const mesh=new THREE.Mesh(pc.build(),stdM({vertexColors:true,roughness:.9,metalness:0}));mesh.castShadow=false;mesh.receiveShadow=true;add(mesh);
 /* soda cans */
 [[19,-2,0x2f7fbf],[21.6,-3.4,0xd8322b]].forEach(([x,z,c])=>{cylM(1.15,1.15,3.6,stdM({color:c,metalness:.4,roughness:.35}),x,TOP+1.8,z,18);cylM(1.15,1.15,.2,stdM({color:0xcfd6dd,metalness:.8,roughness:.3}),x,TOP+3.7,z,18)});
}
function makeTray(){
 const x=19,z=15.5,wood=stdM({color:0x7a4a2a,roughness:.6});
 boxM(12,.5,9,wood,x,TOP+.25,z);boxM(12,1.2,.4,wood,x,TOP+.8,z-4.4);boxM(12,1.2,.4,wood,x,TOP+.8,z+4.4);boxM(.4,1.2,9,wood,x-5.8,TOP+.8,z);boxM(.4,1.2,9,wood,x+5.8,TOP+.8,z);boxM(.3,1.2,9,wood,x+1.6,TOP+.8,z);
 const hb=new THREE.BoxGeometry(.3,.2,.3).translate(0,.1,0),hr=gable(.38,.17,.34).translate(0,.2,0);
 const ob=new THREE.BoxGeometry(.9,.34,.4).translate(0,.17,0),orf=gable(.98,.2,.44).translate(0,.34,0);
 const mk=(geo,col,n)=>{const m=new THREE.InstancedMesh(geo,stdM({color:col,roughness:.55}),n);m.castShadow=false;m.receiveShadow=true;add(m);return m};
 const H=mk(hb,0x3aa655,32),HR=mk(hr,0x23753a,32),O=mk(ob,0xd8322b,12),OR=mk(orf,0xa8231d,12);
 const m4=new THREE.Matrix4(),q=new THREE.Quaternion(),s=V3(2.2,2.2,2.2);
 for(let i=0;i<32;i++){m4.compose(V3(x-5.2+(i%4)*1.2+(i>>2<4?0:0),TOP+.5,z-3.6+(i>>2)*.92),q.setFromAxisAngle(V3(0,1,0),rnd(-.1,.1)),s);H.setMatrixAt(i,m4);HR.setMatrixAt(i,m4)}
 const so=V3(1.7,1.7,1.7);
 for(let i=0;i<12;i++){m4.compose(V3(x+(i%2?4.7:2.9),TOP+.5,z-3.4+(i>>1)*1.2),q.setFromAxisAngle(V3(0,1,0),0),so);O.setMatrixAt(i,m4);OR.setMatrixAt(i,m4)}
 return{H,HR,O,OR};
}
function setSupply(h,o){if(!tray)return;tray.H.count=tray.HR.count=clamp(h,0,32);tray.O.count=tray.OR.count=clamp(o,0,12)}
function colorChairs(list){chairCush.forEach((m,i)=>{const p=list[i];m.color.set(p?p.color:'#b9a98c')})}

/* ---------- lights ---------- */
let sunLight=null;
function buildLights(){
 add(new THREE.HemisphereLight(0xfff4de,0xa88458,.5));
 const l=new THREE.DirectionalLight(0xfff0d2,.58);l.position.copy(SUN_DIR).multiplyScalar(-46).add(V3(0,6,0));l.castShadow=true;l.shadow.mapSize.set(MOBILE?1024:2048,MOBILE?1024:2048);
 const s=l.shadow.camera;s.left=-34;s.right=34;s.top=34;s.bottom=-34;s.near=2;s.far=140;l.shadow.bias=-.0004;l.shadow.radius=3;add(l);sunLight=l;
}

/* ---------- board ---------- */
let topMat=null,boardTex=null,boardPlane=null;
const mortMats={};
function buildBoard(){
 if(boardTex)boardTex.dispose();
 boardTex=paintBoard('dio');
 add(roundSlab(B+.5,1.1,.9,.25,new THREE.MeshStandardMaterial({color:0xefe0bd,roughness:.6})));
 topMat=new THREE.MeshStandardMaterial({map:boardTex,roughness:.7});
 boardPlane=new THREE.Mesh(new THREE.PlaneGeometry(2*B,2*B).rotateX(-PI/2),topMat);boardPlane.position.y=.004;boardPlane.receiveShadow=true;add(boardPlane);
 const pal=TH().pal;
 for(let i=0;i<40;i++){const t=TILES[i];if(t.t!=='prop')continue;
  const bar=new THREE.Mesh(new THREE.BoxGeometry(TW-.08,.07,.5),new THREE.MeshStandardMaterial({color:new THREE.Color(pal[t.g]),roughness:.6}));bar.castShadow=true;bar.receiveShadow=true;
  const p=localToWorld(i,0,-TD/2+.275);bar.position.set(p[0],.035,p[1]);bar.rotation.y=ROTY[INFO[i].side];add(bar)}
 [[-4.3,-4.3,0],[4.3,4.3,1]].forEach(([x,z,k])=>{
  const d=new THREE.Mesh(new THREE.BoxGeometry(1.7,.16,1.15),new THREE.MeshStandardMaterial({color:new THREE.Color(TH().tx.pad[k]),roughness:.5}));
  d.position.set(x,.1,z);d.rotation.y=PI/4;d.castShadow=true;add(d)});
}

/* ---------- visual game state ---------- */
const VP=[];                      /* players: {name,col,shape,pos,out} */
const VH={},VO={},VM={};          /* per tile: house level, owner index, mortgaged */
let active=-1;
const tokens=[];let ring=null;

/* tokens (profiles and shapes copied from the sample) */
const PROF=[
 [[0,0],[.36,0],[.36,.05],[.23,.06],[.23,.5],[0,.5]],
 [[0,0],[.3,0],[.3,.07],[.17,.16],[.11,.34],[.2,.37],[.2,.43],[.11,.46],[0,.46]],
 [[0,0],[.32,0],[.32,.08],[.2,.13],[.17,.55],[.27,.58],[.27,.72],[0,.72]],
 [[0,0],[.3,0],[.3,.08],[.14,.14],[.1,.3],[0,.3]],
 [[0,0],[.34,0],[.34,.06],[.2,.1],[.26,.3],[.14,.46],[.2,.5],[.1,.62],[0,.7]],
 [[0,0],[.3,0],[.3,.06],[.22,.1],[.22,.38],[.3,.42],[.3,.5],[.1,.54],[0,.54]],
 [[0,0],[.34,0],[.34,.08],[.12,.12],[.12,.36],[.3,.4],[.3,.46],[.18,.52],[0,.62]],
 [[0,0],[.28,0],[.28,.06],[.18,.1],[.18,.32],[.28,.36],[.12,.5],[0,.52]]
];
function makeToken(p){
 if(window.PIECES){const t=PIECES.build(p.shape,p.col);t.scale.setScalar(TS);return t}
 return makeTokenFallback(p);
}
function makeTokenFallback(p){
 const col=new THREE.Color(p.col),g=new THREE.Group();
 const geo=new THREE.LatheGeometry(PROF[p.shape%8].map(a=>new THREE.Vector2(a[0],a[1])),28);
 const body=new THREE.MeshStandardMaterial({color:col,roughness:.5}),acc=new THREE.MeshStandardMaterial({color:col.clone().multiplyScalar(.62),roughness:.6});
 const m=new THREE.Mesh(geo,body);m.castShadow=true;g.add(m);
 const s=p.shape%8;
 if(s===0){const b=new THREE.Mesh(new THREE.CylinderGeometry(.235,.235,.1,28),acc);b.position.y=.14;g.add(b)}
 if(s===1){const h=new THREE.Mesh(new THREE.SphereGeometry(.15,20,16),body);h.position.y=.58;h.castShadow=true;g.add(h)}
 if(s===2){for(let j=0;j<4;j++){const c=new THREE.Mesh(new THREE.BoxGeometry(.1,.12,.1),body);const a=j*PI/2+PI/4;c.position.set(Math.cos(a)*.2,.78,Math.sin(a)*.2);c.castShadow=true;g.add(c)}}
 if(s===3){const gem=new THREE.Mesh(new THREE.OctahedronGeometry(.27),acc);gem.scale.y=1.5;gem.position.y=.66;gem.castShadow=true;g.add(gem);g.userData.spin=gem}
 if(s===4){const k=new THREE.Mesh(new THREE.SphereGeometry(.09,12,10),acc);k.position.y=.76;g.add(k)}
 if(s===5){const b=new THREE.Mesh(new THREE.TorusGeometry(.2,.05,8,20),acc);b.position.y=.6;b.rotation.x=PI/2;g.add(b)}
 if(s===6){const f=new THREE.Mesh(new THREE.ConeGeometry(.12,.3,10),acc);f.position.y=.76;g.add(f)}
 if(s===7){const c=new THREE.Mesh(new THREE.CylinderGeometry(.1,.1,.18,12),acc);c.position.y=.62;g.add(c)}
 g.scale.setScalar(TS);return g;
}
const TS=1.6;
/* parking slots by how many pieces share the tile: one piece sits dead centre, more spread out evenly */
const ES=[null,[[0,0]],[[-.3,-.55],[.3,.55]],[[-.4,-.7],[.4,-.7],[0,.7]],[[-.4,-.7],[.4,-.7],[-.4,.7],[.4,.7]],[[-.4,-.7],[.4,-.7],[0,0],[-.4,.7],[.4,.7]],
 [[-.4,-.8],[.4,-.8],[-.4,0],[.4,0],[-.4,.8],[.4,.8]],[[-.4,-.95],[.4,-.95],[-.4,-.3],[.4,-.3],[-.4,.35],[.4,.35],[0,.95]],[[-.4,-1],[.4,-1],[-.4,-.33],[.4,-.33],[-.4,.33],[.4,.33],[-.4,1],[.4,1]]],
 CS=[null,[[0,0]],[[-.55,-.4],[.55,.4]],[[-.6,-.55],[.6,-.55],[0,.6]],[[-.6,-.6],[.6,-.6],[-.6,.6],[.6,.6]],
 [[-.65,-.65],[.65,-.65],[0,0],[-.65,.65],[.65,.65]],[[-.75,-.65],[0,-.65],[.75,-.65],[-.75,.65],[0,.65],[.75,.65]],[[-.75,-.75],[0,-.75],[.75,-.75],[-.75,0],[.75,0],[-.75,.75],[.75,.75]],[[-.75,-.75],[0,-.75],[.75,-.75],[-.75,0],[.75,0],[-.75,.75],[0,.75],[.75,.75]]];
function slotPos(i,s){const I=INFO[i];let n=0;VP.forEach(p=>{if(!p.out&&p.pos===i)n++});n=Math.max(1,Math.min(8,n));const L=(I.corner?CS:ES)[n],q=L[Math.min(s,n-1)];const w=localToWorld(i,q[0],q[1]);return V3(w[0],.06,w[1])}
function slotOf(pi,tile){let s=0;VP.forEach((p,j)=>{if(j<pi&&!p.out&&p.pos===tile)s++});return s}
function layoutTokens(){VP.forEach((p,i)=>{const t=tokens[i];if(!t||t.userData.hop)return;const b=slotPos(p.pos,slotOf(i,p.pos));
 if(!t.userData.faced){t.userData.faced=1;t.position.copy(b);t.rotation.y=Math.atan2(-t.position.x,-t.position.z)}
 else if(t.position.distanceToSquared(b)>1e-4){const a=t.position.clone(),id=t.userData.lid=(t.userData.lid||0)+1;   /* someone arrived or left: shuffle over smoothly */
  tween(.28,u=>{if(t.userData.lid!==id||t.userData.hop)return;t.position.lerpVectors(a,b,easeIO(u))})}})}
function disposeToken(o){if(window.PIECES&&o)PIECES.dispose(o)}
function setPlayers(list){
 while(tokens.length>list.length){const o=tokens.pop();rig.remove(o);disposeToken(o)}
 list.forEach((p,i)=>{
  const old=VP[i],changed=!old||old.col!==p.color||old.shape!==p.shape;
  VP[i]={name:p.name,col:p.color,shape:p.shape,pos:old?old.pos:p.pos,out:!!p.bankrupt};
  if(changed||!tokens[i]){if(tokens[i]){rig.remove(tokens[i]);disposeToken(tokens[i])}const t=makeToken({col:p.color,shape:p.shape});t.userData.hop=false;tokens[i]=t;add(t)}
  tokens[i].visible=!p.bankrupt;
 });
 VP.length=list.length;colorChairs(list);layoutTokens();
 for(const t in VO)if(VO[t]>=0&&VP[VO[t]])renderChip(+t);
}
function placeToken(pi,tile){if(!VP[pi])return;VP[pi].pos=tile;layoutTokens()}
function setActive(i){active=i}
async function hopPath(pi,path,dir){
 const tk=tokens[pi];if(!tk)return;tk.userData.hop=true;tk.userData.lid=(tk.userData.lid||0)+1;
 for(const t of path){
  const a=tk.position.clone(),b=slotPos(t,slotOf(pi,t)),dur=path.length>14?.15:.23;
  VP[pi].pos=t;
  const r0=tk.rotation.y,dx=b.x-a.x,dz=b.z-a.z,face=dx*dx+dz*dz>1e-4?Math.atan2(dx,dz):r0,dr=Math.atan2(Math.sin(face-r0),Math.cos(face-r0));
  await tween(dur,u=>{tk.rotation.y=r0+dr*Math.min(1,u*2.2);tk.position.lerpVectors(a,b,u);const s=Math.sin(u*PI);tk.position.y=.06+s*.9;tk.scale.set(TS*(1-.07*s),TS*(1+.16*s),TS*(1-.07*s))});
  tk.position.copy(b);tk.scale.setScalar(TS);pulse(b,0xfff4de,.9,.4);
  if(SC.onStep)SC.onStep(pi,t);
 }
 tk.userData.hop=false;layoutTokens();
}
async function jumpTo(pi,tile){
 const tk=tokens[pi];if(!tk)return;tk.userData.hop=true;tk.userData.lid=(tk.userData.lid||0)+1;
 const a=tk.position.clone(),h0=tk.rotation.y;VP[pi].pos=tile;const b=slotPos(tile,slotOf(pi,tile));
 await tween(1.1,u=>{tk.position.lerpVectors(a,b,easeIO(u));tk.position.y=.06+Math.sin(u*PI)*7;tk.rotation.y=h0+u*TAU*2});
 tk.rotation.y=h0;tk.position.copy(b);tk.userData.hop=false;layoutTokens();pulse(b,0xe4572e,2.4,.7);
}
function buildTokens(){
 ring=new THREE.Mesh(new THREE.RingGeometry(.5,.62,48),new THREE.MeshBasicMaterial({color:0xe4572e,transparent:true,opacity:.9,depthWrite:false,side:THREE.DoubleSide}));
 ring.rotation.x=-PI/2;ring.visible=false;add(ring);
 anims.push((t,dt)=>{
  tokens.forEach(k=>{if(k.userData.spin)k.userData.spin.rotation.y=t*(k.userData.spinRate||1.4)});
  const a=tokens[active];
  if(a&&VP[active]&&!VP[active].out){ring.visible=true;ring.position.set(a.position.x,.09,a.position.z);const s=1+.12*Math.sin(t*4);ring.scale.set(s,s,s);ring.material.color.set(VP[active].col)}else ring.visible=false;
 });
}
/* houses, hotels, owner chips (from the sample, driven by VH/VO) */
let HM=null;
function houseMats(){return{body:new THREE.MeshStandardMaterial({color:0x3aa655,roughness:.55}),roof:new THREE.MeshStandardMaterial({color:0x23753a,roughness:.6}),hb:new THREE.MeshStandardMaterial({color:0xd8322b,roughness:.55}),hr:new THREE.MeshStandardMaterial({color:0xa8231d,roughness:.6}),win:new THREE.MeshStandardMaterial({color:0xfff4de,roughness:.5})}}
function mesh(geo,mat,x,y,z,cast=true){const m=new THREE.Mesh(geo,mat);m.position.set(x,y,z);m.castShadow=cast;return m}
function makeHouse(){const g=new THREE.Group(),M=HM;g.add(mesh(new THREE.BoxGeometry(.3,.2,.3),M.body,0,.1,0));g.add(mesh(gable(.38,.17,.34),M.roof,0,.2,0));g.add(mesh(new THREE.BoxGeometry(.06,.14,.06),M.roof,.08,.3,.05));return g}
function makeHotel(){const g=new THREE.Group(),M=HM;g.add(mesh(new THREE.BoxGeometry(.9,.34,.4),M.hb,0,.17,0));g.add(mesh(gable(.98,.2,.44),M.hr,0,.34,0));for(let j=0;j<4;j++)g.add(mesh(new THREE.BoxGeometry(.1,.1,.02),M.win,-.3+j*.2,.19,.205,false));return g}
const tileHouseGroup={};
function renderTileHouses(t,anim){
 const old=tileHouseGroup[t];if(old){rig.remove(old);delete tileHouseGroup[t]}
 const n=VH[t]||0;if(!n)return;
 const grp=new THREE.Group(),I=INFO[t],p=localToWorld(t,0,-TD/2+.275);grp.position.set(p[0],.07,p[1]);grp.rotation.y=ROTY[I.side];grp.scale.setScalar(1.15);
 let fresh=null;
 if(n===5){const h=makeHotel();grp.add(h);fresh=h}else for(let j=0;j<n;j++){const h=makeHouse();h.position.x=-.495+j*.33;grp.add(h);if(j===n-1)fresh=h}
 add(grp);tileHouseGroup[t]=grp;
 if(anim&&fresh){const y0=fresh.position.y;tween(.7,u=>{fresh.position.y=y0+(1-bounceO(u))*6;fresh.scale.setScalar(.6+.4*easeO(Math.min(1,u*2)))}).then(()=>{fresh.position.y=y0;fresh.scale.setScalar(1)});
  tween(.01,()=>{},.55).then(()=>pulse(grp.position,0xfff4de,1.6,.7))}
}
function setHouses(t,n,anim){if((VH[t]||0)===n&&!anim)return;VH[t]=n;renderTileHouses(t,anim)}
const chips={};
function renderChip(t,anim){
 if(chips[t]){rig.remove(chips[t]);delete chips[t]}
 const o=VO[t];if(o===undefined||o<0||!VP[o])return;
 const m=new THREE.MeshStandardMaterial({color:new THREE.Color(VP[o].col),roughness:.4,metalness:.05});
 const b=new THREE.Mesh(new THREE.BoxGeometry(1.0,.06,.12),m);b.castShadow=true;
 const w=localToWorld(t,0,TD/2-.16);b.position.set(w[0],.04,w[1]);b.rotation.y=ROTY[INFO[t].side];add(b);chips[t]=b;
 if(anim){tween(.5,u=>{b.scale.x=easeO(u);b.position.y=.04+(1-u)*.5*Math.sin(u*PI)})}
}
function setOwner(t,o,anim){if(VO[t]===o&&!anim&&(o<0||chips[t]))return;VO[t]=o;renderChip(t,anim);if(anim&&o>=0){const w=localToWorld(t,0,0);pulse(V3(w[0],0,w[1]),new THREE.Color(VP[o]?VP[o].col:'#fff'),2.2,.8)}}
function mortTex(){return canvasTex(128,208,(g,w,h)=>{g.fillStyle='rgba(60,50,42,.62)';g.fillRect(0,0,w,h);g.save();g.translate(w/2,h/2);g.rotate(-1.1);g.font='700 22px Fredoka, sans-serif';g.textAlign='center';g.fillStyle='#fff4de';g.strokeStyle='#8a2a1a';g.lineWidth=3;g.strokeText('MORTGAGED',0,8);g.fillText('MORTGAGED',0,8);g.restore()})}
const mortMesh={};let MORTTEX=null;
function setMort(t,on){
 if(!!VM[t]===!!on&&(!on||mortMesh[t]))return;VM[t]=!!on;
 if(mortMesh[t]){rig.remove(mortMesh[t]);delete mortMesh[t]}
 if(!on)return;
 if(!MORTTEX){MORTTEX=mortTex();KEEP.add(MORTTEX)}
 const I=INFO[t],m=new THREE.Mesh(new THREE.PlaneGeometry(TW-.04,TD-.04).rotateX(-PI/2),new THREE.MeshBasicMaterial({map:MORTTEX,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));
 m.position.set(I.cx,.095,I.cz);m.rotation.y=ROTY[I.side];add(m);mortMesh[t]=m;
}
function pulse(pos,col,maxR=2,dur=.9){
 const m=new THREE.Mesh(new THREE.RingGeometry(.8,1,48),new THREE.MeshBasicMaterial({color:col,transparent:true,opacity:.9,depthWrite:false,side:THREE.DoubleSide}));
 m.rotation.x=-PI/2;m.position.set(pos.x,.1,pos.z);add(m);
 tween(dur,u=>{const s=lerp(.2,maxR,easeO(u));m.scale.set(s,s,s);m.material.opacity=.9*(1-u)}).then(()=>{rig.remove(m);m.geometry.dispose();m.material.dispose()});
}

/* ---------- dice: server picks the numbers and a seed, every client simulates the same throw ---------- */
const DICE=[],FACE={};
{const X=V3(1,0,0),Z=V3(0,0,1),Q=THREE.Quaternion;FACE[1]=new Q();FACE[6]=new Q().setFromAxisAngle(X,PI);FACE[3]=new Q().setFromAxisAngle(Z,PI/2);FACE[4]=new Q().setFromAxisAngle(Z,-PI/2);FACE[2]=new Q().setFromAxisAngle(X,-PI/2);FACE[5]=new Q().setFromAxisAngle(X,PI/2)}
const PIPS={1:[[.5,.5]],2:[[.28,.28],[.72,.72]],3:[[.28,.28],[.5,.5],[.72,.72]],4:[[.28,.28],[.72,.28],[.28,.72],[.72,.72]],5:[[.28,.28],[.72,.28],[.5,.5],[.28,.72],[.72,.72]],6:[[.28,.22],[.72,.22],[.28,.5],[.72,.5],[.28,.78],[.72,.78]]};
function diceFace(n){return canvasTex(256,256,(g,w,h)=>{g.fillStyle='#d8322b';g.fillRect(0,0,w,h);g.fillStyle='#fff7e8';PIPS[n].forEach(([x,y])=>{g.beginPath();g.arc(x*w,y*h,n===1?30:24,0,TAU);g.fill()})})}
function buildDice(){
 DICE.length=0;const order=[3,4,1,6,2,5],geo=roundedBox(1,.14,10),faces=order.map(n=>diceFace(n));
 for(let j=0;j<2;j++){
  const mats=faces.map(t=>new THREE.MeshStandardMaterial({map:t,roughness:.35}));
  const m=new THREE.Mesh(geo,mats);m.castShadow=true;m.receiveShadow=true;add(m);
  const d={m,p:V3(j?-.2:-1.5,.5,j?1.7:2.4),v:V3(),w:V3(),q:new THREE.Quaternion(),st:'rest',bc:0,val:j?4:3,s0:new THREE.Quaternion(),tq:new THREE.Quaternion(),u:0,yaw:j*1.3};
  d.q.setFromAxisAngle(V3(0,1,0),d.yaw).multiply(FACE[d.val]);m.position.copy(d.p);m.quaternion.copy(d.q);DICE.push(d);
 }
}
const G=38,qd=new THREE.Quaternion(),ax=V3(),HS=1/120;
let diceResolve=null,dRNG=Math.random,dAcc=0;
function targetQuat(val,yaw){return new THREE.Quaternion().setFromAxisAngle(V3(0,1,0),yaw).multiply(FACE[val])}
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function showDice(vals){DICE.forEach((d,j)=>{d.val=vals[j];d.st='rest';d.p.set(j?-.2:-1.5,.5,j?1.7:2.4);d.q.copy(targetQuat(d.val,d.yaw))});DICE.forEach(d=>{d.m.position.copy(d.p);d.m.quaternion.copy(d.q)})}
function throwDice(vals,seed,ang=0){
 return new Promise(res=>{
  diceResolve=res;const R=mulberry32(seed),r=(a,b)=>a+R()*(b-a);dRNG=r;dAcc=0;
  DICE.forEach((d,j)=>{
   d.val=vals[j];d.yaw=r(0,TAU);d.bc=0;d.st='fly';d.u=0;
   d.p.set(r(-4,4)+(j?3:-3),r(8,10),13+j*1.5);
   const tx=(j?1:-1)*r(1.2,3.2),tz=r(-1.5,2.5),Tf=r(.8,1.0);
   d.v.set((tx-d.p.x)/Tf,(.5-d.p.y+.5*G*Tf*Tf)/Tf,(tz-d.p.z)/Tf);
   d.w.set(r(-1,1),r(-1,1),r(-1,1)).normalize().multiplyScalar(r(14,24));
   d.q.setFromEuler(new THREE.Euler(r(0,TAU),r(0,TAU),r(0,TAU)));
   if(ang){const Y=V3(0,1,0);d.p.applyAxisAngle(Y,ang);d.v.applyAxisAngle(Y,ang)}
  });
 });
}
function diceSub(h){
 DICE.forEach(d=>{
  if(d.st==='fly'){
   d.v.y-=G*h;d.p.addScaledVector(d.v,h);
   const wl=d.w.length();if(wl>1e-4){ax.copy(d.w).divideScalar(wl);qd.setFromAxisAngle(ax,wl*h);d.q.premultiply(qd)}
   if(d.p.y<.5){d.p.y=.5;if(d.v.y<0){d.v.y=-d.v.y*.42;d.v.x*=.78;d.v.z*=.78;d.w.multiplyScalar(.6);d.w.x+=dRNG(-3,3);d.w.z+=dRNG(-3,3);d.bc++;
     if((d.bc>=3&&Math.abs(d.v.y)<4)||d.bc>=6){d.st='settle';d.u=0;d.s0.copy(d.q);d.tq=targetQuat(d.val,d.yaw);d.v.y=0;return}}}
   if(d.bc>0){const L=6.2;if(Math.abs(d.p.x)>L){d.p.x=Math.sign(d.p.x)*L;d.v.x*=-.5}if(Math.abs(d.p.z)>L){d.p.z=Math.sign(d.p.z)*L;d.v.z*=-.5}}
  }else if(d.st==='settle'){
   d.u=Math.min(1,d.u+h/.5);d.q.copy(d.s0).slerp(d.tq,easeIO(d.u));
   d.p.x+=d.v.x*h;d.p.z+=d.v.z*h;d.v.multiplyScalar(Math.exp(-7*h));d.p.y=.5+.07*Math.sin(PI*d.u);
   if(d.u>=1){d.st='rest';d.p.y=.5}
  }
 });
 const a=DICE[0],b=DICE[1],dx=b.p.x-a.p.x,dz=b.p.z-a.p.z,dd=Math.hypot(dx,dz);
 if(dd<1.15&&a.p.y<1.6&&b.p.y<1.6&&(a.st!=='rest'||b.st!=='rest')){const push=(1.15-dd)/2,nx=dd>1e-4?dx/dd:1,nz=dd>1e-4?dz/dd:0;a.p.x-=nx*push;a.p.z-=nz*push;b.p.x+=nx*push;b.p.z+=nz*push}
}
function stepDice(dt){
 if(DICE.every(d=>d.st==='rest')&&!diceResolve)return;
 dAcc=Math.min(dAcc+dt,.25);while(dAcc>=HS){dAcc-=HS;diceSub(HS)}
 DICE.forEach(d=>{d.m.position.copy(d.p);d.m.quaternion.copy(d.q)});
 if(diceResolve&&DICE.every(d=>d.st==='rest')){const r=diceResolve;diceResolve=null;r()}
}
function finishDice(){let n=0;while(DICE.some(d=>d.st!=='rest')&&n++<4000)diceSub(HS);stepDice(0)}

/* ---------- camera: orbit, pan, zoom, follow ---------- */
const cam={az:0,pol:.84,r:36,tgt:V3(),g:{az:0,pol:.84,r:36,tgt:V3()},idle:0,user:-99,follow:true,fp:-1,fT:-99,home:true};
const INS={l:0,r:0,t:0,b:0};
function aspectEff(){return Math.max(.3,(innerWidth-INS.l-INS.r)/Math.max(200,innerHeight-INS.t-INS.b))}
function fitR(){const a=aspectEff(),t=Math.tan(camera.fov*PI/360);return clamp(Math.max(36,(a<1?16.3:17.5)/(t*a),a<1?30:0),30,86)}
function camHome(){cam.g.pol=aspectEff()<.9?.66:.84;cam.g.r=fitR();cam.g.tgt.set(0,0,0)}
function camReset(){cam.g.az=0;camHome();cam.home=true}
function applyInsets(){
 const w=innerWidth,h=innerHeight,dx=(INS.l-INS.r)/2,dy=(INS.t-INS.b)/2;
 camera.fov=aspectEff()<1?52:38;
 camera.setViewOffset(w,h,-dx,-dy,w,h);camera.updateProjectionMatrix();
}
function applyCam(dt){
 const k=1-Math.exp(-dt*5);
 if(cam.auto)cam.g.az+=dt*.07;
 const fo=cam.follow&&cam.fp>=0&&tokens[cam.fp]&&T-cam.fT<60&&performance.now()-cam.user>3500;
 if(fo){const p=tokens[cam.fp].position;cam.g.tgt.set(p.x*.75,0,p.z*.75);cam.g.r=Math.max(20,fitR()*.62)}
 cam.az+=(cam.g.az-cam.az)*k;cam.pol+=(cam.g.pol-cam.pol)*k;cam.r+=(cam.g.r-cam.r)*k;cam.tgt.lerp(cam.g.tgt,k);
 const sp=Math.sin(cam.pol);
 camera.position.set(cam.tgt.x+cam.r*sp*Math.sin(cam.az),cam.tgt.y+cam.r*Math.cos(cam.pol),cam.tgt.z+cam.r*sp*Math.cos(cam.az));
 camera.lookAt(cam.tgt);
}
function follow(pi){cam.fp=pi;cam.fT=T;cam.home=false}
function unfollow(){if(cam.fp<0)return;cam.fp=-1;if(cam.follow&&performance.now()-cam.user>3500){camHome()}cam.home=true}
let cv=null,ray=new THREE.Raycaster(),ndc=new THREE.Vector2(),plane=new THREE.Plane(V3(0,1,0),0),hit=V3(),ptrs=new Map(),drag=null;
function pickTile(ev){const r=cv.getBoundingClientRect();ndc.set(((ev.clientX-r.left)/r.width)*2-1,-((ev.clientY-r.top)/r.height)*2+1);ray.setFromCamera(ndc,camera);return ray.ray.intersectPlane(plane,hit)?tileAt(hit.x,hit.z):-1}
function bindInput(){
 cv.addEventListener('contextmenu',e=>e.preventDefault());
 cv.addEventListener('pointerdown',e=>{cv.setPointerCapture(e.pointerId);ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY});drag={x:e.clientX,y:e.clientY,t:performance.now(),moved:0,pan:e.button===2||e.shiftKey||e.ctrlKey,pd:0}});
 cv.addEventListener('pointermove',e=>{
  const p=ptrs.get(e.pointerId);
  if(!p){hover(pickTile(e));return}
  const dx=e.clientX-p.x,dy=e.clientY-p.y;p.x=e.clientX;p.y=e.clientY;drag.moved+=Math.abs(dx)+Math.abs(dy);if(drag.moved>6){cam.user=performance.now();cam.home=false}
  if(ptrs.size===2){const[a,b]=[...ptrs.values()];const d=Math.hypot(a.x-b.x,a.y-b.y);if(drag.pd)cam.g.r=clamp(cam.g.r*drag.pd/d,9,84);drag.pd=d;return}
  if(drag.pan){const s=cam.r*.0016,az=cam.az;cam.g.tgt.x=clamp(cam.g.tgt.x-Math.cos(az)*dx*s-Math.sin(az)*dy*s,-14,14);cam.g.tgt.z=clamp(cam.g.tgt.z+Math.sin(az)*dx*s-Math.cos(az)*dy*s,-14,14)}
  else{cam.g.az-=dx*.006;cam.g.pol=clamp(cam.g.pol-dy*.006,.35,1.45)}
 });
 const endPtr=e=>{ptrs.delete(e.pointerId);if(drag&&ptrs.size===0){if(drag.moved<6&&performance.now()-drag.t<500){const t=pickTile(e);if(t>=0&&SC.onTile)SC.onTile(t)}drag=null}};
 cv.addEventListener('pointerup',endPtr);cv.addEventListener('pointercancel',endPtr);
 cv.addEventListener('wheel',e=>{e.preventDefault();cam.g.r=clamp(cam.g.r*Math.exp(e.deltaY*.0012),9,84);cam.user=performance.now();cam.home=false},{passive:false});
}
let hoverMesh=null,hoverTile=-2;
function hover(t){
 if(t===hoverTile)return;hoverTile=t;if(!hoverMesh)return;
 cv.style.cursor=t<0?'':'pointer';if(t<0){hoverMesh.visible=false;return}
 const I=INFO[t];hoverMesh.visible=true;hoverMesh.position.set(I.cx,.014,I.cz);hoverMesh.rotation.y=I.corner?0:ROTY[I.side];hoverMesh.scale.set(I.corner?2.6:TW,1,2.6);
}
function buildHover(){hoverMesh=new THREE.Mesh(new THREE.PlaneGeometry(1,1).rotateX(-PI/2),new THREE.MeshBasicMaterial({color:0xe4572e,transparent:true,opacity:.28,depthWrite:false}));hoverMesh.visible=false;add(hoverMesh);hoverTile=-2}

/* ---------- build, loop, API ---------- */
function disposeRig(){
 rig.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material){(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>{['map','emissiveMap'].forEach(k=>{if(m[k]&&!KEEP.has(m[k]))m[k].dispose()});m.dispose()})}});
 while(rig.children.length)rig.remove(rig.children[0]);
}
function rebuild(){
 disposeRig();anims.length=0;[tileHouseGroup,chips,mortMesh].forEach(o=>{for(const k in o)delete o[k]});tokens.length=0;
 buildRoom();buildLights();buildBoard();HM=houseMats();buildTokens();buildDice();buildHover();
 VP.length=0;
}
function step(dt){T+=dt;stepTweens();stepDice(dt);anims.forEach(f=>f(T,dt))}
function frame(dt){step(dt);applyCam(dt);renderer.render(scene,camera)}
function resize(){renderer.setSize(innerWidth,innerHeight,false);camera.aspect=innerWidth/innerHeight;applyInsets();if(cam.home)camHome()}
function project(x,y,z){const v=V3(x,y,z).project(camera);return{x:(v.x*.5+.5)*innerWidth,y:(-v.y*.5+.5)*innerHeight,behind:v.z>1}}
function tileCenter(t){const I=INFO[t];return V3(I.cx,0,I.cz)}
const SC={
 TILES,INFO,tween,pulse,project,tileCenter,
 onTile:null,onStep:null,
 async init(canvas){
  cv=canvas;
  try{renderer=new THREE.WebGLRenderer({canvas:cv,antialias:!MOBILE||(devicePixelRatio||1)<2.5,powerPreference:'high-performance'})}catch(e){return false}
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,MOBILE?1.6:2));
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.outputEncoding=THREE.sRGBEncoding;renderer.toneMapping=THREE.NoToneMapping;
  try{await Promise.race([Promise.all(['500','600','700'].map(w=>document.fonts.load(w+' 40px Fredoka'))),new Promise(r=>setTimeout(r,2500))])}catch(e){}
  rebuild();bindInput();resize();camReset();cam.az=cam.g.az;cam.pol=cam.g.pol;cam.r=cam.g.r;
  addEventListener('resize',resize);
  let last=performance.now();
  const loop=now=>{requestAnimationFrame(loop);if(window.__PAUSE__){last=now;return}const dt=Math.min(.1,(now-last)/1000);last=now;frame(dt)};
  requestAnimationFrame(loop);return true;
 },
 setPlayers,placeToken,setActive,hopPath,jumpTo,setHouses,setOwner,setMort,setSupply,showDice,throwDice,finishDice,
 setInsets(i){Object.assign(INS,i);if(renderer)resize()},
 follow,unfollow,camReset,setFollow(v){cam.follow=v;if(!v)cam.fp=-1;else if(cam.home)camHome()},
 setAuto(v){cam.auto=!!v},profile(s){return PROF[s%8]},
 seatAngle(i){const s=SEATS[i%8];return Math.atan2(s[0],s[1])},
 get busy(){return tweens.length>0||!!diceResolve},
 step,frame,cam,VP,VH,VO,VM,tokens,DICE,
 snapshotDice(){return DICE.map(d=>d.val)}
};
window.SCENE=SC;
})();
