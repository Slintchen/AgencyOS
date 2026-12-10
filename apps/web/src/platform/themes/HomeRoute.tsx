import { lazy, Suspense } from "react";
import { Loading } from "../../ui";
import { STANDARD_THEME_ID, surfaceTheme } from "./resolve";
import { useThemeCatalog, useThemeSelection } from "./useThemes";

// The home page (/): the theme's home for the browser's pick (or the server's default), else the
// platform's own. The platform's home is fetched while the themes load, so it shows at once.
const loadAgency = () => import("../../module-ui/taEntry");
const AgencyHome = lazy(() => loadAgency().then((m) => ({ default: m.Landing })));
const ThemedHome = lazy(() => import("./ThemedHome"));

export function HomeRoute() {
  const catalog = useThemeCatalog();
  const { selection } = useThemeSelection();
  const label = "正在加载首页…";
  let page;
  if (catalog) {
    const theme = surfaceTheme(catalog, selection, "home");
    page = theme.home?.layout === "sections" ? <ThemedHome theme={theme} /> : <AgencyHome />;
  } else if (selection.home === STANDARD_THEME_ID) {
    page = <AgencyHome />;
  } else {
    if (!selection.home) void loadAgency();
    return <Loading label={label} />;
  }
  return <Suspense fallback={<Loading label={label} />}>{page}</Suspense>;
}
