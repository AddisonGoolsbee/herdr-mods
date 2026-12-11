// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "glow-pane" } } } }
// Shows the program's icon (the app's program table), the agent's name, the running
// command or the terminal's title, the folder, and the agent's status; buttons split, minimize, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane, and grow it if minimized.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, machines, terminals, props, run, theme, home, appHome, layout, shared, setShared, exec, hc, readTextFile } from "herdr";
import * as fs from "fs/promises";

const CLAUDE_COLORS = {
  red: "#dc2626", blue: "#2563eb", green: "#16a34a", yellow: "#ca8a04",
  purple: "#9333ea", orange: "#ea580c", pink: "#db2777", cyan: "#0891b2",
};

// One poll per interval across every header copy; results go to shared("claude.meta").
// Each window has its own runtime, so windows share the collector's last result
// through its file and run it only when that is stale.
const poll = { at: 0 };
const FRESH_MS = 2500;

function refreshClaude(cx) {
  const now = Date.now();
  if (now - poll.at < FRESH_MS) return;
  poll.at = now;
  const remote = machines().filter((m) => m.name && m.layout === "ready").map((m) => m.name);
  cx.spawn(async () => {
    let out = null;
    try {
      out = JSON.parse(await fs.readFile(`${home()}/.cache/herdr-claude-meta.out.json`, "utf8"));
    } catch {}
    if (!(now - out?.at < FRESH_MS)) {
      // Windows' timers fire together: the last to write its token collects.
      const dir = `${appHome()}/cache`;
      const token = `${now}-${Math.random()}`;
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(`${dir}/glow-pane-claim`, token);
      if ((await fs.readFile(`${dir}/glow-pane-claim`, "utf8")) !== token) return;
      const r = await exec("python3", ["-I", `${appHome()}/mods/glow-pane/claude-meta.py`, ...remote]);
      if (r.code !== 0) return;
      out = JSON.parse(r.stdout);
    }
    if (JSON.stringify(out.meta) !== JSON.stringify(shared("claude.meta") ?? {})) setShared("claude.meta", out.meta);
  });
}

// Canonical pane numbers from ~/agent-config/bin/herdr-pane-numbers, shown before the name. Headers read its file
// at most once a second, and run it when a pane has no number yet.
const numbering = { at: 0, running: false };

function refreshNumbers(cx) {
  const now = Date.now();
  if (now - numbering.at < 1000) return;
  numbering.at = now;
  cx.spawn(async () => {
    let numbers = {};
    try {
      numbers = JSON.parse(await fs.readFile(`${home()}/.local/state/herdr-pane-numbers.json`, "utf8"));
    } catch {}
    if (panes().some((p) => p.terminal && !(p.terminal in numbers)) && !numbering.running) {
      numbering.running = true;
      const r = await exec(`${home()}/agent-config/bin/herdr-pane-numbers`, []);
      numbering.running = false;
      if (r.code === 0) numbers = JSON.parse(r.stdout);
    }
    if (JSON.stringify(numbers) !== JSON.stringify(shared("pane.numbers") ?? {})) setShared("pane.numbers", numbers);
  });
}

const hosts = { loading: false };

function loadHosts(cx) {
  if (hosts.loading) return;
  hosts.loading = true;
  cx.spawn(async () => {
    const inventory = await readTextFile(`${home()}/agent-config/hosts.json`);
    if (!inventory) return;
    const here = (await exec("hostname", ["-s"])).stdout.trim();
    setShared("glow-pane.hosts", Object.fromEntries(JSON.parse(inventory).hosts.filter(h => h.herdr).map(h => [h.hostname === here ? "" : h.herdr, h.name])));
  });
}

function hostOf(terminal) {
  const machine = terminal?.includes("/") ? terminal.split("/")[0] : "";
  return (shared("glow-pane.hosts") ?? {})[machine] ?? machine;
}

// When each terminal entered its current status; done and idle count as one state.
const SINCE_KEY = "glow-pane.since";
const since = JSON.parse(window.localStorage.getItem(SINCE_KEY) ?? "{}");

const pending = new Set();

function save() {
  window.localStorage.setItem(SINCE_KEY, JSON.stringify(since));
}

// hc's status_ms moves with every working message, so it only dates the quiet states.
function stateSince(cx, terminal, status) {
  const state = status === "done" ? "idle" : status;
  const seen = since[terminal];
  if (seen?.state === state && seen.at) return seen.at;
  if (seen?.state !== state) {
    since[terminal] = { state, at: seen ? Date.now() : null };
    save();
  }
  if (state !== "working" && !pending.has(terminal)) {
    pending.add(terminal);
    cx.spawn(async () => {
      const r = await hc(["get", terminal]);
      pending.delete(terminal);
      const ms = r.code === 0 ? JSON.parse(r.stdout).status_ms : null;
      if (!ms || since[terminal]?.state !== state || since[terminal].at === ms) return;
      since[terminal].at = ms;
      save();
      setShared("glow-pane.since", Date.now());
    });
  }
  return since[terminal].at;
}

function elapsed(at) {
  const m = Math.floor((Date.now() - at) / 60000);
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}

// Match the first visible tab frame, including the active child of a stack.
function paneFrame(node) {
  if (!node || node.hidden) return null;
  if (node.content?.tab && node.content.pane) return node.content.pane;
  let children = node.children ?? [];
  if (node.type === "stack") {
    const visible = children.filter(child => !child.hidden);
    children = [visible.find(child => child.id === node.active) ?? visible[0]];
  }
  for (const child of children) {
    const frame = paneFrame(child);
    if (frame) return frame;
  }
  return null;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  return cwd === home() ? "~" : cwd.split("/").filter(Boolean).pop() ?? "/";
}

function agentTitle(p) {
  const title = p.title?.replace(/^[^\p{L}\p{N}]+/u, "").trim();
  return title && title !== p.terminal && title !== p.program?.name ? title : null;
}

function command(terminal) {
  const argv = terminals().find((t) => t.address === terminal)?.foreground?.argv;
  return argv?.length ? [argv[0].split("/").pop(), ...argv.slice(1)].join(" ") : null;
}

export default class Pane extends View {
  init(_props, cx) {
    this.hovered = false;
    refreshClaude(cx);
    refreshNumbers(cx);
    loadHosts(cx);
    cx.timer.every(3000, (cx) => { refreshClaude(cx); refreshNumbers(cx); });
    cx.timer.every(30000, (cx) => cx.notify());
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .h_full().flex_none().px(3).flex().items_center()
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/glow-pane/${icon}.svg`).size(14));
  }

  render(cx) {
    const t = theme();
    const p = this.me();
    if (!p) return div();
    const claude = (shared("claude.meta") ?? {})[p.terminal];
    const titled = Boolean(p.program?.agent || claude);
    const name = titled ? claude?.name || agentTitle(p) || p.program.name
      : ((p.program?.agent || p.program?.shell) && p.program.name) || command(p.terminal) || p.title || p.program?.name || "shell";
    const tint = CLAUDE_COLORS[claude?.color] ?? null;
    const pic = icon(p.program, 14, t.dim);
    const st = p.status;
    const pane = p.pane;
    const bottom = paneFrame(layout())?.header?.position === "bottom";
    const needsAttention = st === "blocked" || st === "error";
    shared("glow-pane.since");
    const at = st === "working" && claude ? Date.parse(claude.prompt) || null
      : st && p.terminal ? stateSince(cx, p.terminal, st) : null;
    const host = hostOf(p.terminal);
    const number = (shared("pane.numbers") ?? {})[p.terminal];
    if (p.terminal && number == null) refreshNumbers(cx);
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .relative()
      .bg(t.background)
      .when(bottom, el => el.border_t(1))
      .when(!bottom, el => el.border_b(1))
      .border_color(needsAttention ? t.blocked : t.border)
      .text_size(12)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => { run("pane.focus", { pane }); run("pane.restore", { pane }); })
      .when(needsAttention, el => el.child(div().absolute().inset_0().bg(t.blocked).opacity(0.45)))
      .child(h_flex().flex_1().min_w(0).overflow_hidden().gap(8).items_center()
      .when(number != null, (el) => el.child(div().flex_none().text_size(11).font_semibold().text_color(t.dim).child(String(number))))
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().truncate().font_medium().text_color(t.foreground)
        .when(titled, el => el.flex_initial().min_w(0).font_semibold().tooltip(name))
        .when(!titled, el => el.flex_none().max_w(260))
        .when(Boolean(tint), el => el.px(6).h(18).flex().items_center().rounded(5).bg(tint + "33").border_1().border_color(tint).font_semibold())
        .child(name))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(div().flex_initial().min_w(0).truncate().text_color(t.dim).tooltip(p.cwd ?? "").child(folder(p.cwd)))
        .when(Boolean(p.branch), el => el.child(div().flex_initial().min_w(0).truncate().text_color(t.dim).opacity(0.75).tooltip(p.branch ?? "").child(p.branch))))
      .when(Boolean(host), el => el.child(div().flex_none().px(5).h(16).flex().items_center().rounded(4).border_1().border_color(t.border).text_size(10.5).text_color(t.dim).child(host)))
      .when(st === "idle" || st === "done", el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(at ? `idle ${elapsed(at)}` : "idle")))
      .when(Boolean(at) && st !== "idle" && st !== "done", el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(elapsed(at))))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done))))
      // Reversed so a narrow pane clips buttons from the left and the close button goes last.
      .when(this.hovered, el => el.child(div().flex().flex_row_reverse().h_full().min_w(0).overflow_hidden().items_center()
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-m-${pane}`, "minimize", "pane.minimize", { pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))));
  }
}
