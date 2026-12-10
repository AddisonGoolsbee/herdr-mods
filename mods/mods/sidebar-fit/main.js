import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { layout, props, run, shared, setShared, theme, updates, window } from "herdr";

const icon = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

export default class Sidebar extends View {
  render() {
    const t = theme();
    const sidebar = layout()?.children?.find(node => node.id === "sidebar");
    if (!sidebar) return div();
    const width = sidebar.size.px;
    const narrow = width < 160;
    const win = window();
    const lights = win.platform === "macos" && !win.fullscreen;
    const toggle = () => {
      const key = `sidebar.width:${win.id}`;
      if (!narrow) setShared(key, width);
      setShared("sidebar.collapsed", !narrow);
      run("layout.resize", { id: "sidebar", px: narrow ? (shared(key) ?? 268) : sidebar.min });
    };
    const button = (id, label, glyph, action) => h_flex().id(id).size(22).flex_none().items_center().justify_center().rounded(4)
      .tooltip(label).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(action).child(icon(glyph, 14));
    const fold = () => button("sidebar-toggle", narrow ? "Expand sidebar" : "Narrow sidebar", narrow ? "chevron-right" : "sidebar", toggle);
    if (!props()?.footer) {
      const bar = h_flex().size_full().bg(t.chrome).items_center();
      if (narrow) return bar;
      return bar.pl(lights ? 76 : 5).pr(2).gap(2)
        .child(h_flex().flex_1().min_w(0).items_center().gap(4).overflow_hidden()
          .child(image("frame/welcome/herdr.png").size(16).flex_none().rounded(4))
          .child(div().min_w(0).truncate().font_semibold().text_color(t.foreground).child("Herdr")))
        .child(button("search", "Search", "search", () => run("mod.open", { name: "picker" })))
        .child(fold());
    }
    const row = (id, label, glyph, action) => h_flex().id(id).h(22).flex_1().min_w(0).px(3).gap(4).items_center().rounded(4)
      .tooltip(label).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(action)
      .child(icon(glyph, 14)).child(div().min_w(0).whitespace_nowrap().overflow_hidden().child(label));
    return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(2).text_size(12)
      .child(h_flex().h(22).flex_none().items_center()
        .child(row("settings", "Settings", "settings", () => run("app.settings"))
          .when(Boolean(updates().app.ready), el => el.child(div().size(5).flex_none().rounded_full().bg(t.accent))))
        .when(narrow, el => el.child(fold())))
      .child(h_flex().h(22).flex_none().items_center().child(row("machine", "Add machine", "plus", () => run("mod.open", { name: "machine-add" }))));
  }
}
