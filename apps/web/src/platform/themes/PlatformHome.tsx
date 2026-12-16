import { Link } from "react-router-dom";
import { ArrowUpRight, BookOpen, Dices, Map, Users } from "lucide-react";
import { useAuth } from "../../Auth";
import { PlatformFrame, TabletopIllustration, repo } from "./PlatformFrame";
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
  return (
    <PlatformFrame>
      {" "}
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
          <TabletopIllustration />{" "}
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
    </PlatformFrame>
  );
}
