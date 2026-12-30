// A pane's pinned text and links, between its header and its terminal:
//   { "tab": "active", "pane": { "strip": { "content": { "mod": "pins" }, "min_height": 480 } } }
// Pins are the terminal's `pins` label, a JSON list of Markdown strings (~/agent-config/bin/herdr-pin).
// Shows `lines` lines and scrolls through the rest.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { terminals, props, theme, hc } from "herdr";

const LINE = 17;

function read(terminal) {
  const label = terminals().find((t) => t.address === terminal)?.labels?.pins;
  return label ? JSON.parse(label) : [];
}

export default class Pins extends View {
  init() {
    this.hovered = null;
  }

  unpin(text) {
    const { terminal } = props();
    const rest = read(terminal).filter((p) => p !== text);
    hc(["label", terminal, `pins=${rest.length ? JSON.stringify(rest) : ""}`]);
  }

  row(t, text, i) {
    return h_flex()
      .id(`pin-${i}`)
      .w_full().relative().items_start()
      .on_hover((on, cx) => { this.hovered = on ? i : this.hovered === i ? null : this.hovered; cx.notify(); })
      .child(div().flex_1().min_w(0).child(TextView.markdown(`pin-text-${i}`, text).raw_html(false).selectable(true)))
      .when(this.hovered === i, (el) => el.child(div()
        .id(`unpin-${i}`)
        .absolute().top(0).right(0).h(LINE).px(3).flex().items_center().rounded(4)
        .bg(t.surface).text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip("Unpin")
        .on_click((_e, cx) => { cx.stop_propagation(); this.unpin(text); })
        .child(svg("mods/pins/close.svg").size(12))));
  }

  render() {
    const pins = read(props()?.terminal);
    if (!pins.length) return div();
    const t = theme();
    return div()
      .id("pins")
      .w_full().max_h(LINE * (props().lines ?? 5) + 5).overflow_y_scroll()
      .bg(t.surface).border_b(1).border_color(t.border)
      .text_size(12).line_height(`${LINE}px`).text_color(t.foreground)
      .child(v_flex().w_full().px(10).py(2).children(pins.map((text, i) => this.row(t, text, i))));
  }
}
