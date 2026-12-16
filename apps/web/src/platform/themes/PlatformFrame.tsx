import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Dices, Github, Moon, Sun } from "lucide-react";
import { usePlatformTheme } from "../theme";
import { ThemePicker } from "./ThemePicker";
import mark from "../../assets/agency-os-mark.svg";
import "./platform-home.css";
export const repo = "https://github.com/Slintchen/AgencyOS";
export function PlatformFrame({
  children,
  account = false,
}: {
  children: ReactNode;
  account?: boolean;
}) {
  const { isDark, toggleTheme } = usePlatformTheme();
  return (
    <div className={"os-home" + (isDark ? " night" : "") + (account ? " os-account" : "")}>
      <header>
        <Link to="/" className="os-brand">
          <img src={mark} alt="" />
          AgencyOS
        </Link>
        <nav>
          {account ? <Link to="/">返回首页</Link> : <a href="#tools">平台功能</a>}
          <a href={repo} target="_blank" rel="noreferrer">
            <Github size={18} /> GitHub
          </a>
          <ThemePicker />
          <button
            className="os-switch"
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? "切换日间模式" : "切换夜间模式"}
          >
            {isDark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </nav>
      </header>
      {children}
      <footer>
        <span>AgencyOS · AGPL-3.0-or-later</span>
        <Link to="/about">关于与署名</Link>
        <a href={repo} target="_blank" rel="noreferrer">
          GitHub 仓库 ↗
        </a>
      </footer>
    </div>
  );
}
export function TabletopIllustration() {
  return (
    <div className="os-board" aria-hidden="true">
      <div className="os-sheet">
        <span>01 / INVESTIGATION</span>
        <b>旧旅馆</b>
        <i />
        <i />
        <i />
      </div>
      <div className="os-map">
        <span>02 / MAP</span>
        <svg viewBox="0 0 300 226" fill="none">
          <path d="M18 30H277V200H177V121H120V200H18Z" stroke="currentColor" strokeWidth="8" />
          <path
            d="M121 28V75M176 28V75M18 121H67M234 121H277"
            stroke="currentColor"
            strokeWidth="8"
          />
          <path d="M72 170V95H220V62" stroke="#f58c42" strokeWidth="4" strokeDasharray="7 6" />
          <circle cx="72" cy="170" r="13" fill="#f58c42" stroke="#fff" strokeWidth="4" />
          <circle cx="220" cy="62" r="13" fill="#4878ee" stroke="#fff" strokeWidth="4" />
        </svg>
      </div>
      <div className="os-die">
        <Dices size={54} />
      </div>
    </div>
  );
}
