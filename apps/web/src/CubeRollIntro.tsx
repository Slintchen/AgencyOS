import { useEffect, useMemo, useState } from 'react';
import { cubeFaces, diceCorners, diceSectors, pointList } from './dice-layout';

const drawEnd = 440;
const cutEnd = 1360;
const scatterEnd = 2020;
const railsEnd = 2410;
const flashInterval = 170;
const flashDuration = 470;
export const cubeRollDuration = railsEnd+5*flashInterval+flashDuration+120;
const clamp = (value:number) => Math.min(1,Math.max(0,value));
const ease = (value:number) => value*value*(3-2*value);
const lerp = (from:number,to:number,progress:number) => from+(to-from)*progress;
const cutLines = ['M0 -156V156','M-149 86.03L149 -86.03','M-149 -86.03L149 86.03'];
const cubeOutline = `M${diceCorners.map(point=>point.join(',')).join('L')}Z M0 0L${diceCorners[1].join(',')} M0 0L0 100 M0 0L${diceCorners[5].join(',')}`;

function randomWord(seed:number) {
  let value = seed|0;
  value = Math.imul(value^(value>>>16),0x45d9f3b);
  value = Math.imul(value^(value>>>16),0x45d9f3b);
  return (value^(value>>>16))>>>0;
}

// Only presentation order and transient digits use the clock seed. Final faces come from the server.
export function createFlashPlan(seed:number) {
  const order = [0,1,2,3,4,5];
  let state = seed>>>0;
  for(let index=order.length-1;index>0;index--){
    state = randomWord(state+0x9e3779b9);
    const swap = state%(index+1);
    [order[index],order[swap]] = [order[swap],order[index]];
  }
  return diceSectors.map((_,index)=>railsEnd+order.indexOf(index)*flashInterval);
}

export function DiceRails({paint,entry=1}: {paint:string;entry?:number}) {
  const second = ease(clamp((entry-.18)/.82));
  return <g className="dice-rails" clipPath={`url(#${paint}-frame)`} aria-hidden="true">
    <path className="dice-cross" d="M0 -140V140" transform={`translate(0 ${-290*(1-entry)})`}/>
    <path className="dice-cross" d="M-142 81.98L142 -81.98"
      transform={`translate(${-270*(1-second)} ${155.88*(1-second)})`}/>
  </g>;
}

export function CubeRollIntro({start,seed,dice,paint}:{
  start:number;seed:number;dice:number[];paint:string;
}) {
  const [elapsed,setElapsed] = useState(()=>Math.max(0,performance.now()-start));
  const revealTimes = useMemo(()=>createFlashPlan(seed),[seed]);
  useEffect(()=>{
    let frame:number;
    function update(time:number) {
      const progress = Math.max(0,time-start);
      setElapsed(progress);
      if(progress<cubeRollDuration)frame=requestAnimationFrame(update);
    }
    frame=requestAnimationFrame(update);
    return ()=>cancelAnimationFrame(frame);
  },[start]);
  const drawing = elapsed<drawEnd;
  const cutting = elapsed>=drawEnd&&elapsed<cutEnd;
  const scattering = elapsed>=cutEnd&&elapsed<scatterEnd;
  const rails = elapsed>=scatterEnd&&elapsed<railsEnd;
  const stage = drawing?'cube':cutting?'cut':scattering?'scatter':rails?'rails':'numbers';
  const spread = ease(clamp((elapsed-cutEnd)/(scatterEnd-cutEnd)));
  return <g className="cube-roll-intro" data-stage={stage} aria-hidden="true">
    {elapsed<cutEnd?<>
      {cubeFaces.map((points,index)=><polygon key={index} className={`cube-face cube-face-${index}`}
        points={pointList(points)} opacity={clamp(elapsed/drawEnd)}/>)}
      <path className="cube-outline" d={cubeOutline} pathLength="1"
        strokeDasharray="1" strokeDashoffset={1-clamp(elapsed/drawEnd)}/>
    </>:diceSectors.map((sector,index)=>{
      const overshoot = Math.sin(spread*Math.PI)*.14;
      const points = sector.original.map(([x,y],corner):[number,number]=>[
        lerp(x,sector.target[corner][0],spread)+sector.x*overshoot,
        lerp(y,sector.target[corner][1],spread)+sector.y*overshoot,
      ]);
      const sinceReveal = elapsed-revealTimes[index];
      const flashing = sinceReveal>=0&&sinceReveal<flashDuration;
      const tick = Math.max(0,Math.floor(sinceReveal/58));
      const word = randomWord(seed+index*977+tick*7919);
      const digit = flashing?word%4+1:dice[index];
      const numberOpacity = flashing ? .35+(word%66)/100 : 1;
      return <g key={index} data-die-index={index}>
        <polygon className="dice-tile" points={pointList(points)} fill={`url(#${paint}-silver)`}/>
        {flashing&&<polygon className="cube-flash-glow" points={pointList(points)}
          opacity={.25+(word%55)/100}/>}
        {sinceReveal>=0&&<text className="dice-number" x={sector.x} y={sector.y}
          textAnchor="middle" dominantBaseline="central" opacity={numberOpacity}
          data-final={flashing?'false':'true'}>{digit}</text>}
      </g>;
    })}
    {cutting&&<g className="cube-cut-lines" clipPath={`url(#${paint}-frame)`}>
      {cutLines.map((d,index)=>{
        const progress = clamp((elapsed-drawEnd-index*190)/530);
        return <path key={index} d={d} pathLength="1" strokeDasharray=".62 1.38"
          strokeDashoffset={.62-progress*1.62} opacity={Math.sin(progress*Math.PI)}/>;
      })}
    </g>}
    {elapsed>=scatterEnd&&<DiceRails paint={paint} entry={ease(clamp((elapsed-scatterEnd)/(railsEnd-scatterEnd)))}/>}
  </g>;
}
