export type DicePoint = [number, number];
const halfWidth = Math.sqrt(3) * 50;
const triangleInset = .10;
const triangleHeight = 100*(1-triangleInset);
const columnStagger = triangleHeight/4;
const columnSpacing = 30;
export const diceCorners:DicePoint[] = [
  [0,-100],[halfWidth,-50],[halfWidth,50],[0,100],[-halfWidth,50],[-halfWidth,-50],
];
export const pointList = (points:DicePoint[]) => points.map(point=>point.join(',')).join(' ');
export const diceSectors = diceCorners.map((corner,index)=>{
  const next = diceCorners[(index+1)%diceCorners.length];
  const original:DicePoint[] = [[0,0],corner,next];
  const center:DicePoint = [(corner[0]+next[0])/3,(corner[1]+next[1])/3];
  const length = Math.hypot(...center);
  const side = Math.sign(center[0]);
  const offset:DicePoint = [
    center[0]/length*7+side*columnSpacing,
    center[1]/length*7-side*columnStagger,
  ];
  const inset = (amount:number):DicePoint[] => original.map(([x,y])=>[
    x+(center[0]-x)*amount+offset[0],y+(center[1]-y)*amount+offset[1],
  ]);
  const target = inset(triangleInset);
  return {
    original,target,points:pointList(target),
    x:center[0]+offset[0],y:center[1]+offset[1],
  };
});
export const cubeFaces = [
  [[0,0],diceCorners[5],diceCorners[0],diceCorners[1]],
  [[0,0],diceCorners[3],diceCorners[4],diceCorners[5]],
  [[0,0],diceCorners[1],diceCorners[2],diceCorners[3]],
] as DicePoint[][];
