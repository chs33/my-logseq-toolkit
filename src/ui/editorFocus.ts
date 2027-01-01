const editor = 'textarea[id^="edit-block-"]:not([readonly], [disabled])';
const content = ".ls-block[blockid] .block-content-wrapper > .block-content[blockid]";
const panes = {
  sidebar: {
    id: "right-sidebar-container", prefix: ".sidebar-item:not(.collapsed) .sidebar-panel-content ",
    key: "focus-right-sidebar", label: "Toolkit: Focus right sidebar", binding: "alt+shift+l"
  },
  main: {
    id: "main-content-container", prefix: "",
    key: "focus-main-editor", label: "Toolkit: Focus main editor", binding: "alt+shift+h"
  }
};

type Pane = keyof typeof panes;
interface EditorPosition {
  route: string;
  blockId: string;
  containerId: string | null;
  start: number;
  end: number;
  direction: HTMLTextAreaElement["selectionDirection"];
}

function rememberPosition(host: Document, positions: Partial<Record<Pane, EditorPosition>>) {
  // The host's textarea belongs to another window, so use a DOM selector for the type check.
  const input = host.activeElement as HTMLTextAreaElement | null;
  if (!input) return;
  let pane: Pane;
  if (input.matches(`#${panes.main.id} ${editor}`)) pane = "main";
  else if (input.matches(`#${panes.sidebar.id} ${panes.sidebar.prefix}${editor}`)) pane = "sidebar";
  else return;
  positions[pane] = {
    route: host.location.href,
    blockId: input.id.slice("edit-block-".length),
    containerId: input.closest(".ls-block")?.getAttribute("containerid") ?? null,
    start: input.selectionStart,
    end: input.selectionEnd,
    direction: input.selectionDirection
  };
}

function findBlock(root: HTMLElement, prefix: string, saved?: EditorPosition) {
  const bounds = root.getBoundingClientRect();
  let first: HTMLElement | undefined;
  let visible: HTMLElement | undefined;
  let sameBlock: HTMLElement | undefined;
  for (const block of root.querySelectorAll<HTMLElement>(prefix + content)) {
    const matches = saved && block.getAttribute("blockid") === saved.blockId;
    if (visible && !matches) continue;
    if (block.closest(".ls-page-title-container, .positioned-properties, .ls-comments-area, [aria-hidden=true]")) continue;
    const rect = block.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    if (matches) {
      if (block.getAttribute("containerid") === saved.containerId) return block;
      sameBlock ??= block;
    }
    first ??= block;
    if (rect.bottom > bounds.top && rect.top < bounds.bottom) {
      if (!saved) return block;
      visible ??= block;
    }
  }
  return sameBlock ?? visible ?? first;
}

// Opening a sidebar card and switching a block into edit mode both render asynchronously.
async function waitFor<T>(read: (attempt: number) => T | null | undefined, signal: AbortSignal) {
  for (let attempt = 0; attempt < 40 && !signal.aborted; attempt++) {
    const result = read(attempt);
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

async function focusPane(host: Document, pane: Pane, signal: AbortSignal, saved?: EditorPosition) {
  const { id, prefix } = panes[pane];
  const root = () => host.getElementById(id);
  const opening = pane === "sidebar" && !root();
  if (opening) await logseq.App.setRightSidebarVisible(true);
  const target = await waitFor(attempt => {
    const container = root();
    if (!container) return;
    const input = container.querySelector<HTMLTextAreaElement>(prefix + editor);
    if (input) return input;
    const block = findBlock(container, prefix, saved);
    // Cards mount independently. Give the previous card a chance to appear before falling back.
    if (opening && saved && attempt < 12 &&
        (block?.getAttribute("blockid") !== saved.blockId || block.getAttribute("containerid") !== saved.containerId)) return;
    return block;
  }, signal);
  if (signal.aborted) return;
  if (!target) {
    await logseq.UI.showMsg(pane === "main"
      ? "No editable block is available in the main editor."
      : "Open or expand a note with an editable block in the right sidebar.", "warning");
    return;
  }
  if (target.tagName === "TEXTAREA") {
    target.focus();
    return;
  }

  const blockId = target.getAttribute("blockid");
  const inputId = "edit-block-" + blockId;
  // Logseq normally saves when switching UUIDs. The same block can appear
  // in both panes, so finish that edit before opening the other instance.
  if (host.getElementById(inputId)) {
    await logseq.Editor.exitEditingMode(false);
    const finished = await waitFor(() => !host.getElementById(inputId), signal);
    if (!finished) return;
  }

  // Editor.editBlock only accepts a UUID. Use Logseq's pointer handler on
  // this rendered instance so it also selects the correct container ID.
  if (!target.isConnected || signal.aborted) return;
  target.scrollIntoView({ block: "nearest", inline: "nearest" });
  target.dispatchEvent(new PointerEvent("pointerdown", {
    bubbles: true, cancelable: true, pointerType: "mouse", isPrimary: true
  }));
  const input = await waitFor(() => root()?.querySelector<HTMLTextAreaElement>(prefix + editor), signal);
  if (signal.aborted) return;
  if (!input) {
    await logseq.UI.showMsg("Logseq couldn't start editing that block.", "warning");
  } else if (input.id === inputId) {
    input.focus();
    if (saved && saved.blockId === blockId) {
      // The textarea clamps both offsets if the text got shorter in the other pane.
      input.setSelectionRange(saved.start, saved.end, saved.direction);
    } else {
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }
}

function hostDocument() {
  try {
    return window.parent.document;
  } catch {
    // Isolated installs still support the toolkit's other commands.
    return undefined;
  }
}

export function registerEditorFocus() {
  const controller = new AbortController();
  const { signal } = controller;
  const host = hostDocument();
  let pending = false;
  let positions: Partial<Record<Pane, EditorPosition>> = {};
  const offGraph = logseq.App.onCurrentGraphChanged(() => { positions = {}; });
  // Track both carets even when the user leaves via mouse or command palette.
  // Keep just IDs and offsets in memory, never note text or detached DOM nodes.
  const remember = () => {
    if (host) rememberPosition(host, positions);
  };
  host?.addEventListener("focusin", remember, { signal });
  host?.addEventListener("selectionchange", remember, { signal });

  function register(pane: Pane) {
    const { key, label, binding } = panes[pane];
    return logseq.App.registerCommandPalette({ key, label, keybinding: { binding, mode: "global" } }, async () => {
      if (pending || signal.aborted) return;
      if (!host) {
        await logseq.UI.showMsg("Editor focus needs host access. Enable Effect for My Logseq Toolkit and reload it.", "warning");
        return;
      }
      pending = true;
      try {
        remember();
        // The sidebar can stay open across main-page navigation.
        const saved = pane === "sidebar" || positions.main?.route === host.location.href ? positions[pane] : undefined;
        await focusPane(host, pane, signal, saved);
      } catch (error) {
        console.error("Failed to focus the " + pane + " editor", error);
        await logseq.UI.showMsg("Couldn't focus the " + pane + " editor.", "warning");
      } finally {
        pending = false;
      }
    });
  }

  const commands = [register("sidebar"), register("main")];
  return () => {
    controller.abort();
    offGraph();
    for (const unregister of commands) if (unregister) unregister();
  };
}
