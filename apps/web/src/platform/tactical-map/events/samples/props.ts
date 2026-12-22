import { sheetStride } from "../../model";
import type { Sheet } from "../../sheets";

// Slot 1 follows the editor's built-in inn. Keep both event props in the project
// file: the prototype's `drop` sprite and the official victorian-study-cutscene
// example's makeBloodPoolPng() tile, side by side at 32 px per cell.
export const chandelier = sheetStride + 1;
export const blood = sheetStride + 2;
export function eventSheets(): Sheet[] {
  return [
    {
      name: "吊灯与血迹_A",
      category: "事件示例",
      url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAYAAACinX6EAAABqElEQVR4nO2YsUoEMRCG09mIxSkWhzaCD6DgIwgWtvcU+jKChU9h4YsINmJ5YH1cY70yxch/c5NNsplcjOaH4dhsOPJ/mZ3MrnNdXV1dXV1df11PR/Nl7TUU0cvJ2RvF2Bwyz7G7lRUUm36czVcUIQCutQzwLRZNY8RkQTPypSubv9+ffWFoWcBAioI5PD4fPp8XA/1SWP53rHkNghaWa/tRSQBSaP795nZJ4YOgPR7OohBKk3R9d321BcAaCO6+ZjwmK1wOADbEu43jMgN4TM61AjAWvqzgxyAZAJqiGNavWwB4DOfSGM7NyYhY87FZkKTaAPDImwoAsyDJuDQn0x1THVNePgIakGYASMNU8CjQ9MfF5cY1z8HiOLUmVAOAIDRTCAIB4D2+n1MIYwDII8/M/G8AEILgO/ezi58GwZfm0nCJxsjX/4cia+dlZceaIIHIQijhWQCRELDNNe/+xhofvC8zIHRsTtXYm6EGAHe+eQAhA6HvAln9v9b7y2NNnv8l3glCiy/+LQB3XKsPOG9Xb4fVtHdw+pAStddrrn8NINV8h9CI+W8oE654431CmwAAAABJRU5ErkJggg==",
      size: 32,
      columns: 2,
      rows: 1,
    },
  ];
}
