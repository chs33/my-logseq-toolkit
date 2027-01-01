import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { ILSPluginUser } from "@logseq/libs/dist/LSPlugin";
import { App } from "./App";
import styles from "./styles.css?inline";

const STYLE_KEY = "toolkit-local-graph-dock";
const MIN_WIDTH = 25;
const MAX_WIDTH = 70;
const DEFAULT_WIDTH = 50;
const clampWidth = (value: number) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value));

export function registerGraphDock() {
  const container = document.getElementById("app");
  if (!container) throw new Error("Missing plugin root element");

  // Use the SDK bridge, including for isolated GitHub installs. No host React
  // or parent.document access is needed. The SDK class declaration omits the
  // keyed style overload that its public interface and runtime support.
  const provideStyle = logseq.provideStyle.bind(logseq) as ILSPluginUser["provideStyle"];
  const frame = `.lsp-iframe-sandbox-container[data-pid="${CSS.escape(logseq.baseInfo.id)}"]`;
  const savedWidth = logseq.settings?.localGraphWidth;
  let width = typeof savedWidth === "number" && Number.isFinite(savedWidth)
    ? clampWidth(savedWidth) : DEFAULT_WIDTH;

  const previousMargin = document.body.style.margin;
  const previousStyle = container.style.cssText;
  document.body.style.margin = "0";
  container.style.cssText = "display:block;width:100%;height:100vh";
  const shadow = container.shadowRoot ?? container.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = styles;
  const handle = document.createElement("div");
  handle.className = "lg-resize-handle";
  handle.tabIndex = 0;
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-label", "Resize local graph pane");
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-valuemin", String(MIN_WIDTH));
  handle.setAttribute("aria-valuemax", String(MAX_WIDTH));
  handle.title = "Drag to resize · arrow keys to adjust · double-click to reset";
  const mount = document.createElement("div");
  mount.id = "app";
  mount.className = "lg-docked-content";
  shadow.replaceChildren(style, handle, mount);
  const root = createRoot(mount);

  function applyWidth(next: number) {
    width = clampWidth(next);
    handle.setAttribute("aria-valuenow", String(Math.round(width)));
    handle.setAttribute("aria-valuetext", `${Math.round(width)}% of window width`);
    // Keep geometry in CSS so Logseq's saved floating-window position cannot
    // override the dock. Reserve the *whole* app wrapper, including its native
    // sidebar. Visibility is host-owned, so outside/host closure releases space.
    provideStyle({ key: STYLE_KEY, style: `
      ${frame} {
        position: fixed !important;
        inset: 0 0 auto auto !important;
        width: ${width}vw !important;
        height: 100vh !important;
        max-width: none !important;
        max-height: none !important;
        min-width: 0 !important;
        transform: none !important;
        border-radius: 0 !important;
      }
      body:has(${frame}.visible) #app-container-wrapper {
        margin-right: ${width}vw !important;
      }
    ` });
  }
  const saveWidth = () => logseq.updateSettings({ localGraphWidth: width });
  let drag: { id: number; startX: number; width: number; viewport: number } | undefined;
  function endDrag(commit: boolean) {
    if (!drag) return;
    const previous = drag;
    drag = undefined;
    handle.classList.remove("is-resizing");
    if (handle.hasPointerCapture(previous.id)) handle.releasePointerCapture(previous.id);
    if (commit) saveWidth();
    else applyWidth(previous.width);
  }
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    handle.focus();
    handle.setPointerCapture(event.pointerId);
    // The iframe has exactly width vw, allowing resize without parent access.
    drag = { id: event.pointerId, startX: event.screenX, width, viewport: window.innerWidth / (width / 100) };
    handle.classList.add("is-resizing");
  });
  handle.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    applyWidth(drag.width + (drag.startX - event.screenX) / drag.viewport * 100);
  });
  handle.addEventListener("pointerup", (event) => { if (event.pointerId === drag?.id) endDrag(true); });
  handle.addEventListener("pointercancel", (event) => { if (event.pointerId === drag?.id) endDrag(false); });
  handle.addEventListener("lostpointercapture", () => endDrag(false));
  handle.addEventListener("dblclick", () => { applyWidth(DEFAULT_WIDTH); saveWidth(); });
  handle.addEventListener("keydown", (event) => {
    const next = event.key === "ArrowLeft" ? width + 2 : event.key === "ArrowRight" ? width - 2
      : event.key === "Home" ? MIN_WIDTH : event.key === "End" ? MAX_WIDTH : undefined;
    if (next === undefined) return;
    event.preventDefault();
    applyWidth(next);
    saveWidth();
  });

  const close = () => {
    endDrag(false);
    logseq.hideMainUI({ restoreEditingCursor: true });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented) close();
  };
  document.addEventListener("keydown", onKeyDown);
  logseq.setMainUIAttrs({ draggable: false, resizable: false });
  applyWidth(width);
  root.render(<StrictMode><App onClose={close} /></StrictMode>);

  return {
    mode: "dock" as const,
    open: () => logseq.showMainUI({ autoFocus: true }),
    toggle: () => logseq.isMainUIVisible ? close() : logseq.showMainUI({ autoFocus: true }),
    dispose: () => {
      close();
      document.removeEventListener("keydown", onKeyDown);
      root.unmount();
      shadow.replaceChildren();
      provideStyle({ key: STYLE_KEY, style: "" });
      document.body.style.margin = previousMargin;
      container.style.cssText = previousStyle;
    }
  };
}
