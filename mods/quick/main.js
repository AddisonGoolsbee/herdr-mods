import { View, div } from "gpui-kit";
import { checking, closeOverlay, exec, focused, home, notify, props, run, spaces, terminals } from "herdr";

const TITLES = { claude: "Quick Claude", codex: "Quick Codex" };
const SPACE = "spquick";

export default class Quick extends View {
  init(_props, cx) {
    const overlay = props()?.overlay;
    if (checking()) return;
    const here = focused();
    const at = here?.terminal;
    const term = terminals().find(t => t.address === at);
    if (here?.pane === null && term?.name?.startsWith("quick-")) {
      const local = spaces().filter(s => (s.machine ?? null) === null && s.id !== SPACE);
      const space = local.find(s => s.active) ?? local[0];
      if (!space) {
        notify({ title: "No local space to keep the quick agent in", body: at, level: "error" });
        closeOverlay(overlay);
        return;
      }
      cx.spawn(async () => {
        const result = await exec(`${home()}/agent-config/bin/herdr-quick`, ["keep", at, space.id], { timeout: 10000 })
          .catch(error => ({ code: -1, stderr: String(error) }));
        if (result.code !== 0) {
          notify({ title: "Couldn't keep the quick agent", body: result.stderr.trim(), level: "error" });
          closeOverlay(overlay);
          return;
        }
        const tab = result.stdout.trim();
        run("overlay.close", { id: "terminal-peek" });
        const deadline = Date.now() + 5000;
        const show = () => {
          if (spaces().find(s => s.id === space.id)?.tabs?.some(t => t.id === tab)) {
            run("space.select", { id: space.id });
            run("tab.select", { id: tab });
          } else if (Date.now() < deadline) {
            cx.timer.after(100, show);
            return;
          }
          closeOverlay(overlay);
        };
        cx.timer.after(0, show);
      });
      return;
    }
    const agent = term?.program?.key === "codex" ? "codex" : "claude";
    const title = TITLES[agent];
    cx.spawn(async () => {
      const result = await exec(`${home()}/agent-config/bin/herdr-quick`, ["take", agent], { timeout: 60000 })
        .catch(error => ({ code: -1, stderr: String(error) }));
      if (result.code !== 0) {
        notify({ title: `${title} failed to start`, body: result.stderr.trim(), level: "error" });
        closeOverlay(overlay);
        return;
      }
      const address = result.stdout.trim();
      const deadline = Date.now() + 10000;
      let peeked = false;
      const peek = () => {
        if (!peeked && terminals().some(t => t.address === address)) {
          run("terminal.peek", { terminal: address, escape: "close" });
          peeked = true;
        }
        const space = spaces().find(s => s.id === SPACE);
        if (space && space.name !== "Quick") run("space.rename", { id: SPACE, name: "Quick" });
        if (peeked && space) {
          closeOverlay(overlay);
        } else if (Date.now() < deadline) {
          cx.timer.after(100, peek);
        } else {
          notify({ title: `${title} never appeared`, body: address, level: "error" });
          closeOverlay(overlay);
        }
      };
      cx.timer.after(0, peek);
    });
  }

  render() { return div(); }
}
