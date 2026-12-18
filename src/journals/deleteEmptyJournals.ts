import { cancelJournalDeletion, confirmJournalDeletion } from "./deleteConfirmation";
import { beginJournalOperation, endJournalOperation } from "./journalOperation";
import { attribute, inspectJournalSnapshot, JOURNAL_DELETION_QUERY, JOURNAL_RECHECK_QUERY, JOURNAL_SCAN_QUERY,
  parseJournalRows, summarizeJournals, verifyJournalDeletion, type Entity } from "./journalSnapshot";
import { CHECKSUM_MISMATCH_WARNING, GRAPH_UUID_QUERY, inspectSyncState, readAfterSync, SyncGuardError } from "./syncGuard";

let cancelActive: (() => void) | undefined;

export function cancelActiveJournalDeletion(): void {
  cancelActive?.();
  cancelJournalDeletion();
}

// Deliberately manual: SDK deletion is not conditional during remote sync replay.
// Never move a mutation inside readAfterSync: it retries its read callback.
export async function deleteEmptyJournalPages(): Promise<void> {
  if (!beginJournalOperation()) {
    await logseq.UI.showMsg("A journal preview or deletion is already running.", "warning");
    return;
  }
  let deleted = 0;
  let skipped = 0;
  let attempted: string | undefined;
  let offGraph: (() => void) | undefined;
  let cancelled = false;
  cancelActive = () => { cancelled = true; };
  try {
    if (!await logseq.App.checkCurrentIsDbGraph()) throw new Error("Journal deletion requires a DB graph.");
    const graph = await logseq.App.getCurrentGraph();
    const uuid = await logseq.DB.datascriptQuery(GRAPH_UUID_QUERY);
    if (!graph?.url || typeof uuid !== "string" || !uuid) throw new Error("Graph identity could not be verified.");
    let graphChanged = false;
    offGraph = logseq.App.onCurrentGraphChanged(() => {
      graphChanged = true;
      cancelJournalDeletion();
    });
    async function assertGraph() {
      const current = await logseq.App.getCurrentGraph();
      const currentUuid = await logseq.DB.datascriptQuery(GRAPH_UUID_QUERY);
      if (cancelled) throw new SyncGuardError("Journal deletion was cancelled.");
      if (graphChanged || current?.url !== graph!.url || currentUuid !== uuid) {
        throw new SyncGuardError("The graph changed. Start deletion again.");
      }
    }
    async function checkedRead(query: string, id?: number): Promise<{ pages: Entity[]; fingerprint: string; checksumMismatch: boolean }> {
      return readAfterSync(async () => {
        await assertGraph();
        const before = inspectSyncState(await logseq.App.getStateFromStore("rtc/state"), uuid);
        if (!before.ready) throw new SyncGuardError(before.reason);
        const rows = await logseq.DB.datascriptQuery(query, ...(id === undefined ? [] : [id]));
        await assertGraph();
        return { pages: parseJournalRows(rows), fingerprint: before.fingerprint, checksumMismatch: before.checksumMismatch };
      });
    }
    await logseq.UI.showMsg("Checking sync and scanning journals before deletion…", "info");
    const scan = await checkedRead(JOURNAL_SCAN_QUERY);
    const { candidates } = summarizeJournals(scan.pages);
    if (!candidates.length) {
      await logseq.UI.showMsg("No eligible empty journal pages found. Nothing deleted.", "info");
      return;
    }
    // Freeze the reviewed set: never include pages that become empty afterward.
    const targets = candidates.map(page => ({
      id: attribute(page, "db/id") as number,
      uuid: attribute(page, "block/uuid") as string,
      name: attribute(page, "block/name") as string,
      day: attribute(page, "block/journal-day"),
      label: String(attribute(page, "block/title") ?? attribute(page, "block/name"))
    }));
    if (new Set(targets.map(page => page.uuid)).size !== targets.length ||
        new Set(targets.map(page => page.name)).size !== targets.length) throw new Error("Ambiguous journal identities.");
    if (!await confirmJournalDeletion(targets.map(page => page.label), scan.checksumMismatch)) {
      await logseq.UI.showMsg("Journal deletion cancelled. Nothing deleted.", "info");
      return;
    }
    for (const target of targets) {
      const snapshot = await checkedRead(JOURNAL_RECHECK_QUERY, target.id);
      if (snapshot.checksumMismatch && !scan.checksumMismatch) {
        throw new SyncGuardError("A checksum mismatch appeared after confirmation. Run deletion again to review the warning.");
      }
      const rows = snapshot.pages;
      const page = rows[0];
      if (rows.length !== 1 || !page || inspectJournalSnapshot(page) !== null ||
          attribute(page, "db/id") !== target.id || attribute(page, "block/uuid") !== target.uuid ||
          attribute(page, "block/name") !== target.name || attribute(page, "block/journal-day") !== target.day) {
        skipped++;
        continue;
      }
      // deletePage takes a name; verify it still resolves to the reviewed UUID.
      const resolved = await logseq.Editor.getPage(target.name);
      if (resolved?.uuid !== target.uuid || resolved.id !== target.id) {
        skipped++;
        continue;
      }
      await assertGraph();
      const state = inspectSyncState(await logseq.App.getStateFromStore("rtc/state"), uuid);
      if (!state.ready) throw new SyncGuardError(state.reason);
      if (cancelled || graphChanged) throw new SyncGuardError("Deletion cancelled or the graph changed. Start deletion again.");
      if (state.fingerprint !== snapshot.fingerprint) {
        throw new SyncGuardError("Sync changed after the journal was checked. Start deletion again.");
      }
      // Recompute today at the last local check, including across midnight.
      if (inspectJournalSnapshot(page) !== null) { skipped++; continue; }
      attempted = target.label;
      await logseq.Editor.deletePage(target.name);
      deleted++;
      attempted = undefined;
      // Stop on a no-op or ambiguous result instead of claiming success/retrying.
      await assertGraph();
      const remaining = parseJournalRows(await logseq.DB.datascriptQuery(JOURNAL_DELETION_QUERY, target.id));
      if (!verifyJournalDeletion(remaining, target.id, target.uuid)) {
        throw new Error(`Deletion of ${target.label} could not be verified. Inspect it before retrying.`);
      }
    }
    // Wait for the last deletion as well; never claim that synchronization finished early.
    const finalState = await readAfterSync(async state => { await assertGraph(); return state; });
    await logseq.UI.showMsg(`Deleted ${deleted} journal pages; skipped ${skipped} changed or unverifiable pages. ` +
      "Today's journal was excluded. " + (finalState.checksumMismatch ? CHECKSUM_MISMATCH_WARNING :
        "Sync is currently settled; keep your backup."), finalState.checksumMismatch ? "warning" : "success", { timeout: 20000 });
  } catch (error) {
    console.error("Journal deletion stopped", error);
    const reason = error instanceof Error ? error.message : "Unexpected error.";
    await logseq.UI.showMsg(`Journal deletion stopped. ${deleted} delete requests completed; ${skipped} skipped. ${reason}` +
      (attempted ? ` The result for ${attempted} is uncertain; inspect it before retrying.` : "") +
      " No further pages will be deleted. Check sync before trying again.", "warning", { timeout: 30000 });
  } finally {
    cancelActive = undefined;
    offGraph?.();
    cancelJournalDeletion();
    endJournalOperation();
  }
}
