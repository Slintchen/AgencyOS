import { useEffect, useId, useState } from 'react';
import type { CSSProperties } from 'react';
import { Dices } from 'lucide-react';
import './roll-result.css';

export const qualityNames:Record<string,string>={attentiveness:'缜密',duplicity:'欺瞒',dynamism:'活力',empathy:'共情',initiative:'主动',persistence:'坚持',presence:'气质',professionalism:'专业',subtlety:'低调'};
export const purposeNames:Record<string,string>={ability:'异常能力',ask_the_agency:'请求机构',direct_conflict:'直接冲突'};

type Roll = {
  dice:number[]; adjustedDice?:number[];
  adjustments?:{dieIndex:number;from:number;to:3;chaosDelta:number}[];
  purpose:string; quality:string|null; label:string;
  success:boolean; triscendence:boolean; threes:number; effectiveThrees:number; chaos:number; burnout:number;
};

const halfHeight = 50 * Math.sqrt(3);
const corners = [[-50,-halfHeight],[50,-halfHeight],[100,0],[50,halfHeight],[-50,halfHeight],[-100,0]];
const hexOutline = (scale:number) => corners.map(([x,y])=>`${x*scale},${y*scale}`).join(' ');
const sectors = corners.map((corner,index)=>{
  const next = corners[(index+1)%corners.length];
  const x = (corner[0]+next[0])/3;
  const y = (corner[1]+next[1])/3;
  const vertices = [[0,0],corner,next];
  const inset = (amount:number) => vertices.map(([px,py])=>`${px+(x-px)*amount},${py+(y-py)*amount}`).join(' ');
  return {points:inset(.12),rim:inset(.27),x,y};
});
export type RollAnimation = { faces:number[]; sweepAt?:number };
const rollDuration = 1400;
export const sweepDuration = 2640;
export const settleDuration = 420;
const digitHeight = 34;
const cross = 'M-122 0H122 M-61 105.66L61 -105.66';

function RollingDigit({x,y,face}: {x:number;y:number;face:number}) {
  return (
    <svg className="dice-digit-window" x={x-18} y={y-17} width={36} height={digitHeight} aria-hidden="true">
      <g className="dice-digit-strip">
        {Array.from({length:13},(_,index)=>(
          <text key={index} x={18} y={17+digitHeight*index} textAnchor="middle" dominantBaseline="central">
            {(face-1+index)%4+1}
          </text>
        ))}
      </g>
    </svg>
  );
}

function useDiceClock(animation?:RollAnimation) {
  const [,renderAt] = useState(0);
  const now = window.matchMedia('(prefers-reduced-motion: reduce)').matches?Infinity:performance.now();
  const deadlines = animation?.faces.map(start=>start+rollDuration)??[];
  const sweepEnd = (animation?.sweepAt??-Infinity)+sweepDuration;
  const deadline = Math.min(...[...deadlines,sweepEnd,sweepEnd+settleDuration].filter(end=>end>now));
  useEffect(()=>{
    if(!Number.isFinite(deadline))return;
    const timer = window.setTimeout(()=>renderAt(performance.now()),Math.max(0,Math.ceil(deadline-performance.now())+1));
    return ()=>window.clearTimeout(timer);
  },[deadline]);
  return now;
}

function DiceFacet({sector,face,paint,tone,start,revealAt,settleAt}:{
  sector:typeof sectors[number];face:number;paint:string;tone:'neutral'|'success'|'failure';
  start?:number;revealAt?:number;settleAt?:number;
}) {
  const {points,rim,x,y}=sector;
  const animationAt = revealAt??start??settleAt;
  const [delay] = useState(()=>animationAt===undefined?0:animationAt-performance.now());
  const style = animationAt===undefined?undefined:{
    '--dice-delay':`${delay}ms`,'--dice-duration':`${settleAt===undefined?rollDuration:settleDuration}ms`,
    '--dice-offset-x':`${x*.26}px`,'--dice-offset-y':`${y*.26}px`
  } as CSSProperties;
  return (
    <g className="dice-facet" style={style} aria-hidden="true">
      <polygon className="dice-tile" points={points}
        fill={`url(#${paint}-${tone==='success'?'green':tone==='failure'?'amber':'silver'})`}/>
      {(start!==undefined||settleAt!==undefined)&&<polygon className="dice-blank" points={points} fill={`url(#${paint}-silver)`}/>}
      {revealAt!==undefined&&<polygon className="dice-scan-glow" points={points}/>}
      <polygon className="dice-bevel" points={rim}/>
      {tone==='success'
        ?<>
          {settleAt!==undefined&&<text className="dice-number" x={x} y={y} textAnchor="middle" dominantBaseline="central">{face}</text>}
          <path className="dice-glyph" transform={`translate(${x} ${y})`} d="M-8 1l5 5 11-12"/>
        </>
        :<text className="dice-number" x={x} y={y} textAnchor="middle" dominantBaseline="central">{face}</text>}
      {start!==undefined&&<>
        <RollingDigit x={x} y={y} face={face}/>
        <polygon className="dice-lock" points={points}/>
      </>}
    </g>
  );
}

function DiceSweep({start}: {start:number}) {
  const [delay] = useState(()=>start-performance.now());
  const style = {'--dice-delay':`${delay}ms`,'--dice-duration':`${sweepDuration}ms`} as CSSProperties;
  return <g className="dice-sweep" style={style} aria-hidden="true">
    <polygon className="dice-trace" points={hexOutline(1.16)} pathLength={sectors.length}/>
  </g>;
}

export function RollResult({roll,animation,qaRemaining=0,unlimitedQa=false,onAdjust}:{
  roll:Roll; animation?:RollAnimation; qaRemaining?:number; unlimitedQa?:boolean; onAdjust?:(dieIndex:number)=>Promise<void>;
}) {
  const paint = useId();
  const now = useDiceClock(animation);
  const [adjusting,setAdjusting] = useState(false);
  const [error,setError] = useState('');
  const dice = roll.adjustedDice??roll.dice;
  const sweepAt = animation?.sweepAt;
  const sweepEnd = (sweepAt??-Infinity)+sweepDuration;
  const scanning = sweepEnd>now;
  const settling = !scanning&&sweepEnd+settleDuration>now;
  const animating = scanning||(animation?.faces.some(start=>start+rollDuration>now)??false);
  const canAdjust = !!onAdjust && (unlimitedQa||qaRemaining>0) && !animating && !settling && !adjusting;
  const quality = roll.quality?qualityNames[roll.quality]:purposeNames[roll.purpose];
  const directConflict = roll.purpose==='direct_conflict';
  const hasFailures = dice.some(face=>face!==3);
  async function adjust(index:number) {
    if(!onAdjust||!canAdjust||dice[index]===3)return;
    setAdjusting(true);
    setError('');
    try{await onAdjust(index);}
    catch(failure){setError((failure as Error).message);}
    finally{setAdjusting(false);}
  }
  return (
    <div className={`roll-result dice-card ${roll.triscendence&&!scanning?'triscendence':''}`}>
      <div className="roll-label"><Dices size={17}/><b>{roll.label||purposeNames[roll.purpose]}</b><small>{quality}</small></div>
      <svg className="dice-hexagon" viewBox="-145 -124 290 248" role={canAdjust&&hasFailures?'group':'img'}
        aria-label={scanning?'骰面依次揭晓中':animating?'骰面滚动中':`骰面（从正上方顺时针）：${dice.join('、')}`}>
        <defs>
          <linearGradient id={`${paint}-green`} x2=".84" y2="1">
            <stop stopColor="#4dad84"/><stop offset=".5" stopColor="#248260"/><stop offset="1" stopColor="#175942"/>
          </linearGradient>
          <linearGradient id={`${paint}-amber`} x2=".84" y2="1">
            <stop stopColor="#ffcc7b"/><stop offset=".48" stopColor="#e79a4d"/><stop offset="1" stopColor="#aa592f"/>
          </linearGradient>
          <linearGradient id={`${paint}-silver`} x2=".84" y2="1">
            <stop stopColor="#fffdf5"/><stop offset="1" stopColor="#c7c1ad"/>
          </linearGradient>
        </defs>
        <g className="dice-reticle" aria-hidden="true">
          <polygon points={hexOutline(1.16)}/>
          <polygon className="dice-reticle-dashes" points={hexOutline(1.22)}/>
          <path d="M-131-87v-16h16m246 16v-16h-16m-246 190v16h16m246-16v16h-16M-10-112h20m-20 224h20"/>
        </g>
        {sectors.map((sector,index)=>{
          const face = scanning?roll.dice[index]:dice[index];
          const start = animation?.faces[index];
          const moving = !scanning&&!settling&&start!==undefined&&start+rollDuration>now;
          // The trace starts at the first corner. It reaches each face at the midpoint of that edge.
          const revealAt = scanning?sweepEnd-sweepDuration+(index+.5)*sweepDuration/sectors.length:undefined;
          const tone = scanning?'neutral':!roll.success?'failure':face===3?'success':'neutral';
          const settleAt = settling&&tone!=='neutral'?sweepEnd:undefined;
          const interactive = canAdjust&&face!==3;
          const label = interactive?`第 ${index+1} 枚骰，${unlimitedQa?'使用演示 QA':`花费 1 点${quality} QA`} 改为 3`:undefined;
          return (
            <g key={index} className={`dice-face ${tone}${scanning?' scanning':moving?' rolling':settleAt!==undefined?' settling':''}`}
              role={interactive?'button':undefined} tabIndex={interactive?0:undefined} aria-label={label}
              onClick={interactive?()=>void adjust(index):undefined}
              onKeyDown={interactive?event=>{
                if(event.key==='Enter'||event.key===' '){event.preventDefault();void adjust(index);}
              }:undefined}>
              <DiceFacet key={revealAt??settleAt??(moving?start:'settled')} sector={sector} face={face}
                paint={paint} tone={tone} start={moving?start:undefined} revealAt={revealAt} settleAt={settleAt}/>
            </g>
          );
        })}
        <g className="dice-rails" aria-hidden="true">
          <path className="dice-cross" d={cross}/>
          <path className="dice-cross-edge" d={cross}/>
          <path className="dice-cross-ticks" d="M-122 -6v12m244-12v12M-66 103l10 5m112-216 10 5"/>
          <circle cx="0" cy="0" r="5.3"/>
        </g>
        {scanning&&sweepAt!==undefined&&<DiceSweep key={sweepAt} start={sweepAt}/>}
      </svg>
      <div className="roll-conclusion" aria-live="polite">
        {animating?<b className="roll-status scanning">骰面扫描中…</b>:<>
          <b className={`roll-status ${roll.triscendence?'ascended':directConflict?'counted':roll.success?'success':'failure'}`}>{directConflict?`${roll.threes} 个 3`:roll.triscendence?'三重升华':roll.success?'成功':'失败'}</b>
          <span>有效 3：{roll.effectiveThrees}</span>
          <span>混沌 +{roll.chaos}</span>
          {roll.burnout>0&&<span>力竭 {roll.burnout}</span>}
        </>}
      </div>
      {!!roll.adjustments?.length&&<p className={animating?'roll-pending-detail':undefined}>{roll.adjustments.map(edit=>`第 ${edit.dieIndex+1} 骰 ${edit.from}→3（混沌 ${edit.chaosDelta>=0?'+':''}${edit.chaosDelta}）`).join(' · ')}</p>}
      {onAdjust&&hasFailures&&<p className={`roll-qa-hint ${animating?'roll-pending-detail':''}`}>{adjusting?'正在提交改骰…':unlimitedQa
        ?'演示 QA 不限次数。选择一枚非 3 的骰子可改为 3。'
        :qaRemaining>0?`选择一枚非 3 的骰子，花费 1 点${quality} QA 改为 3。剩余 ${qaRemaining} 点。`:`${quality} QA 已用尽。`}</p>}
      {error&&<p role="alert" className="roll-qa-error">{error}</p>}
      <p className={animating?'roll-pending-detail':undefined}>{directConflict?'请将本次的 3 加入个人累计值，累计至少 6 且严格领先者获胜。'
        :roll.triscendence?'天然恰好三个 3。请按规则选择三重升华收益。'
          :roll.burnout>0?'力竭扣除的骰子不计入有效 3。':'原始骰面与 QA 调整均已存档。'}</p>
    </div>
  );
}
