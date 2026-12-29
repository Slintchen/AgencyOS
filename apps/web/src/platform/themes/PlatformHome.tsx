import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Layers } from "lucide-react";
import { useAuth } from "../../Auth";
import { PlatformFrame, repo } from "./PlatformFrame";
import ground from "../../assets/run/ground.webp";
import rugs from "../../assets/run/rugs.webp";
import objects from "../../assets/run/objects.webp";
import props from "../../assets/run/props.webp";
import blocked from "../../assets/run/blocked.webp";
import lights from "../../assets/run/lights.webp";
import pawns from "../../assets/run/pawns.webp";
import fog from "../../assets/run/fog.webp";

const layers = [
  [ground, "地面"],
  [rugs, "铺饰"],
  [objects, "物件"],
  [props, "摆件"],
  [blocked, "阻挡"],
  [lights, "光源"],
  [pawns, "棋子"],
  [fog, "迷雾"],
] as const;
// Coordinates and spacing are in the film's projected canvas units. The WebPs only
// contain the artwork. SVG keeps the construction lines crisp at any viewport size.
const corners = [
  [330, 51],
  [1155, 295],
  [830, 489],
  [5, 245],
];
const gap = 74;
function LayerStack() {
  const [expanded, setExpanded] = useState(true);
  return (
    <button
      type="button"
      className="os-stack"
      aria-expanded={expanded}
      aria-label={expanded ? "合拢旧旅馆地图图层" : "拆开旧旅馆地图图层"}
      onClick={() => setExpanded(!expanded)}
    >
      <svg viewBox="-207 0 1574 1058" aria-hidden="true" fill="none">
        <g className="os-posts" stroke="currentColor" strokeWidth={2} opacity=".4">
          {corners.map(([x, y]) => (
            <path key={x} d={`M${x} ${y}v${gap * 7}`} />
          ))}
        </g>
        {layers.map(([src, label], i) => {
          const left = i % 2 === 1;
          const [x, y] = corners[left ? 3 : 1];
          const offset = (7 - i) * gap;
          return (
            <g
              key={label}
              className="os-layer"
              style={{ "--lift": `${offset}px`, "--beat": `${i * 65}ms` } as CSSProperties}
            >
              <image
                href={src}
                width={1160}
                height={540}
                className={i === 4 || i === 7 ? "os-overlay" : undefined}
              />
              <path
                className={i === 0 ? "os-ground-plane" : "os-plane"}
                d="M330 51 1155 295 830 489 5 245Z"
                stroke="currentColor"
                strokeWidth={i ? 2 : 3}
                opacity={i ? 0.51 : 1}
              />
              <g className="os-leader" transform={`translate(${x} ${y})`}>
                <path d={left ? "M0 0H-51" : "M0 0H51"} stroke="currentColor" strokeWidth={3} />
                <text
                  textAnchor={left ? "end" : "start"}
                  x={left ? -64 : 64}
                  y={22}
                  fill="currentColor"
                >
                  {label}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
      <span>
        <Layers size={17} />
        {expanded ? "合拢图层" : "拆开图层"}
      </span>
    </button>
  );
}
const tools = [
  ["选择规则", "用三角机构、CoC7 或通用团开桌，邀请伙伴带着角色卡入座。"],
  ["交流与掷骰", "队伍分开探索时，各自的场景有独立频道。通用团还可以接入外部骰娘。"],
  ["绘制沙盘", "铺设地形，摆放棋子，让视野随移动展开。用线索板串起人物和证据。"],
  ["扩展平台", "在自己的服务器上部署 AgencyOS，用模块 SDK 编写规则，用公开 API 接入客户端。"],
] as const;
export default function PlatformHome() {
  const { user, loading } = useAuth();
  return (
    <PlatformFrame>
      <main>
        <section className="os-hero">
          <div className="os-copy">
            <h1>
              <span>按下运行，</span>
              <span>开始跑团。</span>
            </h1>
            <p>
              和伙伴在浏览器里开团。
              <br />
              从创建角色到探索地图，一张桌就够了。
            </p>
            <div className="os-actions">
              {!loading && (
                <>
                  <Link className="os-enter" to={user ? "/workspace" : "/login"}>
                    {user ? "进入模块大厅" : "登录平台"}
                  </Link>
                  <Link className="mobile-entry" to="/mobile">
                    手机版
                  </Link>
                  {!user && (
                    <Link to="/register">
                      注册账号 <ArrowUpRight size={18} />
                    </Link>
                  )}
                </>
              )}
            </div>
          </div>
          <LayerStack />
        </section>
        <section id="tools" aria-labelledby="tools-title">
          <div className="os-tools-head">
            <h2 id="tools-title">平台功能</h2>
            <a target="_blank" rel="noreferrer" href={`${repo}/blob/main/README.zh-CN.md`}>
              自行部署 <ArrowUpRight size={17} />
            </a>
          </div>
          <div className="os-tools">
            {tools.map(([title, body], i) => (
              <article key={title}>
                <h3>
                  <span>0{i + 1}</span>
                  {title}
                </h3>
                <p>{body}</p>
              </article>
            ))}
          </div>
        </section>
      </main>
    </PlatformFrame>
  );
}
