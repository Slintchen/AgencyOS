import { useState, useEffect } from "react";
import { Download } from "lucide-react";
type InstallPrompt = Event & { prompt: () => Promise<unknown> };
let offer: InstallPrompt | null = null;
const notify = () => window.dispatchEvent(new Event("agencyos-install-change"));
window.addEventListener("beforeinstallprompt", (event) => {
  offer = event as InstallPrompt;
  notify();
});
window.addEventListener("appinstalled", () => {
  offer = null;
  notify();
});
export function InstallApp() {
  const [available, update] = useState(!!offer);
  useEffect(() => {
    const refresh = () => update(!!offer);
    window.addEventListener("agencyos-install-change", refresh);
    return () => window.removeEventListener("agencyos-install-change", refresh);
  }, []);
  if (!available) return null;
  return (
    <button
      type="button"
      title="安装 AgencyOS"
      aria-label="安装 AgencyOS"
      className="p-btn small ghost"
      onClick={async () => {
        const current = offer;
        offer = null;
        notify();
        try {
          await current?.prompt();
        } catch {
          alert("请在浏览器菜单中选择安装此站点为应用。");
        }
      }}
    >
      <Download size={16} />
    </button>
  );
}
