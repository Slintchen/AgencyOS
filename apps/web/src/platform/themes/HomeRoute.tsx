import { lazy, Suspense } from "react";
import { Loading } from "../../ui";
import { STANDARD_THEME_ID, agencyTheme, surfaceTheme } from "./resolve";
import { useThemeCatalog, useThemeSelection } from "./useThemes";

const PlatformHome = lazy(() => import("./PlatformHome"));
const AgencyHome = lazy(() =>
  import("../../module-ui/taEntry").then((m) => ({ default: m.Landing })),
);
const ThemedHome = lazy(() => import("./ThemedHome"));
export function HomeRoute() {
  const catalog = useThemeCatalog();
  const { selection } = useThemeSelection();
  const theme = catalog && surfaceTheme(catalog, selection, "home");
  if (
    !theme &&
    selection.home &&
    selection.home !== STANDARD_THEME_ID &&
    selection.home !== agencyTheme.id
  )
    return <Loading label="正在加载首页…" />;
  return (
    <Suspense fallback={<Loading label="正在加载首页…" />}>
      {theme?.home?.layout === "sections" ? (
        <ThemedHome theme={theme} />
      ) : theme?.home?.layout === "agency" && theme.id !== "standard" && theme.id !== "simple" ? (
        <AgencyHome />
      ) : (
        <PlatformHome />
      )}
    </Suspense>
  );
}
