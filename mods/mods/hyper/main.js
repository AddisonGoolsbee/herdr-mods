import { View, div } from "gpui-kit";
import { shared, run, openOverlay, closeOverlay, props } from "herdr";

const FRESH = 6000;

export default class Hyper extends View {
  init() {
    const overlay = props().overlay;
    if (Date.now() - (shared("hyper")?.beat ?? 0) < FRESH) run("hyper-queue.next");
    else openOverlay({ kind: "window", key: "hyper-queue", at: { x: 6, y: 141 }, width: 330, height: 0.8, mod: "hyper-queue" });
    closeOverlay(overlay);
  }

  render() {
    return div();
  }
}
