import { useId } from "react";
import { cellProps } from "../../menu";
import { sheetStride } from "../../model";
import type { Sheet } from "../../sheets";
import { orientation, oriented, rawTile } from "../../transform";
import type { Field } from "../inspector/fields";
import { validPropTile } from "./tiles";

export function PropField({ sheets = [], value, onChange }: Field<number> & { sheets?: Sheet[] }) {
  const name = useId();
  const slot = Math.floor((rawTile(value) - 1) / sheetStride);
  const sheet = slot > 0 && validPropTile(value, sheets) ? sheets[slot] : undefined;
  const first = slot * sheetStride + 1;
  const offset = rawTile(value) - first;
  const custom = sheets.flatMap((s, id) =>
    id > 0 && !s.removed ? [{ name: s.name, tile: id * sheetStride + 1 }] : [],
  );
  const label = (i: number, columns: number) =>
    `第 ${(i % columns) + 1} 列 · 第 ${Math.floor(i / columns) + 1} 行`;
  return (
    <>
      <label className="ei-field">
        摆件
        <select value={sheet ? first : value} onChange={(e) => onChange(Number(e.target.value))}>
          {value !== 0 && !sheet && !cellProps.some(([id]) => id === value) && (
            <option disabled value={value}>
              工程摆件 · {value}
            </option>
          )}
          {cellProps.map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
          {custom.length > 0 && (
            <optgroup label="工程图集">
              {custom.map(({ name, tile }) => (
                <option key={tile} value={tile}>
                  {name}
                </option>
              ))}
            </optgroup>
          )}
          <option value={0}>移除摆件</option>
        </select>
      </label>
      {sheet && (
        <>
          <p>选择一格摆件 · {label(offset, sheet.columns)}</p>
          <div className="ev-action-atlas" key={slot}>
            <div
              role="radiogroup"
              aria-label={`摆件图集 · ${sheet.name}`}
              style={{
                gridTemplateColumns: `repeat(${sheet.columns}, 36px)`,
                backgroundImage: `url("${sheet.url}")`,
              }}
            >
              {Array.from({ length: Math.min(sheetStride, sheet.rows * sheet.columns) }, (_, i) => (
                <input
                  type="radio"
                  key={i}
                  name={name}
                  title={label(i, sheet.columns)}
                  aria-label={label(i, sheet.columns)}
                  checked={i === offset}
                  onChange={() => onChange(oriented(first + i, orientation(value)))}
                />
              ))}
            </div>
          </div>
        </>
      )}
    </>
  );
}
