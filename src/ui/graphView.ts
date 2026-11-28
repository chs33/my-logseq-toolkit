import { registerGraphSidebar } from "./sidebar";
import { registerGraphWindow } from "./graphWindow";

export async function registerGraphView() {
  // GitHub-installed plugins are isolated unless Effect was selected during
  // installation. Unpacked plugins use the host origin by default instead.
  if (logseq.baseInfo.iir && !logseq.baseInfo.effect) {
    return registerGraphWindow();
  }

  try {
    return await registerGraphSidebar();
  } catch (error) {
    console.warn("Local graph sidebar unavailable; using the graph window", error);
    return registerGraphWindow();
  }
}
