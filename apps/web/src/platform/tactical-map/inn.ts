import { at, emptyScene, type Pawn } from "./model";

export const names = [
  "橡木地板",
  "胡桃木",
  "石砖",
  "石板路",
  "草地",
  "野花",
  "池水",
  "土路",
  "酒红地毯",
  "靛蓝地毯",
  "木墙",
  "窗户",
  "壁旗",
  "砌石墙",
  "楼梯",
  "书架",
  "壁炉",
  "吧台",
  "木桶",
  "宝箱",
  "盆栽",
  "床头",
  "床尾",
  "床头灯",
  "矮柜",
  "长桌左",
  "长桌中",
  "长桌右",
  "木椅",
  "靠椅",
  "冷杉",
  "灌木",
  "阔叶树",
  "木栅栏",
  "路灯",
  "餐台",
  "账台",
  "木箱",
  "木门",
  "壁灯",
  "地毯左上",
  "地毯上",
  "地毯右上",
  "地毯左",
  "地毯中心",
  "地毯右",
  "地毯左下",
  "地毯下",
  "地毯右下",
  "风景画",
];

export const colors = ["#64ffd9", "#7cc4ff", "#ff937b", "#d7a6ff"];
export function pawn(id: string, name: string, portrait: number, x: number, y: number): Pawn {
  return { id, name, portrait, x, y, player: portrait === 0, locked: false, hidden: false };
}

/** Original sample, with a lobby, a reading room, guest room and an outdoor garden. */
export function oldInn() {
  const map = emptyScene("旧旅馆 · 一楼", 25, 14);
  function floor(x: number, y: number, w: number, h: number, tile: number) {
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) map.ground[at(map, { x: i, y: j })] = tile;
  }
  function row(x: number, y: number, ...items: number[]) {
    items.forEach((tile, n) => {
      if (!tile) return;
      const i = at(map, { x: x + n, y });
      map.objects[i] = tile;
      map.blocked[i] = tile === 15 || tile === 39 ? 0 : 1;
    });
  }
  floor(0, 0, 25, 14, 5);
  for (let y = 0; y < 14; y++)
    for (let x = 0; x < 25; x++) {
      if ((x * 3 + y * 7) % 5 === 0) floor(x, y, 1, 1, 6);
      if ((x < 2 || x > 22 || y === 0) && (x + 3 * y) % 5 !== 0)
        row(x, y, [31, 33, 32, 31, 32, 33, 31][(x + 5 * y) % 7]);
    }
  floor(2, 12, 21, 1, 4);
  floor(11, 11, 3, 3, 4);
  row(2, 13, 34, 34, 32, 33, 31, 32, 34, 34, 0, 0, 0, 34, 34, 32, 31, 33, 32, 34, 34);
  row(2, 10, 33);
  row(2, 6, 32);
  row(22, 3, 31);
  row(22, 9, 33);
  row(9, 13, 35, 0, 0, 0, 0, 0, 35);
  floor(3, 1, 19, 11, 1);
  floor(4, 2, 4, 4, 2);
  floor(17, 2, 4, 4, 2);
  floor(4, 7, 4, 4, 3);
  floor(5, 3, 2, 2, 10);
  floor(17, 3, 2, 2, 10);
  for (let y = 4; y <= 10; y++)
    for (let x = 10; x <= 14; x++) {
      const tile = 41 + (x === 10 ? 0 : x === 14 ? 2 : 1) + (y === 4 ? 0 : y === 10 ? 6 : 3);
      floor(x, y, 1, 1, tile === 45 && y !== 7 ? 9 : tile);
    }
  for (let y = 2; y < 11; y++) {
    row(3, y, [4, 8].includes(y) ? 40 : 11);
    row(21, y, [4, 8].includes(y) ? 40 : 11);
    if (y <= 5) {
      row(8, y, y === 4 ? 40 : 11);
      row(16, y, y === 4 ? 40 : 11);
    }
  }
  row(3, 1, 11, 16, 16, 12, 16, 11, 12, 13, 14, 17, 14, 13, 12, 11, 12, 11, 50, 12, 11);
  row(4, 2, 21, 0, 0, 20, 0, 21, 0, 0, 0, 0, 0, 21, 0, 25, 0, 24, 22);
  row(4, 4, 37);
  row(5, 4, 29);
  row(20, 3, 23);
  row(20, 5, 21);
  row(3, 6, 11, 11, 40, 0, 11, 11, 0, 0, 0, 0, 0, 0, 0, 11, 11, 0, 40, 11, 11);
  row(4, 7, 19, 19, 0, 0, 21);
  row(4, 9, 18, 36, 18, 37, 18);
  row(4, 10, 38);
  row(19, 7, 29, 19);
  row(17, 8, 26, 27, 28);
  row(17, 9, 30, 0, 30);
  row(20, 10, 15);
  row(3, 11, 11, 11, 12, 11, 12, 11, 11, 40, 0, 39, 0, 40, 11, 11, 12, 11, 12, 11, 11);
  map.pawns = [
    pawn("1", "林恩", 0, 12, 8),
    pawn("2", "米娅", 1, 10, 5),
    pawn("3", "旅店老板", 2, 6, 8),
    { ...pawn("4", "神秘旅客", 3, 18, 4), hidden: true },
  ];
  return map;
}
