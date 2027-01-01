# My Logseq Toolkit

A growing collection of tools for Logseq. Its first module is an Obsidian-style local graph and synchronized references panel for Logseq DB graphs. The center follows the current Logseq page or zoomed block, while traversal uses semantic page hops and preserves the exact source and target blocks behind every visual edge.

## Toolkit commands

### Move between editors

| Command | Linux / Windows | macOS |
| --- | --- | --- |
| **Toolkit: Focus right sidebar** | **Alt+Shift+L** | **Option+Shift+L** |
| **Toolkit: Focus main editor** | **Alt+Shift+H** | **Option+Shift+H** |

**Focus right sidebar** opens Logseq's native sidebar if needed and returns to the last block you edited there. The sidebar keeps its place when you navigate to another page in the main editor. It skips collapsed cards.

**Focus main editor** leaves the sidebar open and returns to the last main block you edited on the current page.

Each pane remembers its own cursor position or text selection, even if you switch panes with the mouse. Positions stay in memory until you switch graphs or reload the plugin. If the previous block is unavailable, the command places the cursor at the end of the first visible editable block. If no block is available, it shows a hint.

To change either shortcut, press **Esc**, then **G** followed by **S**. Search for **Focus main editor** or **Focus right sidebar** and select the command. Press **Backspace** to remove a binding, then press your new shortcut. On Linux and Windows, **Alt+L** already clears a block while editing.

### Graph and journal commands

- **Open DB local graph** opens a full-height local graph pane beside the main page, inspired by [OutlineCanvas](https://github.com/hdansou/logseq-outline-canvas/blob/main/docs/logseq-canvas.png). The editor resizes to make room, and the graph follows page and block navigation. Logseq's native right sidebar remains independent and opens alongside it. Drag the pane's left divider to resize (25–70% of the window; remembered across sessions), double-click it to reset to half-width, or focus it and use the arrow keys. Toggle references with **≡** and close the pane with **×** or **Escape** while focused in the graph.
- **Toggle DB local graph** — **Ctrl+Alt+G** on Linux/Windows or **⌘+Option+G** on macOS — opens the graph pane, then closes it on the next press and restores the editor width. Other sidebar cards stay open. The shortcut also works while editing; rebind it under Logseq's keyboard shortcuts. The toolbar graph icon uses the same toggle.
- **Toolkit: Preview empty journal pages** lists journal pages that appear empty in the local DB, with dates and exclusion counts. It never deletes or changes pages. Today's journal, content, user properties, custom tags, references, and unverifiable pages are excluded from the list. Automatic creator/editor metadata does not count as content.
- **Toolkit: Delete empty journal pages…** scans again and opens a confirmation listing the exact candidate dates. It requires a DB graph, an open sync connection, empty queues, and matching local/server version numbers. A stable checksum mismatch is disclosed in the confirmation and can be accepted for manual cleanup. Only confirm after every device has synced, you have a current backup, and editing has stopped on all devices. The command rechecks each page's identity, emptiness, references, properties, today's date, and observed sync state before calling Logseq's page-deletion API. Changed or unverifiable pages are skipped; errors stop further deletion and report partial progress. It checks the result and waits for sync queues to empty before reporting completion, retaining a warning if checksums still differ. Reload this unpacked plugin in Logseq after updating to see the new command.

**Manual deletion is not guaranteed safe against concurrent or delayed remote notes.** Matching checksums cannot cover an offline device. The SDK does not provide an atomic “delete only if still empty” operation during sync replay. A deletion can therefore remove notes arriving after the local recheck. The confirmation explicitly acknowledges this risk; keep the backup. The plugin does not create a backup itself or automatically roll back a partially completed batch. Automatic/background journal cleanup remains disabled. Today's journal and unverifiable pages are never intentional deletion targets.

DB graph deletion can move a journal into the recycle bin while retaining its UUID and journal date. Verification accepts either an absent entity or the same entity with a valid deletion timestamp and the recycle-bin parent. Recycled journals are excluded from future deletion candidates and counted separately in preview; retaining their journal date is not a deletion failure.

The journal preview checks sync automatically before scanning. It waits up to 10 seconds for an open connection, zero pending note/asset uploads and server operations, and matching local/server versions and nonempty checksums. Older Logseq versions also report missing upload files; when either of those diagnostic fields is present, both must be valid and empty. Logseq 2.0.1 omits both fields, so their absence does not block cleanup; the pending asset count is still required. The same state must remain stable for two seconds. The sync graph UUID must match the active graph's persisted sync identity; a graph switch aborts the command. Missing required fields, malformed values, or unreadable status blocks the scan. If sync changes during the scan, the results are discarded and the scan is repeated after sync settles, within the same deadline. A timeout shows the reason instead of a journal list.

The status comes from Logseq's observed `rtc/state`, exposed by `App.getStateFromStore`; it is not a fresh server transaction barrier. It cannot include notes another offline device has not uploaded. Preview remains read-only; the separate manual deletion command requires an explicit risk confirmation and must not be treated as sync-safe automatic cleanup.

A stable checksum mismatch is a consistency warning, not proof that operations are still pending. Preview shows the warning without blocking its read-only scan. Manual deletion includes it in the existing confirmation; if a mismatch first appears after confirmation, deletion stops so the warning can be reviewed. Both checksum values remain part of the stability check, so a change to either value invalidates an in-progress scan or final page recheck. Missing or malformed checksums still block cleanup. This does not repair the mismatch or establish that the local and server graphs are identical.

## V1 behavior

- Page centers inspect every block on the page.
- Block centers inspect only the focused block and its descendants.
- External block endpoints are displayed as their containing page.
- Reached pages expand as a whole without consuming block-tree hops.
- Incoming and outgoing page references, block references, embeds, and external URLs are supported.
- Repeated and mixed relationships collapse to one visual edge while retaining occurrence-level provenance.
- Suggested relationships are visually distinct overlays and never affect actual traversal.
- Pan, zoom, node drag, fit, filtering, navigation, and graph/reference cross-highlighting run against the in-memory model.
- The force layout runs in a dedicated Web Worker and the graph renders on one high-DPI canvas rather than one DOM/SVG element per node and edge.
- Rendering skips offscreen geometry, batches drawing by style, and caches label bitmaps within a fixed memory budget. Hover picking uses a spatial index and unchanged hover targets do not repaint the graph or update the references panel.
- Drag updates are coalesced per animation frame. The worker reuses simulation buffers, limits position updates to display cadence, and stops when the layout settles.
- The settings surface follows Obsidian's Filters, Display, and Forces organization, including label fade, node size, link thickness, and force controls.
- Same-depth page expansion uses bounded concurrency, duplicate SDK reads share in-flight promises, and the references panel incrementally mounts large occurrence lists.
- Route and database changes refresh with debouncing and latest-request-wins protection.

## Install for development

```bash
npm install
npm run build
```

In Logseq, enable Developer mode, choose **Load unpacked plugin**, and select this directory. Use the graph icon in the toolbar or run a toolkit command from the command palette.

Both editor focus commands need access to Logseq's window to distinguish two views of the same block. Enable **Effect** for this plugin if your installation isolates it. The commands use Logseq 2.0.4's editor markup and may need updating if Logseq changes it.

After updating, rebuild and reload this unpacked plugin to activate the docked pane. It uses Logseq's plugin UI and a scoped host layout rule rather than the experimental sidebar renderer. The pane works with Effect enabled or disabled; it does not require access to the host React runtime. Docking relies on Logseq's current `#app-container-wrapper` layout and plugin container visibility class.

## Install from GitHub Releases

In Logseq's command palette, run **Install plugin from GitHub release** and enter `https://github.com/chs33/my-logseq-toolkit`. Leave **Theme** unchecked. **Effect is optional** for the docked graph pane. Disable or remove any unpacked copy first so only one copy of the toolkit is active.

Use the graph toolbar icon or the **Open DB local graph** / **Toggle DB local graph** commands. If the commands work but the icon is hidden, pin the toolkit's graph item from Logseq's toolbar menu. Enable automatic update checks from the Plugins page's **⋮** menu to receive future releases through Logseq.

## Automatic releases

Every push to `master` runs the [release workflow](.github/workflows/release.yml). It installs the locked dependencies, runs the tests, builds the plugin, and publishes a GitHub Release with `my-logseq-toolkit.zip` attached. Failed tests or builds prevent publication. You can also run **Release plugin** manually from the repository's **Actions** tab with `master` selected.

Versions are assigned automatically: the workflow adds its run number to the patch number in `package.json`. With the current base version `1.0.0`, runs 1 and 2 produce `v1.0.1` and `v1.0.2`. The packaged `package.json` matches the release version. No manual version bump or tag is needed, and the workflow does not commit version changes back to the repository. Re-running a published run keeps its existing release.

The workflow uses GitHub's built-in `GITHUB_TOKEN` with `contents: write`; no extra secret is required. GitHub Actions must be enabled for the repository.

To install a release, download `my-logseq-toolkit.zip` from [GitHub Releases](https://github.com/chs33/my-logseq-toolkit/releases/latest), extract it into a directory, then select that directory with Logseq's **Load unpacked plugin** command. The extracted directory contains `package.json`, `icon.svg`, and `dist/`.

## Commands

```bash
npm test       # semantic traversal and parser fixtures
npm run build  # type-check and production build
npm run dev    # Vite development server
```

## Injecting suggestions

V1 renders suggestions but does not generate them. Another plugin can invoke the provided model method `setLocalGraphSuggestions` with an array shaped like this:

```ts
type SuggestedRelationship = {
  id: string;
  source: { kind: "page" | "block" | "url"; id?: string; url?: string; pageId?: string; label?: string };
  target: { kind: "page" | "block" | "url"; id?: string; url?: string; pageId?: string; label?: string };
  score?: number;
  reason?: string;
  providerMetadata?: Record<string, unknown>;
};
```

Block endpoint IDs are Logseq database entity IDs. Supplying `pageId` avoids a lookup, but is optional. Suggestions disconnected from the visible actual graph are ignored, and suggestions duplicating an actual visible relationship are suppressed.

## Architecture

The renderer has no traversal or database logic. `LogseqRelationReader` reads exact occurrences; `traversal.ts` performs bounded-concurrency visible-node breadth-first traversal; `projector.ts` applies center/page promotion; `model.ts` aggregates edges; and `suggestions.ts` overlays hypothetical links after actual traversal is complete. `layoutWorker.ts` owns force simulation. `GraphCanvas.tsx` schedules drawing and interactions, `graphGeometry.ts` handles viewport culling and spatial picking, and `canvasRenderer.ts` caches model indexes and text while batching canvas draws.

The adapter follows the current Logseq SDK's DB graph fields (`:block/title`, `:block/refs`, `:block/page`) and keeps SDK-specific shapes outside the graph core.
