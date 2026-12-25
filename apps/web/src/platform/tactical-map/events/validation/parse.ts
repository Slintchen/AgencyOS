import { parseBook as readBook } from "../../../../../../../packages/studio-core/mapBook.js";
import type { Book } from "../types";

export { payload } from "../../../../../../../packages/studio-core/mapBook.js";

export function parseBook(raw: unknown): Book {
  return readBook(raw) as Book;
}
