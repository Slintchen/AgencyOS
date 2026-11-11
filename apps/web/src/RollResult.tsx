import { useEffect, useId, useState } from 'react';
import type { CSSProperties } from 'react';
import { Dices } from 'lucide-react';
import { CubeRollIntro, cubeRollDuration, DiceRails } from './CubeRollIntro';
import { diceSectors as sectors } from './dice-layout';
import './roll-result.css';

export const qualityNames:Record<string,string>={attentiveness:'缜密',duplicity:'欺瞒',dynamism:'活力',empathy:'共情',initiative:'主动',persistence:'坚持',presence:'气质',professionalism:'专业',subtlety:'低调'};
export const purposeNames:Record<string,string>={ability:'异常能力',ask_the_agency:'请求机构',direct_conflict:'直接冲突'};

type Roll = {
  dice:number[]; adjustedDice?:number[];
  adjustments?:{dieIndex:number;from:number;to:3;chaosDelta:number}[];
  purpose:string; quality:string|null; label:string;
  success:boolean; triscendence:boolean; threes:number; effectiveThrees:number; chaos:number; burnout:number;
};

export type RollAnimation = { faces:number[]; introAt?:number; seed?:number; before?:Roll };
const rollDuration = 1400;
export const settleDuration = 420;
const digitHeight = 34;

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
  const introEnd = (animation?.introAt??-Infinity)+cubeRollDuration;
  const deadline = Math.min(...[...deadlines,introEnd,introEnd+settleDuration].filter(end=>end>now));
  useEffect(()=>{
    if(!Number.isFinite(deadline))return;
    const timer = window.setTimeout(()=>renderAt(performance.now()),Math.max(0,Math.ceil(deadline-performance.now())+1));
    return ()=>window.clearTimeout(timer);
  },[deadline]);
  return now;
}

function DiceFacet({sector,face,paint,tone,start,settleAt}:{
  sector:typeof sectors[number];face:number;paint:string;tone:'neutral'|'success'|'failure';
  start?:number;settleAt?:number;
}) {
  const {points,x,y}=sector;
  const animationAt = start??settleAt;
  const [delay] = useState(()=>animationAt===undefined?0:animationAt-performance.now());
  const style = animationAt===undefined?undefined:{
    '--dice-delay':`${delay}ms`,'--dice-duration':`${settleAt===undefined?rollDuration:settleDuration}ms`,
    '--dice-offset-x':`${x*.26}px`,'--dice-offset-y':`${y*.26}px`
  } as CSSProperties;
  return (
    <g className="dice-facet" style={style} aria-hidden="true">
      <polygon className="dice-tile" points={points}
        fill={`url(#${paint}-${tone==='success'?'green':tone==='failure'?'yellow':'silver'})`}/>
      {(start!==undefined||settleAt!==undefined)&&<polygon className="dice-blank" points={points} fill={`url(#${paint}-silver)`}/>}
      {(tone==='neutral'||settleAt!==undefined)&&<text className="dice-number"
        x={x} y={y} textAnchor="middle" dominantBaseline="central">{face}</text>}
      {start!==undefined&&<>
        <RollingDigit x={x} y={y} face={face}/>
        <polygon className="dice-lock" points={points}/>
      </>}
    </g>
  );
}

export function RollResult({roll,animation,qaRemaining=0,unlimitedQa=false,onAdjust}:{
  roll:Roll; animation?:RollAnimation; qaRemaining?:number; unlimitedQa?:boolean; onAdjust?:(dieIndex:number)=>Promise<void>;
}) {
  const paint = useId();
  const now = useDiceClock(animation);
  const [adjusting,setAdjusting] = useState(false);
  const [error,setError] = useState('');
  const introAt = animation?.introAt;
  const introEnd = (introAt??-Infinity)+cubeRollDuration;
  const introducing = introEnd>now;
  const settling = !introducing&&introEnd+settleDuration>now;
  const presentedRoll = settling&&animation?.before?animation.before:roll;
  const dice = presentedRoll.adjustedDice??presentedRoll.dice;
  const animating = introducing||(animation?.faces.some(start=>start+rollDuration>now)??false);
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
    <div className={`roll-result dice-card ${roll.triscendence&&!introducing?'triscendence':''}`}>
      <div className="roll-label"><Dices size={17}/><b>{roll.label||purposeNames[roll.purpose]}</b><small>{quality}</small></div>
      <svg className="dice-hexagon" viewBox="-145 -124 290 248" role={canAdjust&&hasFailures?'group':'img'}
        aria-label={introducing?'立方体切割掷骰中':animating?'骰面滚动中':`骰面（从右上格顺时针）：${dice.join('、')}`}>
        <defs>
          <clipPath id={`${paint}-frame`}><rect x="-145" y="-124" width="290" height="248"/></clipPath>
          <linearGradient id={`${paint}-green`} x2=".84" y2="1">
            <stop stopColor="#71c792"/><stop offset="1" stopColor="#46a66e"/>
          </linearGradient>
          <linearGradient id={`${paint}-yellow`} x2=".84" y2="1">
            <stop stopColor="#f6e08a"/><stop offset="1" stopColor="#e6c853"/>
          </linearGradient>
          <linearGradient id={`${paint}-silver`} x2=".84" y2="1">
            <stop stopColor="#fffefa"/><stop offset="1" stopColor="#f2f0e8"/>
          </linearGradient>
        </defs>
        {introducing&&introAt!==undefined?<CubeRollIntro start={introAt} seed={animation?.seed??0}
          dice={roll.dice} paint={paint}/>:<>
        {sectors.map((sector,index)=>{
          const face = dice[index];
          const start = animation?.faces[index];
          const moving = !settling&&start!==undefined&&start+rollDuration>now;
          const tone = !presentedRoll.success?'failure':face===3?'success':'neutral';
          const settleAt = settling&&tone!=='neutral'?introEnd:undefined;
          const interactive = canAdjust&&face!==3;
          const label = interactive?`第 ${index+1} 枚骰，${unlimitedQa?'使用演示 QA':`花费 1 点${quality} QA`} 改为 3`:undefined;
          return (
            <g key={index} className={`dice-face ${tone}${moving?' rolling':settleAt!==undefined?' settling':''}`}
              role={interactive?'button':undefined} tabIndex={interactive?0:undefined} aria-label={label}
              onClick={interactive?()=>void adjust(index):undefined}
              onKeyDown={interactive?event=>{
                if(event.key==='Enter'||event.key===' '){event.preventDefault();void adjust(index);}
              }:undefined}>
              <DiceFacet key={settleAt??(moving?start:'settled')} sector={sector} face={face}
                paint={paint} tone={tone} start={moving?start:undefined} settleAt={settleAt}/>
            </g>
          );
        })}
        <DiceRails paint={paint}/>
        </>}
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
