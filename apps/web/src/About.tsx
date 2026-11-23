import { ArrowLeft, ArrowUpRight, BookOpen, Code2, Type } from "lucide-react";
import { Link } from "react-router-dom";
import { AgencyIcon } from "./agency/AgencyIcon";
import { LegalNotice } from "./agency/LegalNotice";
import { Logo } from "./ui";
import "./about.css";

export function About() {
  return (
    <div className="corporate-site site-about">
      <div className="utility-bar">
        <span>信息公开 · 项目说明</span>
        <span>AgencyOS</span>
      </div>
      <header className="corporate-nav">
        <Link to="/" aria-label="三角机构首页">
          <Logo />
        </Link>
        <Link className="text-link" to="/">
          <ArrowLeft size={16} />
          返回机构首页
        </Link>
      </header>
      <main className="site-about-main">
        <section className="site-about-hero">
          <span className="eyebrow">
            <span className="tiny-triangle" /> 信息公开
          </span>
          <h1>
            关于这个平台
            <span>
              为每一场不平凡的故事，
              <br />
              留下一份可靠的记录。
            </span>
          </h1>
          <p>
            AgencyOS
            是非官方同人跑团平台，为《三角机构》的特工与总经理提供任务、档案与外勤协作空间，并设有独立的《克苏鲁的呼唤》第七版「直面深渊」模式。
          </p>
          <div className="site-about-seal" aria-hidden="true">
            <AgencyIcon name="manual" size={64} />
          </div>
        </section>
        <section className="site-about-section">
          <div className="site-about-number">字体</div>
          <article>
            <Type size={28} strokeWidth={1.3} />
            <h2>让每一份档案，清晰可读。</h2>
            <p>
              本站中文使用 <strong>HarmonyOS Sans SC</strong>，由华为提供；英文与数字标题使用{" "}
              <strong>Poppins</strong>，采用 SIL Open Font License
              1.1。本平台随附原始字体文件与完整许可。
            </p>
            <p className="site-about-credit">
              Copyright 2021 Huawei Device Co., Ltd.
              <br />
              HarmonyOS Sans Fonts License Agreement
            </p>
            <div className="site-about-links">
              <a href="/fonts/harmonyos-sans/LICENSE.txt" target="_blank" rel="noreferrer">
                HarmonyOS Sans 许可 <ArrowUpRight size={17} />
              </a>
              <a href="/fonts/poppins/OFL.txt" target="_blank" rel="noreferrer">
                Poppins 许可 <ArrowUpRight size={17} />
              </a>
              <a
                href="https://developer.huawei.com/consumer/cn/design/resource-V1"
                target="_blank"
                rel="noreferrer"
              >
                华为官方字体资源 <ArrowUpRight size={17} />
              </a>
            </div>
            <div className="site-about-type-sample" aria-label="字体展示">
              稳定现实，记录未知。<small>HarmonyOS Sans SC · 0123456789</small>
            </div>
          </article>
        </section>
        <section className="site-about-section">
          <div className="site-about-number">开源</div>
          <article>
            <Code2 size={28} strokeWidth={1.3} />
            <h2>代码共享，故事由你书写。</h2>
            <p>
              本项目原创程序代码采用 <strong>GNU General Public License，第三版或后续版本</strong>
              （GPL-3.0-or-later）。你可以依照协议使用、研究、修改与分发程序；分发时须遵循保留许可、提供相应源码等要求。
            </p>
            <p>程序按现状提供，不作担保。完整权利、条件与责任范围以 GPL 许可原文为准。</p>
            <div className="site-about-license">
              <span>软件许可</span>
              <b>
                GPL 3.0<span>or later</span>
              </b>
              <a href="/licenses/GPL-3.0.txt" target="_blank" rel="noreferrer">
                阅读 GPL 许可全文 <ArrowUpRight size={18} />
              </a>
            </div>
            <div className="site-about-links">
              <a href="https://www.gnu.org/licenses/gpl-3.0.html" target="_blank" rel="noreferrer">
                GNU 官方许可说明 <ArrowUpRight size={17} />
              </a>
              <a
                href="https://github.com/Slintchen/triangle-agency-platform"
                target="_blank"
                rel="noreferrer"
              >
                项目代码仓库 <ArrowUpRight size={17} />
              </a>
            </div>
          </article>
        </section>
        <section className="site-about-section site-about-rights">
          <div className="site-about-number">原作与授权</div>
          <article>
            <BookOpen size={28} strokeWidth={1.3} />
            <h2>每一个故事，都有它的创作者。</h2>
            <p>
              《三角机构》原作属于 Haunted Table 及相关权利人；《克苏鲁的呼唤》属于 Chaosium
              及相关权利人。本平台与原作出版方没有官方隶属关系。
            </p>
            <LegalNotice />
            <p>
              三角机构模块的图标与兼容标识来自官方授权素材包，权利归 Haunted Table,
              LLC，不随本项目代码再授权。平台不使用 Triangle Agency 主标识。
            </p>
            <p>
              GPL
              适用于本项目原创程序代码。规则书、译文、角色卡参考资料、字体及其他第三方材料仍遵循各自的许可与权利声明，不因本平台的代码许可而改变。
            </p>
          </article>
        </section>
      </main>
      <footer className="corporate-footer">
        <div className="footer-top">
          <Logo />
          <p>非官方同人跑团平台</p>
          <Link to="/">返回机构首页 ↑</Link>
        </div>
        <div className="footer-bottom">
          <span>AgencyOS · 非官方同人跑团平台</span>
          <span>关于平台 · 字体与开源许可</span>
        </div>
      </footer>
    </div>
  );
}
