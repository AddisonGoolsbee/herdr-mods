import { View, div } from "gpui-kit";
import { exec, home, props, run, closeOverlay, notify, terminals } from "herdr";

export default class QuickCodex extends View {
  init(_props, cx) {
    const overlay = props()?.overlay;
    cx.spawn(async () => {
      const result = await exec(`${home()}/agent-config/bin/qcodex`, ["take"]);
      if (result.code !== 0) {
        notify({ title: "Quick Codex failed to start", body: result.stderr.trim(), level: "error" });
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
          notify({ title: "Quick Codex never appeared", body: address, level: "error" });
        }
        closeOverlay(overlay);
      };
      cx.timer.after(0, peek);
    });
  }

  render() { return div(); }
}
