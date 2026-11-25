import { lazy, Suspense } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { About } from "./About";
import { Announcements } from "./Announcements";
import { AuthGuard, AuthProvider, useAuth } from "./Auth";
import { AuthPage } from "./AuthPage";
import { Bookshelf, CharacterEditor } from "./Character";
import { CocDashboard, CocShell } from "./coc7/CocApp";
import { Dashboard } from "./Dashboard";
import { Landing } from "./Landing";
import { InternalMail } from "./Mail";
import { ReportEditor } from "./MissionReportForm";
import { Missions, Reports } from "./Missions";
import { NotificationToasts } from "./Notifications";
import { FieldRoom } from "./Room";
import { TerminologyProvider } from "./Terminology";
import { FullLogo, Loading } from "./ui";
import { WorkspaceShell } from "./WorkspaceShell";

const Archives = lazy(() => import("./Archives").then((module) => ({ default: module.Archives })));
function ArchivePage() {
  return (
    <Suspense fallback={<Loading label="正在接入档案室…" />}>
      <Archives />
    </Suspense>
  );
}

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
function CocLayout() {
  return (
    <Suspense fallback={<Loading label="正在接入深渊档案…" />}>
      <CocShell />
    </Suspense>
  );
}

function AppRoutes() {
  const { user } = useAuth();
  return (
    <>
      {user && <NotificationToasts key={user.id} />}
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/about" element={<About />} />
        <Route path="/register" element={<AuthPage mode="register" />} />
        <Route path="/login" element={<AuthPage mode="player" />} />
        <Route path="/login/gm" element={<AuthPage mode="gm" />} />
        <Route element={<AuthGuard role="player" />}>
          <Route path="/app" element={<WorkspaceShell />}>
            <Route index element={<Dashboard />} />
            <Route path="missions" element={<Missions />} />
            <Route path="character" element={<CharacterEditor />} />
            <Route path="mail" element={<InternalMail />} />
            <Route path="announcements" element={<Announcements />} />
            <Route path="archives" element={<ArchivePage />} />
            <Route path="missions/:id/report" element={<ReportEditor />} />
          </Route>
        </Route>
        <Route element={<AuthGuard role="gm" />}>
          <Route path="/gm" element={<WorkspaceShell />}>
            <Route index element={<Dashboard />} />
            <Route path="missions" element={<Missions />} />
            <Route path="characters" element={<Bookshelf />} />
            <Route path="mail" element={<InternalMail />} />
            <Route path="announcements" element={<Announcements />} />
            <Route path="archives" element={<ArchivePage />} />
            <Route path="characters/:id" element={<CharacterEditor />} />
            <Route path="missions/:id/reports" element={<Reports />} />
          </Route>
        </Route>
        <Route element={<AuthGuard />}>
          <Route path="/field/:id" element={<FieldRoom />} />
          <Route path="/coc" element={<CocLayout />}>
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
              <h1>此楼层尚未获准访问。</h1>
              <Link to="/" className="button primary">
                返回机构首页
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
    <TerminologyProvider>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </TerminologyProvider>
  );
}
