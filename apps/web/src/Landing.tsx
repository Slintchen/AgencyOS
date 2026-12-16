import type { Site } from "./Company";
import { type CSSProperties, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowRight, ArrowUpRight, Menu, ShieldCheck, X } from "lucide-react";
import { AgencyCover } from "./agency/AgencyCover";
import { AgencyIcon } from "./agency/AgencyIcon";
import { LegalNotice } from "./agency/LegalNotice";
import { useAuth } from "./Auth";
import { ThemePicker } from "./platform/themes/ThemePicker";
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
export function Landing({
  office,
}: { office?: { name: string; site: Site; start: () => void } } = {}) {
  const [menu, setMenu] = useState(false);
  const { user, loading } = useAuth();
  return (
    <div
      className="corporate-site"
      style={office ? ({ "--red": office.site.accent } as CSSProperties) : undefined}
    >
      <div className="utility-bar">
        <span>{office ? `三角机构 · ${office.name}` : "一家致力于公共利益的私人公司"}</span>
        <span>
          <i className="status-light" />
          现实运行正常 <span className="utility-divider">|</span> AgencyOS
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
          {!loading && !user && (
            <>
              <Link to="/login" onClick={() => setMenu(false)}>
                员工登录 <ArrowUpRight size={14} />
              </Link>
              <Link to="/login/gm" onClick={() => setMenu(false)}>
                管理员登录 <ShieldCheck size={14} />
              </Link>
            </>
          )}
        </nav>
        {office ? (
          <button className="button nav-apply" onClick={office.start}>
            进入员工工作台 <ArrowUpRight size={17} />
          </button>
        ) : (
          <Link className="button nav-apply" to={user ? "/workspace" : "/register"}>
            {user ? "模块大厅" : "加入平台"}
            <ArrowUpRight size={17} />
          </Link>
        )}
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
          <div className="hero-cover">
            {office?.site.cover ? <img src={office.site.cover} alt="公司封面" /> : <AgencyCover />}
            <h1>
              {office ? (
                office.site.headline
              ) : (
                <>
                  稳定现实。
                  <br />
                  成就未来。
                </>
              )}
            </h1>
          </div>
          <div className="hero-copy">
            <span className="heading-block">欢迎来到您的未来</span>
            <p className="hero-intro">
              {office ? (
                office.site.intro
              ) : (
                <>
                  您所熟悉的世界，
                  <br />
                  值得一份不平凡的努力。
                </>
              )}
            </p>
            <p className="hero-body">
              {office?.site.description ??
                "从您每天经过的街角，到尚未发现的无限可能。三角机构始终在场，让明天如期而至。"}
            </p>
            <div className="hero-actions">
              {office ? (
                <button className="button primary" onClick={office.start}>
                  进入工作台 <ArrowUpRight size={20} />
                </button>
              ) : (
                <Link className="button primary" to="/register">
                  开启您的职业生涯 <ArrowUpRight size={20} />
                </Link>
              )}
              <a className="text-link" href="#about">
                了解三角机构 <ArrowDown size={16} />
              </a>
            </div>
            <p className="hero-footnote">*您的未来，已被妥善安排。</p>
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
            <span className="heading-block ink">关于三角机构</span>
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
                {office?.site.about ??
                  "世界偶尔会出现一些难以解释的事。三角机构致力于理解、研究并妥善收容这些异常现象，保护我们共同依赖的现实。"}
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
              <h3>
                <AgencyIcon name="lock" size={26} />
                保护现实
              </h3>
              <p>确保每一个普通的明天，都能保持普通。</p>
            </article>
            <article>
              <h3>
                <AgencyIcon name="briefcase" size={26} />
                收容异常
              </h3>
              <p>以专业的理解和研究，创造更可控的可能。</p>
            </article>
            <article>
              <h3>
                <AgencyIcon name="commendation" size={26} />
                成就员工
              </h3>
              <p>让每一份独特的才能，找到最合适的位置。</p>
            </article>
          </div>
        </section>
        <section className="careers-section" id="departments">
          <div className="section-wrap">
            <div className="section-index">
              <span className="heading-block ink">每一种才能，都有用武之地</span>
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
                <Link to={office ? "/ta/branches" : "/register"} className="text-link">
                  查看您的职业可能 <ArrowUpRight size={19} />
                </Link>
              </div>
            </div>
            <div className="department-grid">
              {departments.map(([en, zh, slogan, description]) => (
                <article className="department" key={en}>
                  <header>
                    <h3>{zh}</h3>
                    <small>{en}</small>
                  </header>
                  <div>
                    <p>{slogan}</p>
                    <div className="department-detail">{description}</div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>
        {!office && (
          <>
            <section className="join-section">
              <div className="join-triangle" aria-hidden="true" />
              <div>
                <span className="eyebrow light">您的下一章，由此开始</span>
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
                <span className="eyebrow">已经是机构的一员？</span>
                <h3>欢迎归岗。</h3>
                <p>您的任务、档案和同事，正在等待您。</p>
              </div>
              <div className="portal-links">
                <Link to="/login">
                  <span>
                    员工服务系统<small>外勤、档案与通讯</small>
                  </span>
                  <ArrowUpRight />
                </Link>
                <Link to="/login/gm">
                  <span>
                    总经理管理系统<small>任务调度与报告审阅</small>
                  </span>
                  <ShieldCheck size={23} />
                </Link>
              </div>
            </section>
          </>
        )}
      </main>
      <footer className="corporate-footer">
        <div className="footer-top">
          <Logo />
          <p>非官方同人跑团平台</p>
          <div className="footer-about-links">
            <Link to="/about">关于平台</Link>
            <a href="#about">返回顶部 ↑</a>
            {!office && <ThemePicker placement="above" />}
          </div>
        </div>
        <LegalNotice />
        <div className="footer-bottom">
          <span>AgencyOS · 员工专用跑团平台</span>
          <span>*请勿进一步追问。</span>
        </div>
      </footer>
    </div>
  );
}
