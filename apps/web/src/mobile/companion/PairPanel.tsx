import { memo, useEffect, useRef, useState } from "react";
import { createPair, pairLifetime, parsePair } from "./pair";
import { qrMatrix } from "./qr";
import { labels, type Mode } from "./types";
import "./pair.css";

const PairQR = memo(function PairQR({ value }: { value: string }) {
  const matrix = qrMatrix(value);
  const side = matrix.length + 8;
  const blocks: string[] = [];
  matrix.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) blocks.push(`M${x + 4} ${y + 4}h1v1h-1z`);
    });
  });
  return (
    <svg
      viewBox={`0 0 ${side} ${side}`}
      width={side * 4}
      height={side * 4}
      role="img"
      aria-label="副屏配对二维码"
      shapeRendering="crispEdges"
    >
      <rect width={side} height={side} fill="white" />
      <path d={blocks.join("")} fill="black" />
    </svg>
  );
});

export default function PairPanel({ modes, close }: { modes: Mode[]; close: () => void }) {
  const [choice, choose] = useState(modes[0]);
  const mode = modes.includes(choice) ? choice : modes[0];
  const [revision, refresh] = useState(0);
  const path = location.pathname;
  return (
    <div className="companion-pair">
      <label>
        手机显示
        <select value={mode} onChange={(e) => choose(e.target.value as Mode)}>
          {modes.map((name) => (
            <option key={name} value={name}>
              {labels[name]}
            </option>
          ))}
        </select>
      </label>
      <PairCode key={`${path}:${mode}:${revision}`} path={path} mode={mode} />
      <div className="companion-pair-actions">
        <button type="button" onClick={() => refresh((n) => n + 1)}>
          重新生成
        </button>
        <button type="button" onClick={close}>
          完成
        </button>
      </div>
    </div>
  );
}

function PairCode({ path, mode }: { path: string; mode: Mode }) {
  const [code] = useState(() => createPair(path, mode));
  const [deadline] = useState(() => Math.floor(Date.now() / 1000) + pairLifetime);
  const [remaining, setRemaining] = useState(pairLifetime);
  const [message, setMessage] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!code) return;
    function tick() {
      const seconds = deadline - Math.floor(Date.now() / 1000);
      if (seconds <= 0 || !parsePair(code)) {
        setRemaining(0);
        window.clearInterval(timer);
      } else setRemaining(seconds);
    }
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [code, deadline]);

  async function copy() {
    if (!parsePair(code)) {
      setRemaining(0);
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      setMessage("已复制，请在手机端粘贴。");
    } catch {
      field.current?.focus();
      field.current?.select();
      setMessage("无法自动复制，请手动复制上方已选内容。");
    }
  }

  if (!code) return <p role="alert">无法生成配对码，请检查团桌路径、服务器地址和分公司。</p>;
  if (!remaining) return <p role="status">配对码已失效，请重新生成。</p>;
  return (
    <>
      <p>在手机上登录同一服务器和账号，扫码或在手机首页「连接副屏」中粘贴配对内容。</p>
      <PairQR value={code} />
      <span role="timer">
        剩余 {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}
      </span>
      <textarea
        ref={field}
        aria-label="配对内容"
        readOnly
        spellCheck={false}
        rows={3}
        value={code}
      />
      <button className="companion-pair-copy" type="button" onClick={copy}>
        复制配对内容
      </button>
      {message && <span role="status">{message}</span>}
      <p>
        仅用于打开本桌，不会传递登录信息或授予权限。
        {path.startsWith("/field/") && "手机须先选择同一分公司。"}
      </p>
    </>
  );
}
