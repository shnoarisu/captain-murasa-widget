'use strict';
async function buildAtlas() {
  const counts = [6,8,8,4,5,8,6,6,6];
  const sheet = document.createElement('canvas');
  sheet.width=1536; sheet.height=1872;
  const atlas=sheet.getContext('2d');
  const tile = document.createElement('canvas');
  tile.width=192*4; tile.height=208*4;
  const g = tile.getContext('2d');
  const TAU=2*Math.PI;
  const sin=Math.sin, cos=Math.cos;
  const layers={};
  const names={
    active: 'body hair_left hair_right forearm sleeve_front eyes_half eyes_closed',
    sleep: 'body head hands_front anchor mouth_open bubble z_sprite'
  };
  await Promise.all(Object.entries(names).flatMap(([state,list]) =>
    list.split(' ').map(async name=>{
      const img=new Image();
      img.src='../assets/'+state+'/'+name+'.png';
      await img.decode();
      layers[state+'/'+name]=img;
    })
  ));
  function at(x, y, degrees, draw, sx=1, sy=sx) {
    g.save(); g.translate(x,y); g.rotate(degrees*Math.PI/180); g.scale(sx,sy);
    draw(); g.restore();
  }
  function layer(name,x=0,y=0,deg=0,sx=1,sy=1) {
    at(x,y,deg,()=>g.drawImage(layers[name],-x,-y),sx,sy);
  }
  function shape(d, fill, stroke, width=2) {
    const p=new Path2D(d);
    g.lineJoin=g.lineCap='round';
    if(fill){g.fillStyle=fill;g.fill(p)}
    if(stroke){g.strokeStyle=stroke;g.lineWidth=width;g.stroke(p)}
  }
  function oval(x,y,w,h,fill,stroke,width=1.6) {
    g.beginPath();g.ellipse(x,y,w,h,0,0,TAU);
    if(fill){g.fillStyle=fill;g.fill()}
    if(stroke){g.lineWidth=width;g.strokeStyle=stroke;g.stroke()}
  }
  const ink='#342d3e', brass='#ffcd6e', water='#6ce2dd', shine='#fff9dc';
  function spark(x,y,s) {
    at(x,y,0,()=>shape('M0 -10 Q1 -1 8 0 Q1 1 0 10 Q-1 1 -8 0 Q-1 -1 0 -10',shine,'#bc8342',1.4),s);
  }
  function cue(x,y,kind,s) {
    at(x,y,kind==='?'?10:-12,()=>{
      shape('M-8 12 L-16 18 L-14 6 Q-21 -15 0 -16 Q17 -16 16 0 Q16 15 0 15 Q-6 15 -8 12',
        kind==='?'?brass:'#ff9485',ink,2.1);
      shape(kind==='?'?'M-5 -5 C-5 -12 6 -11 5 -5 Q5 -2 1 0 L0 2':'M0 -9 L0 1',null,ink,3.9);
      oval(0,7,2.3,2.3,ink);
    },s);
  }
  function helm(theta) {
    at(0,0,theta,()=>{
      for(let i=0;i<8;i++) at(0,0,45*i,()=>{
        shape('M0 0 V-20',null,ink,5.2);shape('M0 0 V-20',null,brass,2.1);
      });
      oval(0,0,14,14,null,ink,6);oval(0,0,14,14,null,'#ca8142',3);
      oval(0,0,5,5,brass,ink);oval(-1,-1,1.8,1.8,shine);
    });
  }
  function lens() {
    shape('M0 2 L-13 -21',null,ink,8);shape('M0 1 L-13 -21',null,'#bd7841',4);
    oval(-17,-29,17,17,'#9ee7f0ac',ink,6);
    oval(-17,-29,17,17,null,brass,2.6);
    shape('M-27 -32 Q-26 -38 -20 -39',null,'#ffffff',3);
  }
  function sleeping(phase, sad=false) {
    const b=sin(phase);
    const sy=1+(sad?b*0.03:0.012*b);
    at(96,201,0,()=>{
      g.translate(-258,-666);
      layer('sleep/body',0,662,0,1,sy);
      at(254,409-253*(sy-1),sad?5+4*b:1.45*sin(phase-.45),()=>{
        g.translate(-254,-409);
        layer('sleep/head');
        if (!sad) {
          g.save();g.globalAlpha=Math.min(1,Math.max(0,b*1.9+.25));
          layer('sleep/mouth_open');g.restore();
          layer('sleep/bubble',217,337,0,.95-.14*b,.95-.14*b);
        }
      });
      layer('sleep/anchor');
      layer('sleep/hands_front',0,662,0,1,sy);
    },.286);
    if (!sad) {
      const z=layers['sleep/z_sprite'];
      for(let j=0;j<3;j++) {
        const u=(phase/TAU/3+j/3)%1;
        const w=12+15*u;
        g.save();g.globalAlpha=sin(Math.PI*u)**1.35;
        g.drawImage(z,149+16*u+6*sin(TAU*u)-w/2,81-71*u-w/2,w,w*1.1);
        g.restore();
      }
    }
  }
  function standing({a,arm=0,lean=0,lift=0,eye='',prop='',scaleY=1}) {
    at(96,200-lift,lean,()=>{
      g.scale(.263,.263*scaleY);
      g.translate(-270,-695);
      layer('active/body');
      layer('active/hair_left',82,192,1.5*sin(a-.5));
      layer('active/hair_right',466,212,-2.8*sin(a+.25));
      layer('active/forearm',380,404,arm);
      layer('active/sleeve_front');
      if (eye) layer('active/eyes_'+eye);
      if(prop) at(380,404,arm,()=>at(41,-47,-arm-lean,()=>{
        if(prop==='wheel') helm(22*sin(a)); else lens();
      },1/.263));
    });
  }
  function frame(row,i) {
    const a=TAU*i/counts[row], b=sin(a);
    switch(row) {
      case 0: sleeping(a);break;
      case 1: case 2: {
        // Ride a small breaking wave. Rear foam trails opposite to travel.
        if(row===2){g.translate(192,0);g.scale(-1,1)}
        const hop=(1-cos(2*a))/2;
        standing({a,arm:11*b-14,lean:6+1.6*b,lift:8+5*hop});
        at(96,189-2*hop,0,()=>{
          shape('M-67 0 Q-41 -2 -35 -11 Q-28 -4 -22 -5 Q5 1 28 -8 Q57 -22 72 -8 Q57 -11 53 1 Q34 13 -18 11 Q-48 10 -67 0',water,'#315468',1.9);
          shape('M-44 1 Q-17 10 19 2 Q41 -2 47 -8',null,'#efffff',3);
          for(let j=0;j<4;j++){
            const t=(i/8+j/4)%1;
            oval(-36-t*47,-4-16*sin(Math.PI*t),5-3*t,3-1.6*t,shine,'#449ea7',1.4);
          }
        });
        break;
      }
      case 3:
        standing({a,arm:[12,-31,4,-13][i],lean:[0,-2,0,1][i],eye:['','closed','half',''][i]});
        if(i===1||i===2) spark(164,82,i===1?1:.6);
        break;
      case 4: {
        const lift=[0,11,19,10,0][i];
        standing({a,arm:[18,-11,-26,-10,9][i],scaleY:[.945,.995,1,1,.98][i],lift,eye:i===2?'closed':''});
        if(lift){spark(19,69,lift/17);spark(168,36,lift/14);spark(158,157,lift/26)}
        break;
      }
      case 5:
        sleeping(a,true);cue(157,33-4*b,'!',.9+.09*b);
        break;
      case 6:
        standing({a,arm:-18+8*b,lean:1.6*b+1.6,lift:1-cos(a)});
        cue(161,35-4*b,'?',.95+.08*b);
        break;
      case 7:
        standing({a,arm:17+6*b,lean:1.5*b,lift:1-cos(a),prop:'wheel',eye:i===4?'closed':''});
        break;
      case 8:
        standing({a,arm:-4+13*b,lean:1.8*b,lift:1-cos(a),prop:'lens'});
        if(i===1||i===2) spark(141,62,i===1?.78:.47);
        break;
    }
  }
  atlas.imageSmoothingEnabled=true; atlas.imageSmoothingQuality='high';
  for(const [row,n] of counts.entries()) for(let i=0;i<n;i++){
    g.resetTransform(); g.clearRect(0,0,tile.width,tile.height);
    g.scale(4,4);frame(row,i);
    atlas.drawImage(tile,192*i,208*row,192,208);
  }
  const url=sheet.toDataURL('image/webp',1);
  if(!url.startsWith('data:image/webp;')) throw Error('Missing WebP encoder');
  const decoded=new Image(); decoded.src=url;await decoded.decode();
  if(decoded.width!==1536||decoded.height!==1872)throw Error('Incorrect atlas dimensions');
  atlas.clearRect(0,0,sheet.width,sheet.height); atlas.drawImage(decoded,0,0);
  const errors=[];
  for(const [row,n] of counts.entries()) for(let i=0;i<8;i++){
    const px=atlas.getImageData(i*192,row*208,192,208).data;
    let visible=0,border=0;
    for(let j=3;j<px.length;j+=4) if(px[j]){
      visible++;
      const x=(j>>2)%192,y=Math.floor(j/768);
      if(px[j]>8&&(x<2||x>189||y<2||y>205)) border++;
    }
    if((i<n&&(visible<10000||border))||(i>=n&&visible))errors.push({row,i,visible,border});
  }
  if(errors.length)throw Error(JSON.stringify(errors));
  return url;
}
