import { Link } from "react-router-dom";
import { ArrowUpRight, BookOpen, Dices, Github, Map, Moon, Sun, Users } from "lucide-react";
import { useAuth } from "../../Auth";
import { usePlatformTheme } from "../theme";
import { ThemePicker } from "./ThemePicker";
import mark from "../../assets/agency-os-mark.svg";
import "./platform-home.css";
const repo = "https://github.com/Slintchen/AgencyOS";
const tools = [
  [
    Users,
    "按规则开团",
    "选择三角机构、CoC7 或通用团。创建角色卡，邀请伙伴，按各自的规则推进故事。",
  ],
  [
    Dices,
    "在同一张桌上交流",
    "公开掷骰、暗骰和场景频道各有自己的可见范围。通用团还可以接入外部骰娘。",
  ],
  [Map, "把场景铺上桌", "绘制多层地图，摆放棋子，按需开启视野与迷雾。用线索板串起人物和证据。"],
  [
    BookOpen,
    "搭建自己的平台",
    "自己部署服务，管理成员与模块。通过公开 API 和模块 SDK 接入新规则和客户端。",
  ],
] as const;
export default function PlatformHome() {
  const { user, loading } = useAuth();
  const { isDark, toggleTheme } = usePlatformTheme();
  return (
    <div className={"os-home" + (isDark ? " night" : "")}>
      <header>
        <Link to="/" className="os-brand">
          <img src={mark} alt="" />
          AgencyOS
        </Link>
        <nav>
          <a href="#tools">平台功能</a>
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
      <main>
        <section className="os-hero">
          <div>
            <small>AGENCYOS / ONLINE TABLETOP</small>
            <h1>
              围坐一桌，
              <br />
              一起写下故事。
            </h1>
            <p>
              开源、可自部署的线上跑团平台。用熟悉的规则开团，把角色、地图和每一次掷骰留在同一处。
            </p>
            <div className="os-actions">
              {!loading && (
                <>
                  <Link className="os-enter" to={user ? "/workspace" : "/login"}>
                    {user ? "进入模块大厅" : "登录平台"} <ArrowUpRight size={18} />
                  </Link>
                  {!user && <Link to="/register">注册账号</Link>}
                </>
              )}
              <a target="_blank" rel="noreferrer" href={`${repo}/blob/main/README.zh-CN.md`}>
                部署指南 ↗
              </a>
            </div>
          </div>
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
                <path
                  d="M18 30H277V200H177V121H120V200H18Z"
                  stroke="currentColor"
                  strokeWidth="8"
                />
                <path
                  d="M121 28V75M176 28V75M18 121H67M234 121H277"
                  stroke="currentColor"
                  strokeWidth="8"
                />
                <path
                  d="M72 170V95H220V62"
                  stroke="#f58c42"
                  strokeWidth="4"
                  strokeDasharray="7 6"
                />
                <circle cx="72" cy="170" r="13" fill="#f58c42" stroke="#fff" strokeWidth="4" />
                <circle cx="220" cy="62" r="13" fill="#4878ee" stroke="#fff" strokeWidth="4" />
              </svg>
            </div>
            <div className="os-die">
              <Dices size={54} />
            </div>
          </div>
        </section>
        <section id="tools">
          <small>TABLE TOOLS / 平台功能</small>
          <div className="os-tools">
            {tools.map(([Icon, title, body]) => (
              <article key={title}>
                <Icon size={26} />
                <h2>{title}</h2>
                <p>{body}</p>
              </article>
            ))}
          </div>
        </section>
      </main>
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
