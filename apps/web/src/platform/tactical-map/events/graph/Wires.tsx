import { useId } from "react";
import type { Point } from "../../model";
import { height, width, type Card, type Edge, type Port } from "./layout";
import { curve } from "./viewport";

export type Wire = { card: Card; port: Port; point?: Point };
export type Moving = { card: Card; point: Point };

export function Wires({
  edges,
  wire,
  moving,
  active,
}: {
  edges: Edge[];
  wire?: Wire;
  moving?: Moving;
  active?: string;
}) {
  const id = useId();
  const position = (card: Card) => (moving?.card === card ? moving.point : card);
  const start = wire && { x: wire.card.x + width, y: wire.card.y + wire.port.offset };
  return (
    <svg className="ev-wires" aria-hidden="true">
      <defs>
        {["flow", "signal", "active"].map((type) => (
          <marker
            key={type}
            id={`${id}-${type}`}
            className={`ev-wire-${type}`}
            viewBox="0 0 10 10"
            markerWidth="4.5"
            markerHeight="4.5"
            refX={type === "signal" ? 11 : 21}
            refY={5}
            orient="auto"
          >
            <path d="M0 0L10 5L0 10Z" fill="currentColor" />
          </marker>
        ))}
      </defs>
      {edges.map(({ from, to, port }) => {
        const a = position(from),
          b = position(to);
        const offset = !port && from.outputs[0].connected ? 19 : 0;
        const d = curve(
          { x: a.x + width, y: a.y + (port?.offset ?? height / 2) + offset },
          { x: b.x, y: b.y + height / 2 + offset },
        );
        const type = active === to.key ? "active" : port ? "flow" : "signal";
        return (
          <path
            key={`${from.key}:${to.key}`}
            d={d}
            className={`ev-wire-${type}`}
            stroke="currentColor"
            strokeDasharray={port ? undefined : "5 4"}
            markerEnd={`url(#${id}-${type})`}
          />
        );
      })}
      {start && (
        <path
          className="ev-wire-signal"
          d={curve(start, wire?.point ?? { x: start.x + 36, y: start.y })}
          stroke="currentColor"
          strokeDasharray="4 4"
        />
      )}
    </svg>
  );
}
