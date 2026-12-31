import { lazy, Suspense } from "react";
import type { ReactNode } from "react";
import { Link, Route, Routes, useParams } from "react-router-dom";
import { hasDungeonOverview } from "./module-ui/registry";
import { AuthGuard, AuthProvider, useAuth } from "./Auth";

import { GenericModuleShell } from "./platform/GenericModuleShell";
import { GrantManager } from "./platform/GrantManager";
import { PlatformProvider, usePlatform } from "./platform/PlatformProvider";

import { SheetList } from "./platform/sheets/SheetList";
import { TemplateLibraryPage } from "./platform/troupe/TemplateLibraryPage";
import { HomeRoute } from "./platform/themes/HomeRoute";
import { FullLogo, Loading } from "./ui";

// Lazy-load official modules (TA & CoC7) and public corporate pages so `/workspace` stays neutral
// and never pulls module JS/CSS into the initial platform bundle (R6).
const Companies = lazy(() => import("./Companies"));
const PlatformShell = lazy(() =>
  import("./platform/PlatformShell").then((m) => ({ default: m.PlatformShell })),
);
const MyDiceBots = lazy(() => import("./platform/dice-bots/BotManager"));
const SystemSettings = lazy(() => import("./platform/SystemSettings"));
const StorePage = lazy(() => import("./platform/shelf/StorePage"));
const ProfilePage = lazy(() => import("./platform/ProfilePage"));
const TableList = lazy(() =>
  import("./platform/TableList").then((m) => ({ default: m.TableList })),
);
const TableRoom = lazy(() =>
  import("./platform/TableRoom").then((m) => ({ default: m.TableRoom })),
);
const SheetPage = lazy(() =>
  import("./platform/sheets/SheetPage").then((m) => ({ default: m.SheetPage })),
);
const MapEditorPage = lazy(() => import("./platform/MapEditorPage"));
const TokenCatalogPage = lazy(() => import("./platform/tokens/TokenCatalogPage"));
const TroupeOverviewPage = lazy(() => import("./platform/troupe/TroupeOverviewPage"));
const DungeonOverview = lazy(() => import("./platform/dungeon/overview/DungeonOverview"));
const DungeonArchive = lazy(() => import("./platform/dungeon/archive/ArchivePage"));
function ModuleOverview() {
  const { moduleId } = useParams();
  const { moduleById, loading } = usePlatform();
  const mod = moduleById(moduleId);
  if (!mod && loading) return <p role="status">正在加载模块…</p>;
  return hasDungeonOverview(mod) ? <DungeonOverview key={moduleId} /> : <TroupeOverviewPage />;
}
const OwnedSheetsBookshelfPage = lazy(() => import("./platform/troupe/OwnedSheetsBookshelfPage"));
const ModuleDirectory = lazy(() =>
  import("./platform/ModuleDirectory").then((module) => ({ default: module.ModuleDirectory })),
);
const About = lazy(() => import("./About").then((m) => ({ default: m.About })));
const AuthPage = lazy(() => import("./AuthPage").then((m) => ({ default: m.AuthPage })));
const MobilePage = lazy(() => import("./mobile/MobilePage"));
const PairListener = lazy(() =>
  import("./mobile/companion/ReceivePair").then((m) => ({ default: m.PairListener })),
);
const TaWorkspaceLayout = lazy(() =>
  import("./module-ui/taEntry").then((m) => ({ default: m.TaWorkspaceLayout })),
);
const TaFieldRoom = lazy(() =>
  import("./module-ui/taEntry").then((m) => ({ default: m.TaFieldRoom })),
);
const TaDashboard = lazy(() =>
  import("./module-ui/taEntry").then((m) => ({ default: m.Dashboard })),
);
const TaMissions = lazy(() => import("./module-ui/taEntry").then((m) => ({ default: m.Missions })));
const TaReports = lazy(() => import("./module-ui/taEntry").then((m) => ({ default: m.Reports })));
const TaReportEditor = lazy(() =>
  import("./module-ui/taEntry").then((m) => ({ default: m.ReportEditor })),
);
const TaCharacterEditor = lazy(() =>
  import("./module-ui/taEntry").then((m) => ({ default: m.CharacterEditor })),
);
const TaBookshelf = lazy(() =>
  import("./module-ui/taEntry").then((m) => ({ default: m.Bookshelf })),
);
const TaMail = lazy(() => import("./module-ui/taEntry").then((m) => ({ default: m.InternalMail })));
const TaAnnouncements = lazy(() =>
  import("./module-ui/taEntry").then((m) => ({ default: m.Announcements })),
);
const Archives = lazy(() => import("./Archives").then((m) => ({ default: m.Archives })));

const CocShell = lazy(() => import("./module-ui/cocEntry").then((m) => ({ default: m.CocShell })));
const CocDashboard = lazy(() =>
  import("./module-ui/cocEntry").then((m) => ({ default: m.CocDashboard })),
);
const CocCharacters = lazy(() =>
  import("./coc7/Characters").then((m) => ({ default: m.CocCharacters })),
);
const CocCharacterEditor = lazy(() =>
  import("./coc7/Characters").then((m) => ({ default: m.CocCharacterEditor })),
);
const CocScenarios = lazy(() =>
  import("./coc7/Scenarios").then((m) => ({ default: m.CocScenarios })),
);
const CocScenarioDetail = lazy(() =>
  import("./coc7/Scenarios").then((m) => ({ default: m.CocScenarioDetail })),
);
const CocRoom = lazy(() => import("./coc7/Room").then((m) => ({ default: m.CocRoom })));

function Lazy({ label, children }: { label?: string; children: ReactNode }) {
  return <Suspense fallback={<Loading label={label} />}>{children}</Suspense>;
}

function AppRoutes() {
  const { user } = useAuth();
  return (
    <>
      <Suspense fallback={null}>
        <PairListener />
      </Suspense>
      <Routes>
        <Route path="/" element={<HomeRoute />} />
        {(["", "register", "gm", "modules", "me"] as const).map((page) => (
          <Route
            key={page}
            path={page ? `/mobile/${page}` : "/mobile"}
            element={
              <Lazy label="正在打开手机版…">
                <MobilePage page={page} />
              </Lazy>
            }
          />
        ))}
        <Route
          path="/about"
          element={
            <Lazy label="正在加载平台说明…">
              <About />
            </Lazy>
          }
        />
        <Route
          path="/register"
          element={
            <Lazy label="正在接入注册页面…">
              <AuthPage mode="register" />
            </Lazy>
          }
        />
        <Route
          path="/login"
          element={
            <Lazy label="正在接入登录页面…">
              <AuthPage mode="player" />
            </Lazy>
          }
        />
        <Route
          path="/login/gm"
          element={
            <Lazy label="正在接入管理员登录…">
              <AuthPage mode="gm" />
            </Lazy>
          }
        />

        {/* Neutral platform hall & standalone generic module pages */}
        <Route element={<AuthGuard />}>
          <Route
            path="/workspace"
            element={
              <Lazy label="正在加载工作区…">
                <PlatformShell />
              </Lazy>
            }
          >
            <Route
              index
              element={
                <Lazy label="正在加载模块大厅…">
                  <ModuleDirectory />
                </Lazy>
              }
            />
            <Route
              path="store"
              element={
                <Lazy label="正在读取共享剧本…">
                  <StorePage />
                </Lazy>
              }
            />
            <Route
              path="dice-bots"
              element={
                <Lazy label="正在读取我的骰娘…">
                  <MyDiceBots />
                </Lazy>
              }
            />
            <Route
              path="profile"
              element={
                <Lazy label="正在读取个人资料…">
                  <ProfilePage />
                </Lazy>
              }
            />
            <Route
              path="map-editor"
              element={
                <Lazy label="正在打开地图编辑器…">
                  <MapEditorPage />
                </Lazy>
              }
            />
            <Route
              path="tokens"
              element={
                <Lazy label="正在打开沙盘棋子目录…">
                  <TokenCatalogPage />
                </Lazy>
              }
            />
            <Route element={<AuthGuard role="gm" />}>
              <Route
                path="settings"
                element={
                  <Lazy label="正在读取系统设置…">
                    <SystemSettings />
                  </Lazy>
                }
              />
              <Route path="grants" element={<GrantManager />} />
            </Route>
          </Route>
          <Route path="/workspace" element={<GenericModuleShell />}>
            <Route
              path="modules/:moduleId/overview"
              element={
                <Lazy label="正在加载模块总览…">
                  <ModuleOverview />
                </Lazy>
              }
            />
            <Route
              path="modules/:moduleId/archive"
              element={
                <Lazy label="正在打开档案馆…">
                  <DungeonArchive />
                </Lazy>
              }
            />
            <Route
              path="modules/:moduleId/tables"
              element={
                <Lazy label="正在读取团桌列表…">
                  <TableList />
                </Lazy>
              }
            />
            <Route
              path="modules/:moduleId/bookshelf"
              element={
                <Lazy label="正在整理已持有角色卡…">
                  <OwnedSheetsBookshelfPage />
                </Lazy>
              }
            />
            <Route path="modules/:moduleId/templates" element={<TemplateLibraryPage />} />
            <Route
              path="tables/:tableId"
              element={
                <Lazy label="正在载入本桌…">
                  <TableRoom />
                </Lazy>
              }
            />
            <Route path="modules/:moduleId/sheets" element={<SheetList />} />
            <Route
              path="sheets/:sheetId"
              element={
                <Lazy label="正在读取角色卡…">
                  <SheetPage />
                </Lazy>
              }
            />
          </Route>
        </Route>

        {/* Dedicated Triangle Agency (ta) routes — lazy-loaded */}
        <Route element={<AuthGuard />}>
          <Route
            path="/ta/branches/:id/resume/:missionId"
            element={
              <Lazy>
                <Companies key={user?.id} />
              </Lazy>
            }
          />
          <Route
            path="/ta/branches/:id?"
            element={
              <Lazy>
                <Companies key={user?.id} />
              </Lazy>
            }
          />
          <Route
            path="/app"
            element={
              <Lazy label="正在接入三角机构…">
                <TaWorkspaceLayout />
              </Lazy>
            }
          >
            <Route index element={<TaDashboard />} />
            <Route path="missions" element={<TaMissions />} />
            <Route path="character" element={<TaCharacterEditor />} />
            <Route path="mail" element={<TaMail />} />
            <Route path="announcements" element={<TaAnnouncements />} />
            <Route
              path="archives"
              element={
                <Lazy label="正在接入档案室…">
                  <Archives />
                </Lazy>
              }
            />
            <Route path="missions/:id/report" element={<TaReportEditor />} />
            <Route path="missions/:id/reports" element={<TaReports />} />
          </Route>
        </Route>
        <Route element={<AuthGuard />}>
          <Route
            path="/gm"
            element={
              <Lazy label="正在接入三角机构管理端…">
                <TaWorkspaceLayout />
              </Lazy>
            }
          >
            <Route index element={<TaDashboard />} />
            <Route path="missions" element={<TaMissions />} />
            <Route path="characters" element={<TaBookshelf />} />
            <Route path="character" element={<TaCharacterEditor own />} />
            <Route path="mail" element={<TaMail />} />
            <Route path="announcements" element={<TaAnnouncements />} />
            <Route
              path="archives"
              element={
                <Lazy label="正在接入档案室…">
                  <Archives />
                </Lazy>
              }
            />
            <Route path="characters/:id" element={<TaCharacterEditor />} />
            <Route path="missions/:id/report" element={<TaReportEditor />} />
            <Route path="missions/:id/reports" element={<TaReports />} />
          </Route>
        </Route>

        <Route element={<AuthGuard />}>
          <Route
            path="/field/:id"
            element={
              <Lazy label="正在接入外勤房间…">
                <TaFieldRoom />
              </Lazy>
            }
          />
          <Route
            path="/coc"
            element={
              <Lazy label="正在接入深渊档案…">
                <CocShell />
              </Lazy>
            }
          >
            <Route index element={<CocDashboard />} />
            <Route path="characters" element={<CocCharacters />} />
            <Route path="characters/new" element={<CocCharacterEditor />} />
            <Route path="characters/:id" element={<CocCharacterEditor />} />
            <Route path="scenarios" element={<CocScenarios />} />
            <Route path="scenarios/:id" element={<CocScenarioDetail />} />
            <Route path="rooms/:id" element={<CocRoom />} />
          </Route>
        </Route>

        <Route
          path="*"
          element={
            <div className="not-found">
              <FullLogo />
              <h1>此页面尚未获准访问。</h1>
              <Link to={user ? "/workspace" : "/"} className="p-btn primary">
                {user ? "返回模块大厅" : "返回首页"}
              </Link>
            </div>
          }
        />
      </Routes>
    </>
  );
}

export function App() {
  return (
    <AuthProvider>
      <PlatformProvider>
        <AppRoutes />
      </PlatformProvider>
    </AuthProvider>
  );
}
