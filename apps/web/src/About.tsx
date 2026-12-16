import { ArrowLeft, ArrowUpRight, BookOpen, Code2, Palette, Type } from "lucide-react";
import { Link } from "react-router-dom";
import { LegalNotice } from "./agency/LegalNotice";
import { FullLogo, Logo } from "./ui";
import { investigationRelease } from "./investigationRelease";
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
            <FullLogo />
          </div>
        </section>
        <section className="site-about-section">
          <div className="site-about-number">美术</div>
          <article>
            <Palette size={28} strokeWidth={1.3} />
            <h2>本站美术设计：亚楠观光团团长</h2>
            <p>
              本站美术设计版权属于<strong>亚楠观光团团长</strong>所有，采用{" "}
              <strong>CC BY-SA 4.0</strong>
              （知识共享 署名—相同方式共享 4.0
              国际）许可。使用时请署名“亚楠观光团团长”、附上许可链接并说明是否作过修改；改编作品须以相同许可发布。
            </p>
            <p>
              三角机构模块使用的官方美术资源来自三角机构官方第三方资源库，权利归 Haunted Table, LLC
              所有，不在上述美术设计之内。
            </p>
            <div className="site-about-links">
              <a href="https://space.bilibili.com/14678542" target="_blank" rel="noreferrer">
                亚楠观光团团长的哔哩哔哩主页 <ArrowUpRight size={17} />
              </a>
              <a
                href="https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hans"
                target="_blank"
                rel="noreferrer"
              >
                CC BY-SA 4.0 许可说明 <ArrowUpRight size={17} />
              </a>
              <a href={investigationRelease} target="_blank" rel="noreferrer">
                调查场景像素素材集 · GitHub Releases <ArrowUpRight size={17} />
              </a>
            </div>
          </article>
        </section>
        <section className="site-about-section">
          <div className="site-about-number">字体</div>
          <article>
            <Type size={28} strokeWidth={1.3} />
            <h2>让每一份档案，清晰可读。</h2>
            <p>
              平台首页与账号页的大标题使用 <strong>Noto Sans SC Black</strong>{" "}
              的网页子集。中文正文使用 <strong>HarmonyOS Sans SC</strong>
              ，由华为提供；英文与数字标题使用 <strong>Poppins</strong>，采用 SIL Open Font License
              1.1。CoC7 界面使用 <strong>Noto Serif SC</strong>、<strong>IM Fell English</strong>
              （SIL Open Font License 1.1）和 <strong>Special Elite</strong>（Apache License
              2.0），已裁切字符并转换为网页格式。本平台随附字体文件与完整许可。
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
              <a href="/fonts/run-sc/OFL.txt" target="_blank" rel="noreferrer">
                Noto Sans SC 许可 <ArrowUpRight size={17} />
              </a>
              <a href="/fonts/noto-serif-sc/OFL.txt" target="_blank" rel="noreferrer">
                Noto Serif SC 许可 <ArrowUpRight size={17} />
              </a>
              <a href="/fonts/im-fell-english/OFL.txt" target="_blank" rel="noreferrer">
                IM Fell English 许可 <ArrowUpRight size={17} />
              </a>
              <a href="/fonts/special-elite/LICENSE.txt" target="_blank" rel="noreferrer">
                Special Elite 许可 <ArrowUpRight size={17} />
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
              本项目原创程序代码采用{" "}
              <strong>GNU Affero General Public License，第三版或后续版本</strong>
              （AGPL-3.0-or-later）。任何人都可以使用、修改、分发，制作自己的分支，也可以用它盈利；分发修改版，或通过网络让他人使用修改版，都必须向这些使用者提供完整源码。
            </p>
            <p>
              附加条款：须保留作者署名与来源链接；修改版须标明与原版不同，不得歪曲来源；不得以
              AgencyOS 官方名义发布或盈利。示例客户端采用 MIT License。
            </p>
            <p>程序按现状提供，不作担保。完整权利、条件与责任范围以许可原文及附加条款为准。</p>
            <div className="site-about-license">
              <span>软件许可</span>
              <b>
                AGPL 3.0<span>or later</span>
              </b>
              <a href="/licenses/AGPL-3.0.txt" target="_blank" rel="noreferrer">
                阅读 AGPL 许可全文 <ArrowUpRight size={18} />
              </a>
            </div>
            <div className="site-about-links">
              <a
                href="https://github.com/Slintchen/triangle-agency-platform"
                target="_blank"
                rel="noreferrer"
              >
                项目源码仓库 <ArrowUpRight size={17} />
              </a>
              <a href="/licenses/AGPL-ADDITIONAL-TERMS.txt" target="_blank" rel="noreferrer">
                附加条款全文 <ArrowUpRight size={17} />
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
              三角机构模块的图标与兼容标识来自三角机构官方第三方资源库，权利归 Haunted Table,
              LLC，不随本项目代码再授权。平台不使用 Triangle Agency 主标识；AgencyOS
              标识由本站美术设计，借用了三角机构的视觉风格，并非官方标识。
            </p>
            <p>
              AGPL 适用于本项目原创程序代码，CC BY-SA 4.0
              适用于本站美术设计。规则书、译文、角色卡参考资料、字体及其他第三方材料仍遵循各自的许可与权利声明，不因上述许可而改变。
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
