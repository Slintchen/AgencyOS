import mark from "./abyss-mark.svg";

/** The mark of the CoC7 module, beside its name or a heading. `size` is its width. */
export function AbyssMark({ size = 24 }: { size?: number }) {
  return (
    <img
      className="abyss-mark"
      src={mark}
      width={size}
      height={Math.round((size * 1376) / 1568)}
      alt=""
    />
  );
}
