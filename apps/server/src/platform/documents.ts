// Stored documents keep MongoDB's `_id`; the public API calls it `id`.
export function publicDoc<T extends { _id: unknown }>(doc: T) {
  const { _id, ...rest } = doc;
  return { id: String(_id), ...rest };
}
