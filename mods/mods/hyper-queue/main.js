import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, readTextFile, writeTextFile, home, run, shared, setShared, setAgentOrder, nextCommand, theme, notify, props, closeOverlay } from "herdr";

const DIR = `${home()}/.local/state/hyper`;
const RANK = `${DIR}/rank.json`;
const BOOST = `${DIR}/boost.json`;
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const SHOWN = new Set(["quick", "review", "unlock"]);
const STEP = 4;
const HISTORY = 30;
const byId = (a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0);
const ago = (s) => (s < 90 ? `${Math.round(s)}s` : `${Math.round(s / 60)}m`);

export default class HyperQueue extends View {
  init(_props, cx) {
    this.overlay = props()?.overlay;
    this.rank = null;
    this.boost = {};
    this.writing = 0;
    this.chain = Promise.resolve();
    this.current = null;
    this.history = [];
    this.first = true;
    this.loading = false;
    this.swallow = 0;
    this.beat();
    this.load(cx);
    cx.timer.every(5000, (cx) => this.load(cx));
    cx.timer.every(3000, () => this.beat());
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        try {
          if (c === "next") this.next();
          if (c === "back") this.back();
          if (c === "up") this.bump(this.current, 1);
          if (c === "down") this.bump(this.current, -1);
          if (c === "close") this.shut();
        } catch (e) {
          notify({ title: "Hyper", body: String(e.message ?? e), level: "error" });
        }
        cx.notify();
      }
    });
  }

  async close() {
    setShared("hyper", { beat: 0 });
  }

  shut() {
    run("overlay.close");
    closeOverlay(this.overlay);
  }

  beat() {
    setShared("hyper", { beat: Date.now() });
  }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const rank = await readTextFile(RANK);
        this.rank = rank ? JSON.parse(rank) : null;
        await this.chain;
        const boost = await readTextFile(BOOST);
        if (!this.writing) this.boost = boost ? JSON.parse(boost) : {};
        if (this.first) {
          this.first = false;
          const q = this.order().next;
          if (q.length) this.show(q[0].address);
        }
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  order() {
    const items = new Map((this.rank?.items ?? []).map((i) => [i.terminal, i]));
    const plain = (a) => items.get(a.address)?.rank ?? 1e3;
    const boosted = (a) => plain(a) - STEP * (this.boost[a.address] ?? 0);
    const sort = (a, b) => plain(a) - plain(b) || byId(a, b);
    const sortNext = (a, b) => boosted(a) - boosted(b) || byId(a, b);
    const next = [], running = [], rest = [];
    for (const a of agents()) {
      const item = items.get(a.address);
      const row = { ...a, kind: item?.kind ?? null, reason: item?.reason ?? null };
      if (a.status === "working") running.push(row);
      else if (SHOWN.has(item?.kind)) next.push(row);
      else rest.push(row);
    }
    return { next: next.sort(sortNext), running: running.sort(sort), rest: rest.sort(sort) };
  }

  show(addr) {
    this.current = addr;
    run("terminal.peek", { terminal: addr });
  }

  go(addr) {
    if (this.current && this.current !== addr) this.history = [...this.history, this.current].slice(-HISTORY);
    this.show(addr);
  }

  next() {
    const q = this.order().next;
    if (!q.length) return notify({ title: "Hyper", body: "Nothing worth a look right now", level: "info", timeout: 3 });
    const i = q.findIndex((a) => a.address === this.current);
    this.go(q[(i + 1) % q.length].address);
  }

  back() {
    const live = new Set(agents().map((a) => a.address));
    let target = null;
    while (this.history.length && !target) {
      const a = this.history.pop();
      if (live.has(a)) target = a;
    }
    if (target) this.show(target);
  }

  bump(addr, delta) {
    if (!addr || !this.order().next.some((a) => a.address === addr)) return;
    const points = (this.boost[addr] ?? 0) + delta;
    this.boost = { ...this.boost };
    if (points === 0) delete this.boost[addr];
    else this.boost[addr] = points;
    this.writing++;
    this.chain = this.chain
      .then(async () => {
        const text = await readTextFile(BOOST);
        const disk = text ? JSON.parse(text) : {};
        const next = (disk[addr] ?? 0) + delta;
        if (next === 0) delete disk[addr];
        else disk[addr] = next;
        await writeTextFile(BOOST, JSON.stringify(disk), text);
        this.boost = disk;
      })
      .catch((e) => notify({ title: "Hyper", body: `saving points failed: ${String(e?.message ?? e)}`, level: "error" }))
      .finally(() => {
        this.writing--;
      });
  }

  link(t, id, label, color, onClick) {
    return div().id(id).flex_none().px(3).cursor_pointer().text_color(color).hover((el) => el.text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.swallow = Date.now();
        onClick();
        cx.notify();
      })
      .child(label);
  }

  section(t, label, count) {
    return div().px(10).pt(10).pb(4).text_size(9).text_color(t.dim).child(`${label} · ${count}`);
  }

  row(t, a, n, boostable) {
    const picked = a.address === this.current;
    const working = a.status === "working";
    const pts = this.boost[a.address] ?? 0;
    const why = a.reason ? `${a.kind} · ${a.reason}` : a.kind ? a.kind : "not ranked yet";
    return h_flex()
      .id(`hq-${a.address}`)
      .px(10)
      .py(6)
      .gap(6)
      .items_start()
      .cursor_pointer()
      .bg(picked ? t.selected : t.surface)
      .hover((el) => el.bg(t.hover))
      .on_click((_e, cx) => {
        if (Date.now() - this.swallow < 100) return;
        this.go(a.address);
        cx.notify();
      })
      .child(div().w(14).flex_none().text_size(10).text_color(t.dim).child(String(n)))
      .child(div().w(12).flex_none().text_color(t[a.status] ?? t.dim).when(working, (el) => el.frames(SPIN, 90)).child(working ? SPIN[0] : a.status === "idle" ? "○" : "●"))
      .child(
        v_flex()
          .flex_1()
          .child(div().truncate().font_semibold().text_color(t.foreground).child(a.title || a.tab_name))
          .child(div().truncate().text_size(10).text_color(t.dim).child(`${a.space_name} / ${a.tab_name}`))
          .child(div().truncate().text_size(10.5).text_color(t.muted).child(why)),
      )
      .when(boostable, (el) =>
        el.child(
          h_flex().flex_none().items_center()
            .child(this.link(t, `dn-${a.address}`, "−", t.dim, () => this.bump(a.address, -1)))
            .child(div().w(16).flex_none().text_size(10).text_color(pts > 0 ? t.ansi2 : pts < 0 ? t.ansi1 : t.dim).child(pts > 0 ? `+${pts}` : String(pts)))
            .child(this.link(t, `up-${a.address}`, "+", t.dim, () => this.bump(a.address, 1))),
        ),
      );
  }

  render() {
    const t = theme();
    const o = this.order();
    setAgentOrder([...o.next, ...o.running, ...o.rest].map((a) => a.address));
    const rk = this.rank;
    const age = rk ? Date.now() / 1000 - rk.ranked_at : null;
    const status = !rk || !rk.ranked_at
      ? { text: rk?.error ? `never ranked: ${rk.error}` : "not ranked yet", color: rk?.error ? t.ansi1 : t.dim }
      : rk.status === "error"
        ? { text: `ranking failed, showing the order from ${ago(age)} ago: ${rk.error}`, color: t.ansi1 }
        : { text: `ranked ${ago(age)} ago`, color: t.dim };
    const list = v_flex().id("hq-list").flex_1().overflow_scroll();
    list.child(this.section(t, "NEXT", o.next.length));
    if (!o.next.length) list.child(div().px(10).py(4).text_color(t.dim).child("nothing worth a look"));
    o.next.forEach((a, i) => list.child(this.row(t, a, i + 1, true)));
    list.child(this.section(t, "RUNNING", o.running.length));
    o.running.forEach((a, i) => list.child(this.row(t, a, o.next.length + i + 1, false)));
    list.child(this.section(t, "REST", o.rest.length));
    o.rest.forEach((a, i) => list.child(this.row(t, a, o.next.length + o.running.length + i + 1, false)));
    return v_flex()
      .id("hyper-queue")
      .size_full()
      .bg(t.surface)
      .text_size(11)
      .child(
        h_flex().px(12).py(10).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().font_semibold().text_color(t.foreground).child("Hyper"))
          .child(div().flex_1())
          .child(
            div().id("hq-close").px(6).cursor_pointer().text_color(t.muted).hover((el) => el.text_color(t.foreground))
              .on_click(() => this.shut())
              .child("✕"),
          ),
      )
      .child(list)
      .child(div().px(10).py(4).border_t(1).border_color(t.border).text_size(9).text_color(t.dim).child("⌃⌥⇧⌘↩ next · ⌥⌘↩ back · ⌥⇧⌘↑ +1 · ⌥⇧⌘↓ −1"))
      .child(div().px(10).pb(6).text_size(10).text_color(status.color).child(status.text));
  }
}
