import "./components/text-menu.mjs";
import "./components/text-menu.css";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import App from "./App";
import { I18nProvider } from "./i18n";
import "./styles.css";
import "./mobile.css";
import "./themes.css";
import "./components/control-surfaces.css";
import "./components/workspace-motion.css";
import "./polish.css";
import "./components/studio-motion.css";
import "./components/studio-controls.css";
import "./components/button-hints.mjs";
// Safari can resize only the visual viewport while the software keyboard is open.
const viewport = window.visualViewport;
if (viewport) {
  const updateViewport = () => {
    const root = document.documentElement;
    if (viewport.scale === 1 && root.clientHeight - viewport.height > 100) {
      root.style.setProperty("--keyboard-height", viewport.height + "px");
      root.style.setProperty("--keyboard-top", viewport.offsetTop + "px");
    } else {
      root.style.removeProperty("--keyboard-height");
      root.style.removeProperty("--keyboard-top");
    }
  };
  viewport.addEventListener("resize", updateViewport);
  viewport.addEventListener("scroll", updateViewport);
  updateViewport();
}
const router = createBrowserRouter([{ path: "*", element: <App /> }]);
ReactDOM.createRoot(document.getElementById("root")!).render(
  <I18nProvider>
    <RouterProvider router={router} />
  </I18nProvider>,
);
