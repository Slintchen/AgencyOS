import { createRoot } from "react-dom/client";
import { Workshop } from "./Workshop";
import "../base.css";
import "./preview.css";
createRoot(document.getElementById("root")!).render(
  <main className="tm tm-lab">
    <div>
      <h2>棋子工坊</h2>
      <Workshop defaultMini={location.pathname === "/plans/character-lab.html"} />
    </div>
  </main>,
);
