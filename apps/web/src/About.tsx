import type { ReactNode } from "react";
import { ArrowLeft, ArrowUpRight, Download } from "lucide-react";
import { Link } from "react-router-dom";
import { LegalNotice } from "./agency/LegalNotice";
import { PlatformFrame, repo, RunDie } from "./platform/themes/PlatformFrame";
import characters from "./assets/run/doby.png";
import street from "./assets/run/yanan.png";
import "./about.css";

const releaseTag = "assets-v1.1.0";
const artwork = [
  {
    artist: "亚楠观光团团长",
    profile: "https://space.bilibili.com/14678542",
    role: "平台视觉设计 · 调查场景像素素材集",
    image: street,
    alt: "调查街景中的路灯、长椅、电话亭、老爷车和邮筒",
    description:
      "设计了 AgencyOS 标识和平台美术。四张 48 像素图集收录了医疗与实验室、调查与街景、复古室内和四向车辆。上图选取了部分图块重新排列。",
    license: "CC BY-SA 4.0",
    terms: "https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hans",
    usage: "使用时请署名亚楠观光团团长，附许可链接并注明修改。分享改编作品时请沿用相同许可。",
    file: "AgencyOS-Investigation-Tiles-1.0.0.zip",
    pack: "调查场景素材集",
  },
  {
    artist: "Doby",
    profile: "https://space.bilibili.com/13608679",
    role: "角色美术 · AgencyOS-64px",
    image: characters,
    alt: "使用 AgencyOS-64px 素材组合的六位像素角色",
    description:
      "改良了角色生成器的 Q 版素体，重绘了配饰。素材包包含六套发型、六套服饰、四件配饰及分区调色蒙版。",
    license: "CC0 1.0",
    terms: "https://creativecommons.org/publicdomain/zero/1.0/",
    usage: "这套角色素材可自由使用、修改和再分发。欢迎用它制作自己的沙盘棋子。",
    file: "AgencyOS-64px.zip",
    pack: "AgencyOS-64px",
  },
] as const;
const fonts = [
  ["HarmonyOS Sans SC", "设备字体", "harmonyos-sans/LICENSE.txt"],
  ["Noto Sans SC Black", "平台标题", "run-sc/OFL.txt"],
  ["Poppins", "英文与数字", "poppins/OFL.txt"],
  ["Noto Serif SC", "CoC7 中文", "noto-serif-sc/OFL.txt"],
  ["IM Fell English", "CoC7 英文", "im-fell-english/OFL.txt"],
  ["Special Elite", "CoC7 打字机字样", "special-elite/LICENSE.txt"],
] as const;
function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
      <ArrowUpRight size={16} aria-hidden="true" />
    </a>
  );
}
function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="credits-section">
      <div className="os-tools-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function About() {
  return (
    <PlatformFrame page="about">
      <main className="credits">
        <Link className="credits-back" to="/">
          <ArrowLeft size={16} />
          返回平台首页
        </Link>
        <section className="credits-intro">
          <div>
            <h1>关于 AgencyOS</h1>
            <p>
              AgencyOS 是由 Slintchen
              发起的开源跑团平台。你可以在浏览器里开桌、建卡、掷骰和绘制沙盘，也可以自行部署服务，接入自己的规则模块。
            </p>
            <p>
              平台内置《三角机构》和
              CoC7「直面深渊」。通用团既能直接开团，也为模块开发者提供了完整示例。
            </p>
          </div>
          <RunDie />
        </section>
        <Section
          title="美术与素材"
          action={<External href={`${repo}/releases/tag/${releaseTag}`}>素材合集 v1.1.0</External>}
        >
          <div className="credits-art">
            {artwork.map((art) => (
              <article key={art.artist}>
                <div className="credits-art-row">
                  <h3>{art.artist}</h3>
                  <External href={art.profile}>{art.artist} 的哔哩哔哩主页</External>
                </div>
                <strong>{art.role}</strong>
                <img src={art.image} alt={art.alt} width={384} height={64} />
                <p>{art.description}</p>
                <div className="credits-art-row">
                  <a
                    className="credits-download"
                    href={`${repo}/releases/download/${releaseTag}/${art.file}`}
                  >
                    <Download size={17} aria-hidden="true" />
                    下载 {art.pack} · ZIP
                  </a>
                  <External href={art.terms}>{art.license}</External>
                </div>
                <p className="credits-note">{art.usage}</p>
              </article>
            ))}
          </div>
        </Section>
        <Section
          title="字体"
          action={
            <External href="https://developer.huawei.com/consumer/cn/design/resource-V1">
              华为官方字体资源
            </External>
          }
        >
          <div className="credits-columns">
            <div>
              <p>
                中文正文优先使用设备上的 HarmonyOS Sans SC，未安装时使用系统字体。标题使用 Noto Sans
                SC Black 的网页子集，英文和数字使用 Poppins 拉丁字母子集。
              </p>
              <p>
                Special Elite 采用 Apache License 2.0。Noto Sans SC、Poppins、Noto Serif SC 和 IM
                Fell English 采用 SIL Open Font License 1.1。
              </p>
              <p className="credits-note">
                Copyright 2021 Huawei Device Co., Ltd.
                <br />
                HarmonyOS Sans Fonts License Agreement
              </p>
            </div>
            <ul className="credits-fonts">
              {fonts.map(([name, use, path]) => (
                <li key={name}>
                  <span>{use}</span>
                  <External href={"/fonts/" + path}>{name} 许可</External>
                </li>
              ))}
            </ul>
          </div>
        </Section>
        <Section title="开源许可" action={<External href={repo}>项目源码仓库</External>}>
          <div className="credits-columns">
            <div>
              <h3>AGPL-3.0-or-later</h3>
              <p>
                平台原创代码采用 GNU Affero General Public License
                第三版或后续版本。你可以使用、修改、分发和商用。分发修改版或通过网络向他人提供修改版时，须向使用者提供完整源码。
              </p>
              <div className="credits-links">
                <External href="/licenses/AGPL-3.0.txt">软件许可全文</External>
                <External href="/licenses/AGPL-ADDITIONAL-TERMS.txt">附加条款</External>
              </div>
            </div>
            <div>
              <h3>署名与来源</h3>
              <p>
                请保留作者署名及来源链接，明确标注修改版与原版的区别，不得歪曲来源或以 AgencyOS
                官方名义发布、盈利。程序按现状提供，不作担保。完整条件以许可原文及附加条款为准。
              </p>
              <div className="credits-links">
                <External href={`${repo}/blob/main/examples/LICENSE`}>示例客户端 · MIT</External>
                <External href={`${repo}/blob/main/SOFTWARE_LICENSE.md`}>
                  软件与素材许可范围
                </External>
              </div>
            </div>
          </div>
        </Section>
        <Section title="原作与授权">
          <div className="credits-columns">
            <div>
              <p>
                《三角机构》属于 Haunted Table 及相关权利人，《克苏鲁的呼唤》属于 Chaosium
                及相关权利人。AgencyOS 与原作出版方没有官方隶属关系。
              </p>
              <p>
                三角机构模块的官方图标和兼容标识来自官方第三方资源库，权利归 Haunted Table,
                LLC。规则书、译文、角色卡参考资料和其他第三方材料沿用各自的许可。
              </p>
            </div>
            <LegalNotice />
          </div>
        </Section>
      </main>
    </PlatformFrame>
  );
}
