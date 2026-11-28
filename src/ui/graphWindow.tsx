import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import styles from "./styles.css?inline";

export function registerGraphWindow() {
  const container = document.getElementById("app");
  if (!container) throw new Error("Missing plugin root element");

  document.body.style.margin = "0";
  container.style.cssText = "display:block;width:100%;height:100vh";
  const shadow = container.shadowRoot ?? container.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = styles;
  const mount = document.createElement("div");
  mount.id = "app";
  shadow.replaceChildren(style, mount);
  const root = createRoot(mount);

  const close = () => logseq.hideMainUI({ restoreEditingCursor: true });
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented) close();
  };
  document.addEventListener("keydown", onKeyDown);
  root.render(<StrictMode><App onClose={close} /></StrictMode>);
  logseq.setMainUIInlineStyle({
    position: "fixed",
    top: "48px",
    right: "16px",
    width: "min(1100px, calc(100vw - 32px))",
    height: "calc(100vh - 64px)"
  });

  return {
    mode: "window" as const,
    open: () => logseq.showMainUI({ autoFocus: true }),
    toggle: () => logseq.isMainUIVisible ? close() : logseq.showMainUI({ autoFocus: true }),
    dispose: () => {
      document.removeEventListener("keydown", onKeyDown);
      root.unmount();
      shadow.replaceChildren();
    }
  };
}
