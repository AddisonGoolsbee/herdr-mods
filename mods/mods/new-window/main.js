import { View, div } from "gpui-kit";
import { closeOverlay, props, run } from "herdr";

export default class NewWindow extends View {
  init() {
    const overlay = props()?.overlay;
    if (overlay) closeOverlay(overlay);
    run("window.new");
  }

  render() {
    return div();
  }
}
