import { useEffect, useMemo, useState } from 'react';
import { diceSectors, pointList, type DicePoint } from './dice-layout';

export const diceRebuildDuration = 3200;
const clamp = (n:number) => Math.max(0,Math.min(1,n));
const ease = (n:number) => n*n*(3-2*n);
const out = (n:number) => 1-(1-n)**3;
const mix = (a:number,b:number,t:number) => a+(b-a)*t;
const noise = (n:number) => { const v=Math.sin(n*127.1+311.7)*43758.5453; return v-Math.floor(v); };

// A triangular grid tiles the original face exactly: eight rows, 64 fragments.
function fragmentFace(vertices:DicePoint[]) {
  const [a,b,c]=vertices;
  const at=(i:number,j:number):DicePoint=>[
    a[0]+(b[0]-a[0])*i/8+(c[0]-a[0])*j/8,
    a[1]+(b[1]-a[1])*i/8+(c[1]-a[1])*j/8,
  ];
  const triangles:DicePoint[][]=[];
  for(let i=0;i<8;i++)for(let j=0;j<8-i;j++){
    triangles.push([at(i,j),at(i+1,j),at(i,j+1)]);
    if(i+j<7)triangles.push([at(i+1,j),at(i+1,j+1),at(i,j+1)]);
  }
  return triangles.map((points,index)=>{
    const x=points.reduce((sum,p)=>sum+p[0],0)/3;
    const y=points.reduce((sum,p)=>sum+p[1],0)/3;
    return {x,y,points:pointList(points.map(([px,py])=>[px-x,py-y])),
      angle:noise(index+1)*Math.PI*2,radius:30+noise(index+81)*67,
      delay:noise(index+151)*280,spin:noise(index+211)>.5?1:-1};
  });
}

export function DiceRebuild({sector,start,paint,tone}:{
  sector:typeof diceSectors[number];start:number;paint:string;tone:'neutral'|'success'|'failure';
}) {
  const [elapsed,setElapsed]=useState(()=>Math.max(0,performance.now()-start));
  const fragments=useMemo(()=>fragmentFace(sector.target),[sector]);
  useEffect(()=>{
    let frame:number;
    const update=(time:number)=>{
      const next=Math.max(0,time-start);
      setElapsed(next);
      if(next<diceRebuildDuration)frame=requestAnimationFrame(update);
    };
    frame=requestAnimationFrame(update);
    return ()=>cancelAnimationFrame(frame);
  },[start]);
  const blast=out(clamp((elapsed-80)/500));
  const completion=ease(clamp((elapsed-1200)/1280));
  const color=ease(clamp((elapsed-2820)/380));
  const pulse=1+Math.sin(elapsed/66)*.12;
  const stage=elapsed<180?'impact':elapsed<650?'shatter':elapsed<1300?'orbit':elapsed<2480?'rebuild':elapsed<2820?'number':'color';
  const pieces=fragments.map((fragment,index)=>{
    const lock=ease(clamp((elapsed-1240-fragment.delay)/(1120-fragment.delay)));
    const angle=fragment.angle+(elapsed-80)/440*fragment.spin;
    const orbitX=Math.cos(angle)*fragment.radius;
    const orbitY=Math.sin(angle)*fragment.radius*.85;
    const x=mix(mix(fragment.x,orbitX,blast),fragment.x,lock);
    const y=mix(mix(fragment.y,orbitY,blast),fragment.y,lock);
    const rotation=blast*(1-lock)*(elapsed*.24*fragment.spin+index*37);
    const scale=1-blast*(1-lock)*.24;
    return <polygon key={index} className="dice-shard" points={fragment.points}
      transform={`translate(${x} ${y}) rotate(${rotation}) scale(${scale})`}/>;
  });
  return <g className="dice-rebuild" data-stage={stage} clipPath={`url(#${paint}-frame)`} aria-hidden="true">
    <g className="dice-shards" opacity={1-ease(clamp((elapsed-2380)/100))}>{pieces}</g>
    {elapsed<2480&&<g className="dice-shard-light" filter={`url(#${paint}-rebuild-glow)`}
      opacity={(.10+.65*completion)*pulse}>{pieces}</g>}
    {elapsed>=650&&elapsed<2480&&<polygon points={sector.points} className="dice-rebuild-core"
      filter={`url(#${paint}-rebuild-glow)`} opacity={completion*.65*pulse}/>}
    {elapsed>=2380&&<g opacity={ease(clamp((elapsed-2380)/100))}>
      <polygon className="dice-tile" points={sector.points} fill={`url(#${paint}-silver)`}/>
      <polygon className="dice-rebuild-core" points={sector.points}
        filter={`url(#${paint}-rebuild-glow)`} opacity={.8*(1-ease(clamp((elapsed-2480)/340)))}/>
      <polygon className="dice-tile" points={sector.points}
        fill={`url(#${paint}-${tone==='failure'?'yellow':'green'})`} opacity={color}/>
      <text className="dice-number" x={sector.x} y={sector.y} textAnchor="middle" dominantBaseline="central"
        opacity={ease(clamp((elapsed-2480)/160))*(1-color)}>3</text>
    </g>}
    {elapsed<420&&<circle className="dice-impact-ring" cx={sector.x} cy={sector.y}
      r={3+out(clamp(elapsed/420))*47} opacity={1-clamp(elapsed/420)}/>}
  </g>;
}
