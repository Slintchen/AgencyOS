import { type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Moon, Sun } from "lucide-react";
import { usePlatformTheme } from "../theme";
import { ThemePicker } from "./ThemePicker";
import logo from "../../assets/run/logo.webp";
import "./platform-home.css";
export const repo = "https://github.com/Slintchen/AgencyOS";
export function PlatformFrame({
  children,
  page = "home",
}: {
  children: ReactNode;
  page?: "home" | "account" | "about";
}) {
  const { isDark, toggleTheme } = usePlatformTheme();
  return (
    <div className={"os-home" + (isDark ? " night" : "") + (page === "home" ? "" : ` os-${page}`)}>
      <header>
        <Link to="/" className="os-brand" aria-label="AgencyOS 首页">
          <img src={logo} alt="" width="60" height="53" />
          <span>
            AgencyOS<small>开源跑团平台</small>
          </span>
        </Link>
        <nav aria-label="平台导航">
          {page === "home" ? <a href="#tools">平台功能</a> : <Link to="/">返回平台首页</Link>}
          <a href={repo} target="_blank" rel="noreferrer">
            GitHub <ArrowUpRight size={17} />
          </a>
          <ThemePicker />
          <button
            className="os-switch"
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? "切换日间模式" : "切换夜间模式"}
          >
            {isDark ? <Sun size={19} /> : <Moon size={19} />}
          </button>
        </nav>
      </header>
      {children}
      <footer>
        <span>AgencyOS · AGPL-3.0-or-later</span>
        {page === "about" ? <Link to="/">返回平台首页</Link> : <Link to="/about">关于与署名</Link>}
        <a href={repo} target="_blank" rel="noreferrer">
          GitHub 仓库 ↗
        </a>
      </footer>
    </div>
  );
}

// The opening shot of 按下运行: a twenty-sided die comes to rest on its bottom edge.
export function RunDie() {
  return (
    <svg className="os-die" viewBox="-104 -91 208 182" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeLinejoin="round">
        <path strokeWidth="4" d="M100 0 50 86.6H-50L-100 0 -50 -86.6H50Z" />
        <path
          strokeWidth="2"
          d="M-100 0 -30.9 -53.52 -50 -86.6 M-30.9 -53.52 50 -86.6 61.8 0 100 0 M61.8 0 50 86.6 -30.9 53.52 -50 86.6 M-30.9 53.52 -100 0"
        />
        <path strokeWidth="2" fill="var(--os-red)" d="M-30.9 -53.52 61.8 0 -30.9 53.52Z" />
      </g>
    </svg>
  );
}
