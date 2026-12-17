import { View, div } from "gpui-kit";
import { checking, closeOverlay, exec, focused, home, notify, props, run, terminals } from "herdr";

const TITLES = { claude: "Quick Claude", codex: "Quick Codex" };

export default class Quick extends View {
  init(_props, cx) {
    const overlay = props()?.overlay;
    if (checking()) return;
    const at = focused()?.terminal;
    const agent = terminals().find(t => t.address === at)?.program?.key === "codex" ? "codex" : "claude";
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
