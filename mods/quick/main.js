import { View, div } from "gpui-kit";
import { checking, closeOverlay, exec, focused, home, notify, props, run, spaces, terminals } from "herdr";

const TITLES = { claude: "Quick Claude", codex: "Quick Codex" };

export default class Quick extends View {
  init(_props, cx) {
    const overlay = props()?.overlay;
    if (checking()) return;
    const here = focused();
    const at = here?.terminal;
    const term = terminals().find(t => t.address === at);
    if (here?.pane === null && term?.name?.startsWith("quick-")) {
      const local = spaces().filter(s => (s.machine ?? null) === null);
      const space = local.find(s => s.active) ?? local[0];
      if (space && !space.active) run("space.select", { id: space.id });
      run("terminal.keep", { terminal: at });
      run("overlay.close", { id: "terminal-peek" });
      closeOverlay(overlay);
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
      const peek = () => {
        if (terminals().some(t => t.address === address)) {
          run("terminal.peek", { terminal: address, escape: "close" });
        } else if (Date.now() < deadline) {
          cx.timer.after(100, peek);
          return;
        } else {
          notify({ title: `${title} never appeared`, body: address, level: "error" });
        }
        closeOverlay(overlay);
      };
      cx.timer.after(0, peek);
    });
  }

  render() { return div(); }
}
