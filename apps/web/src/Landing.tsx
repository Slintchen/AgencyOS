import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowRight, ArrowUpRight, Menu, ShieldCheck, X } from "lucide-react";
import { useAuth } from "./Auth";
import { Logo } from "./ui";
const departments = [
  ["PR", "公关", "让世界相信，一切如常。", "维护声誉，管理叙事，把每一次危机变成更好的明天。"],
  ["R&D", "研发", "重新定义“可能”。", "以洞察力与创造力，探索现实的无限潜能。"],
  ["BARISTA", "咖啡师", "为每一份努力注入动力。", "优质咖啡、专业服务，以及恰到好处的热情。"],
  ["CEO", "首席执行官", "方向明确，未来可期。", "选择路线，作出决定，带领团队持续前进。"],
  ["INTERN", "实习生", "每一件小事，都至关重要。", "在实践中学习，让您的付出成为团队的基石。"],
  [
    "GRAVEDIGGER",
    "掘墓人",
    "妥善处理每一个遗留问题。",
    "深入他人看不到的地方，让复杂的事情归于平静。",
  ],
  ["RECEPTION", "前台接待", "秩序，从入口开始。", "管理通行、确认身份，为机构守好每一道门。"],
  ["HOTLINE", "热线客服", "您的来电，对我们很重要。", "专注倾听，为每一种处境找到正确的连接。"],
  ["CLOWN", "小丑", "让所有人保持微笑。", "以出色的演出和积极态度，让世界更轻松一点。"],
];
function CorporateArt() {
  return (
    <svg
      className="corporate-art"
      viewBox="0 0 620 660"
      role="img"
      aria-label="红色三角形构成的机构大楼与几何空间"
    >
      <defs>
        <pattern id="grid" width="31" height="31" patternUnits="userSpaceOnUse">
          <path d="M31 0H0V31" fill="none" stroke="#d4cfc3" strokeWidth=".5" />
        </pattern>
        <pattern id="office" width="22" height="22" patternUnits="userSpaceOnUse">
          <rect width="22" height="22" fill="#eee8db" />
          <rect x="4" y="4" width="7" height="11" fill="#c8c2b5" />
        </pattern>
      </defs>
      <rect width="620" height="660" fill="#e9e3d7" />
      <rect width="620" height="660" fill="url(#grid)" />
      <path d="M-50 635 310 0 670 635Z" fill="#c71e2c" />
      <path d="M50 635 310 173 570 635Z" fill="#8a1521" />
      <path d="M135 635 310 326 485 635Z" fill="#f5f0e5" />
      <path d="M0 635H620V660H0Z" fill="#1f211f" />
      <path d="M81 660V445H172V660M448 660V445H539V660" fill="url(#office)" />
      <path d="M205 660V530H415V660" fill="#252723" />
      <path d="M235 660V558H385V660" fill="#f5f0e5" />
      <path d="M262 660V585H358V660" fill="#c71e2c" />
      <path d="M288 660V611H332V660" fill="#e9e3d7" />
      <g stroke="#33352e" strokeWidth="2">
        <path d="M29 638V621m0 8-4 8m4-8 4 8" />
        <circle cx="29" cy="617" r="3" fill="#33352e" />
        <path d="M593 638V621m0 8-4 8m4-8 4 8" />
        <circle cx="593" cy="617" r="3" fill="#33352e" />
      </g>
      <path d="M31 31h42m-42 0v42M589 31h-42m42 0v42" stroke="#252723" fill="none" />
      <text x="38" y="100" fontFamily="monospace" fontSize="10" fill="#252723">
        EST. BEFORE YOU.
      </text>
      <text x="580" y="100" textAnchor="end" fontFamily="monospace" fontSize="10" fill="#252723">
        REALITY / 001
      </text>
      <circle cx="310" cy="290" r="49" fill="#eee8db" />
      <path d="m310 263 25 44h-50Z" fill="#c71e2c" />
    </svg>
  );
}
export function Landing() {
  const [menu, setMenu] = useState(false);
  const { user } = useAuth();
  return (
    <div className="corporate-site">
      <div className="utility-bar">
        <span>一家致力于公共利益的私人公司</span>
        <span>
          <i className="status-light" />
          现实运行正常 <span className="utility-divider">|</span> TRIANGLE AGENCY
        </span>
      </div>
      <header className="corporate-nav">
        <Link to="/" aria-label="三角机构首页">
          <Logo />
        </Link>
        <nav className={menu ? "open" : ""}>
          <a href="#about" onClick={() => setMenu(false)}>
            关于机构
          </a>
          <a href="#mission" onClick={() => setMenu(false)}>
            我们的使命
          </a>
          <a href="#departments" onClick={() => setMenu(false)}>
            公司职能
          </a>
          <Link to="/about" onClick={() => setMenu(false)}>
            关于平台
          </Link>
          <Link to="/login">
            员工登录 <ArrowUpRight size={14} />
          </Link>
          <Link to="/login/gm">
            管理员登录 <ShieldCheck size={14} />
          </Link>
        </nav>
        <Link
          className="button nav-apply"
          to={user ? (user.role === "gm" ? "/gm" : "/app") : "/register"}
        >
          {user ? "进入工作区" : "加入三角机构"}
          <ArrowUpRight size={17} />
        </Link>
        <button
          className="icon-button hamburger"
          aria-label="切换导航"
          onClick={() => setMenu(!menu)}
        >
          {menu ? <X /> : <Menu />}
        </button>
      </header>
      <main>
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow">
              <span className="tiny-triangle" /> WELCOME TO YOUR FUTURE
            </span>
            <h1>
              稳定现实。
              <br />
              <em>成就未来。</em>
            </h1>
            <p className="hero-intro">
              您所熟悉的世界，
              <br />
              值得一份不平凡的努力。
            </p>
            <p className="hero-body">
              从您每天经过的街角，到尚未发现的无限可能。
              <br />
              三角机构始终在场，让明天如期而至。
            </p>
            <div className="hero-actions">
              <Link className="button primary" to="/register">
                开启您的职业生涯 <ArrowUpRight size={20} />
              </Link>
              <a className="text-link" href="#about">
                了解三角机构 <ArrowDown size={16} />
              </a>
            </div>
            <div className="hero-footnote">
              <span>01 — 机构人才计划</span>
              <span>您的未来，已被妥善安排。</span>
            </div>
          </div>
          <div className="hero-visual">
            <CorporateArt />
            <div className="visual-caption">
              <span>BUILDING A MORE STABLE TOMORROW.</span>
              <span>▲</span>
            </div>
            <div className="quality-seal">
              <span>机构品质</span>
              <b>100%</b>
              <span>值得信赖*</span>
            </div>
          </div>
        </section>
        <section className="statement-strip">
          <span>全球视野</span>
          <i>▲</i>
          <span>本地关怀</span>
          <i>▲</i>
          <span>持续稳定</span>
          <i>▲</i>
          <span>您的三角机构</span>
        </section>
        <section className="about-section section-wrap" id="about">
          <div className="section-index">
            <span>01 / ABOUT THE AGENCY</span>
            <span>关于三角机构</span>
          </div>
          <div className="about-grid">
            <h2>
              让不可能，
              <br />
              回归日常。
            </h2>
            <div>
              <p className="large-copy">
                我们是一家跨国私人公司，
                <br />
                也是您平凡生活背后，那份不平凡的保障。
              </p>
              <p>
                世界偶尔会出现一些难以解释的事。三角机构致力于理解、研究并妥善收容这些异常现象，保护我们共同依赖的现实。
              </p>
              <p>
                凭借遍布各地的分部、跨越行业的资源，以及始终如一的职业精神，我们让复杂的问题得到专业处理。您只需专注于生活。其余的，交给我们。
              </p>
              <a className="text-link" href="#mission">
                认识我们的工作方式 <ArrowRight size={18} />
              </a>
            </div>
          </div>
          <div className="values" id="mission">
            <article>
              <span className="value-number">01</span>
              <h3>保护现实</h3>
              <p>
                确保每一个普通的明天，
                <br />
                都能保持普通。
              </p>
              <span className="value-tag">REALITY FIRST</span>
            </article>
            <article>
              <span className="value-number">02</span>
              <h3>收容异常</h3>
              <p>
                以专业的理解和研究，
                <br />
                创造更可控的可能。
              </p>
              <span className="value-tag">EXPERTISE IN ACTION</span>
            </article>
            <article>
              <span className="value-number">03</span>
              <h3>成就员工</h3>
              <p>
                让每一份独特的才能，
                <br />
                找到最合适的位置。
              </p>
              <span className="value-tag">PEOPLE WITH PURPOSE</span>
            </article>
          </div>
        </section>
        <section className="careers-section" id="departments">
          <div className="section-wrap">
            <div className="section-index">
              <span>02 / YOUR COMPETENCY</span>
              <span>每一种才能，都有用武之地</span>
            </div>
            <div className="section-heading">
              <h2>
                找到属于您的
                <br />
                三角形。
              </h2>
              <div>
                <p>
                  九种职能。一项共同使命。
                  <br />
                  无论您的专业是什么，我们总有一份工作适合您。
                </p>
                <Link to="/register" className="text-link">
                  查看您的职业可能 <ArrowUpRight size={19} />
                </Link>
              </div>
            </div>
            <div className="department-grid">
              {departments.map(([en, zh, slogan, description], i) => (
                <article className="department" key={en}>
                  <header>
                    <span>{String(i + 1).padStart(2, "0")}</span>
                    <span>▲</span>
                  </header>
                  <small>{en}</small>
                  <h3>{zh}</h3>
                  <p>{slogan}</p>
                  <div className="department-detail">{description}</div>
                </article>
              ))}
            </div>
          </div>
        </section>
        <section className="join-section">
          <div className="join-triangle" aria-hidden="true">
            ▲
          </div>
          <div>
            <span className="eyebrow light">YOUR NEXT CHAPTER STARTS HERE</span>
            <h2>
              打卡上班。
              <br />
              拯救世界。
            </h2>
            <p>欢迎来到您余生的第一份工作。</p>
          </div>
          <Link className="button cream" to="/register">
            办理员工入职 <ArrowUpRight size={21} />
          </Link>
        </section>
        <section className="employee-portal section-wrap">
          <div>
            <span className="eyebrow">ALREADY PART OF THE AGENCY?</span>
            <h3>欢迎归岗。</h3>
            <p>您的任务、档案和同事，正在等待您。</p>
          </div>
          <div className="portal-links">
            <Link to="/login">
              <span>
                员工服务系统<small>PERSONNEL ACCESS</small>
              </span>
              <ArrowUpRight />
            </Link>
            <Link to="/login/gm">
              <span>
                总经理管理系统<small>MANAGEMENT ACCESS</small>
              </span>
              <ShieldCheck size={23} />
            </Link>
          </div>
        </section>
      </main>
      <footer className="corporate-footer">
        <div className="footer-top">
          <Logo />
          <p>
            三角机构
            <br />
            稳定现实，是我们共同的事业。
          </p>
          <div className="footer-about-links">
            <Link to="/about">关于平台</Link>
            <a href="#about">返回顶部 ↑</a>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© TRIANGLE AGENCY · 员工专用跑团平台</span>
          <span>非官方同人项目 · 致敬 Haunted Table 原作</span>
          <span>*请勿进一步追问。</span>
        </div>
      </footer>
    </div>
  );
}
