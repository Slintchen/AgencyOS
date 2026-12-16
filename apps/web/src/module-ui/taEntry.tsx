import "../taStyles";
import { CompanyGate } from "../Company";
import { About } from "../About";
import { Announcements } from "../Announcements";
import { AuthPage } from "../AuthPage";
import { Bookshelf, CharacterEditor } from "../Character";
import { Dashboard } from "../Dashboard";
import { Landing } from "../Landing";
import { InternalMail } from "../Mail";
import { ReportEditor } from "../MissionReportForm";
import { Missions, Reports } from "../Missions";
import { FieldRoom } from "../Room";
import { TerminologyProvider } from "../Terminology";
import { WorkspaceShell } from "../WorkspaceShell";

export function TaWorkspaceLayout() {
  return (
    <CompanyGate>
      <TerminologyProvider>
        <WorkspaceShell />
      </TerminologyProvider>
    </CompanyGate>
  );
}

export function TaFieldRoom() {
  return (
    <CompanyGate>
      <TerminologyProvider>
        <FieldRoom />
      </TerminologyProvider>
    </CompanyGate>
  );
}

export {
  About,
  Announcements,
  AuthPage,
  Bookshelf,
  CharacterEditor,
  Dashboard,
  InternalMail,
  Landing,
  Missions,
  ReportEditor,
  Reports,
};
