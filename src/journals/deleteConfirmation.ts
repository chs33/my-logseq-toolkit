import { CHECKSUM_MISMATCH_WARNING } from "./syncGuard";

const key = "toolkit-confirm-empty-journal-deletion";
let finish: ((confirmed: boolean) => void) | undefined;
let requestId = 0;

const escapeHtml = (text: string) => text.replace(/[&<>"']/gu, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]!));

export function cancelJournalDeletion(): void {
  finish?.(false);
}

export function registerJournalDeletionConfirmation(): void {
  logseq.provideModel({
    toolkitCancelJournalDeletion: cancelJournalDeletion,
    toolkitApproveJournalDeletion: (event: { dataset?: { requestId?: string } }) => {
      if (event?.dataset?.requestId === String(requestId)) finish?.(true);
    }
  });
}

export function confirmJournalDeletion(dates: string[], checksumMismatch = false): Promise<boolean> {
  cancelJournalDeletion();
  const id = ++requestId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish?.(false), 5 * 60 * 1000);
    finish = confirmed => {
      finish = undefined;
      clearTimeout(timer);
      try {
        logseq.provideUI({ key, template: "", reset: true });
        resolve(confirmed);
      } catch (error) { reject(error); }
    };
    try {
      logseq.provideUI({ key, reset: true, template: `
        <div style="position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.5);display:grid;place-items:center">
          <section role="alertdialog" aria-modal="true" aria-labelledby="toolkit-delete-title"
            style="background:var(--ls-primary-background-color);color:var(--ls-primary-text-color);padding:24px;border-radius:10px;width:min(560px,90vw);max-height:85vh;overflow:auto">
            <h2 id="toolkit-delete-title">Delete ${dates.length} locally empty journal pages?</h2>
            <p>Today's journal is excluded. Each page will be checked again before deletion.</p>
            <ul style="max-height:25vh;overflow:auto">${dates.map(date => `<li>${escapeHtml(date)}</li>`).join("")}</ul>
            ${checksumMismatch ? `<p role="status"><strong>Checksum warning:</strong> ${CHECKSUM_MISMATCH_WARNING} Choosing Delete continues despite this mismatch.</p>` : ""}
            <p><strong>Sync every device and make a backup first.</strong> Do not edit this graph on any device during deletion.</p>
            <p>Matching checksums cannot detect notes still on an offline device. These deletions sync to other devices and could remove notes that arrive later. This is not an atomic, sync-safe cleanup.</p>
            <p>By choosing Delete, I confirm that all devices have synced, I have a backup, and I accept this risk.</p>
            <div style="display:flex;gap:16px;justify-content:flex-end;margin-top:20px">
              <button type="button" autofocus data-on-click="toolkitCancelJournalDeletion">Cancel</button>
              <button type="button" data-on-click="toolkitApproveJournalDeletion" data-request-id="${id}">Delete ${dates.length} journal pages</button>
            </div>
          </section>
        </div>` });
    } catch (error) {
      finish = undefined;
      clearTimeout(timer);
      reject(error);
    }
  });
}
