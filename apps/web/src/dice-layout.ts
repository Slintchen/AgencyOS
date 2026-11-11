export type DicePoint = [number, number];
const halfWidth = Math.sqrt(3) * 50;
export const diceCorners:DicePoint[] = [
  [0,-100],[halfWidth,-50],[halfWidth,50],[0,100],[-halfWidth,50],[-halfWidth,-50],
];
export const pointList = (points:DicePoint[]) => points.map(point=>point.join(',')).join(' ');
const triangleHeight = 90;
const triangleWidth = Math.sqrt(3)*triangleHeight/2;
// Independent positions follow the art reference: tight rail edges, wider alternate seams.
// All six faces remain congruent. Vertex order matches the cube cut for a smooth unfold.
const layouts:DicePoint[][] = [
  [[16,-30],[16,-120],[16+triangleWidth,-75]],
  [[16,-5],[16+triangleWidth,-50],[16+triangleWidth,40]],
  [[16,3],[16+triangleWidth,48],[16,93]],
  [[-4,24],[-4,114],[-4-triangleWidth,69]],
  [[-16,5],[-16-triangleWidth,50],[-16-triangleWidth,-40]],
  [[-4,-2],[-4-triangleWidth,-47],[-4,-92]],
];
export const diceSectors = diceCorners.map((corner,index)=>{
  const next = diceCorners[(index+1)%diceCorners.length];
  const original:DicePoint[] = [[0,0],corner,next];
  const target = layouts[index];
  return {
    original,target,points:pointList(target),
    x:target.reduce((sum,point)=>sum+point[0],0)/3,
    y:target.reduce((sum,point)=>sum+point[1],0)/3,
  };
});
export const cubeFaces = [
  [[0,0],diceCorners[5],diceCorners[0],diceCorners[1]],
  [[0,0],diceCorners[3],diceCorners[4],diceCorners[5]],
  [[0,0],diceCorners[1],diceCorners[2],diceCorners[3]],
] as DicePoint[][];
