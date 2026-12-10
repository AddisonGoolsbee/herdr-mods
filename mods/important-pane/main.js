import { View, div } from "gpui-kit";
import { appHome, checking, closeOverlay, exec, focused, notify, props } from "herdr";

export default class ImportantPane extends View {
  init(_props, cx) {
    if (checking()) return;
    const { pane, tab } = focused() ?? {};
    const overlay = props().overlay;
    cx.spawn(async () => {
      try {
        if (pane) {
          const result = await exec("/usr/bin/python3", ["-IS", `${appHome()}/mods/important-pane/toggle.py`, tab, pane]);
          if (result.code !== 0) throw new Error(result.stderr.trim());
        }
      } catch (error) {
        notify({ title: "Could not mark pane", body: String(error), level: "error" });
      } finally {
        cx.timer.after(0, () => closeOverlay(overlay));
      }
    });
  }

  render() {
    return div();
  }
}
