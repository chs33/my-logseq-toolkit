import {
  attribute,
  JOURNAL_SCAN_QUERY,
  parseJournalRows,
  summarizeJournals
} from "./journalSnapshot";
import { CHECKSUM_MISMATCH_WARNING, readAfterSync, SyncGuardError } from "./syncGuard";
import { beginJournalOperation, endJournalOperation } from "./journalOperation";

export async function previewEmptyJournalPages(): Promise<void> {
  if (!beginJournalOperation()) {
    await logseq.UI.showMsg("A journal preview or deletion is already running.", "warning");
    return;
  }

  try {
    await logseq.UI.showMsg("Checking sync before scanning journals…", "info", { timeout: 3000 });
    const { rows, checksumMismatch } = await readAfterSync(async state => ({
      rows: await logseq.DB.datascriptQuery(JOURNAL_SCAN_QUERY), checksumMismatch: state.checksumMismatch
    }));
    const pages = parseJournalRows(rows);
    const { candidates, excluded, journals } = summarizeJournals(pages);
    const breakdown = `Checked ${journals} journals: ${candidates.length} appear empty locally; ` +
      `${excluded.today} today, ${excluded.content} with content/tags, ` +
      `${excluded.properties} with properties, ${excluded.references} referenced, ` +
      `${excluded.unreadable} could not be verified, ${excluded.recycled} already recycled.`;
    const dates = candidates.slice(0, 10).map(page => String(attribute(page, "block/title"))).join(", ");
    console.info("Empty journal preview:", breakdown, candidates.map(page => attribute(page, "block/title")));
    // Preview remains read-only. Manual deletion has a separate risk confirmation.
    await logseq.UI.showMsg(
      "Preview only: no journal pages were deleted.\n\n" + breakdown +
      (dates ? `\n\n${dates}${candidates.length > 10 ? ", …" : ""}` : "") +
      "\n\n" + (checksumMismatch ? CHECKSUM_MISMATCH_WARNING :
        "Sync status was stable with empty queues and matching local/server versions and checksums.") + " " +
      "Notes on an offline device may still arrive later. Automatic deletion is disabled. " +
      "For manual deletion, run Toolkit: Delete empty journal pages… only after every device has synced and a backup is ready.",
      excluded.unreadable || checksumMismatch ? "warning" : "info",
      { timeout: 20000 }
    );
  } catch (error) {
    if (error instanceof SyncGuardError) {
      await logseq.UI.showMsg(`Journal preview blocked: ${error.message} No journal pages were changed.`, "warning", { timeout: 20000 });
      return;
    }
    console.error("Empty journal preview failed", error);
    await logseq.UI.showMsg("Journal preview could not read the graph. See the console for details.", "error");
  } finally {
    endJournalOperation();
  }
}
