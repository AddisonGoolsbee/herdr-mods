// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder. Machine headers drag too.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, exec, hc, home, readTextFile, theme, shared, setShared, watchFolder, window, layout } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
// Each machine's quick agents (Hyper+T), one tab apiece, listed below every machine.
const QUICK = /(^|\/)spquick$/;

const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

export default class Spaces extends View {
  init(_props, cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Set(); // local repos' git folders
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.loaded = new Set(); // machines whose first layout was read: spaces it brought were there before
    this.born = {};
    this.drag = null;
    this.machines = [];
    this.machineNames = new Map();
    this.hostOrder = [];
    this.machineDrag = null;
    this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
    for (const state of Object.values(this.reconnecting)) state.busy = false;
    this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    this.refreshMachines(cx);
    cx.timer.every(3000, cx => this.refreshMachines(cx));
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  adopt() {
    for (const m of machines()) {
      if (m.layout !== "ready" || this.loaded.has(m.name)) continue;
      this.loaded.add(m.name);
      for (const s of spaces()) if ((s.machine ?? null) === m.name) this.shown.add(s.id);
    }
  }

  checkNew(cx) {
    this.adopt();
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      const inventory = await readTextFile(`${home()}/agent-config/hosts.json`);
      const hosts = inventory ? JSON.parse(inventory).hosts.filter(h => h.herdr) : [];
      if (hosts.length && !this.hostname) this.hostname = (await exec("hostname", ["-s"])).stdout.trim();
      this.machineNames = new Map(hosts.map(h => [h.hostname === this.hostname ? null : h.herdr, h.name]));
      this.hostOrder = hosts.map(h => h.hostname === this.hostname ? null : h.herdr);
      cx.notify();
    });
  }

  // The order dragged into place, then the rest in hosts.json order.
  machineOrder(names) {
    const rank = m => { const i = this.hostOrder.indexOf(m); return i === -1 ? this.hostOrder.length : i; };
    const byHosts = [...names].sort((a, b) => rank(a) - rank(b));
    const saved = (shared("machines.order") ?? []).filter(m => names.includes(m));
    return [...saved, ...byHosts.filter(m => !saved.includes(m))];
  }

  dropMachine() {
    const d = this.machineDrag;
    this.machineDrag = null;
    if (!d || d.over === d.m || !this.machineList?.includes(d.over)) return;
    const list = this.machineList, order = list.filter(k => k !== d.m);
    order.splice(order.indexOf(d.over) + (list.indexOf(d.m) < list.indexOf(d.over) ? 1 : 0), 0, d.m);
    setShared("machines.order", order);
  }

  machineName(id) {
    return this.machineNames.get(id) ?? id ?? "This computer";
  }

  lineStatus(machine) {
    const state = machine?.state ?? "asleep";
    if (state === "connecting") return { text: "Reconnecting…", color: "working" };
    const ms = machine?.since_ms ? Date.now() - machine.since_ms : 0;
    const since = ms < 60000 ? "" : ms < 3600000 ? ` ${Math.floor(ms / 60000)}m` : ` ${Math.floor(ms / 3600000)}h`;
    const text = state === "unreachable" ? "Offline" : state.replace(/_/g, " ");
    return { text: text[0].toUpperCase() + text.slice(1) + since, color: "blocked", why: machine?.why };
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) this.unsure.add(key);
        this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
        }
      } catch {}
      this.watching.delete(repo);
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    this.adopt();
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed, stars) {
    const all = this.ordered();
    const rows = all.filter(r => !QUICK.test(r.w.id));
    const quick = all.filter(r => QUICK.test(r.w.id)).sort((a, b) => (a.w.machine ? 1 : 0) - (b.w.machine ? 1 : 0));
    this.visibleSpaces = [];
    const draw = (r) => {
      this.visibleSpaces.push(r.w.id);
      return this.row(r, t, collapsed, stars.has(r.w.id));
    };
    const remote = [...new Set([...this.machines.map(m => m.name), ...[...rows.map(r => r.w.machine).filter(Boolean), ...Object.keys(this.reconnecting)].sort()])];
    this.hasMachineHeaders = remote.length > 0;
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(20).flex_none().px(3).items_center().text_size(12).text_color(t.dim).child("Loading…");
    const body = this.machineGroups(t, collapsed, rows, remote, draw, loading, loadingRow);
    if (!quick.length) return body;
    const title = w => w.machine ? `${w.name} · ${this.machineName(w.machine)}` : w.name;
    return [...body, div().h(1).my(2).flex_none().bg(t.border), ...quick.map(r => draw({ ...r, title: title(r.w) }))];
  }

  machineGroups(t, collapsed, rows, remote, draw, loading, loadingRow) {
    if (!remote.length) return loading(null) && !rows.length ? [loadingRow(null)] : rows.map(draw);
    const machineNames = this.machineOrder([null, ...remote]);
    this.machineList = machineNames;
    const drag = this.machineDrag;
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const title = this.machineName(m);
      const status = connected || rebuilt || login || !machine ? null : this.lineStatus(machine);
      const head = h_flex().relative().id(`machine-${m ?? "local"}`).h(20).flex_none().px(3).gap(4).items_center().overflow_hidden().text_size(11).font_semibold().text_color(t.muted)
        .when(drag?.m === m && drag.over !== m, el => el.opacity(0.5))
        .when(Boolean(drag) && drag.over === m && drag.m !== m, el => el.child(div().absolute().left(0).right(0).h(2).bg(t.accent)
          .map(line => machineNames.indexOf(drag.m) < machineNames.indexOf(m) ? line.bottom(0) : line.top(0))))
        .on_mouse_down("left", () => { this.machineDrag = { m, over: m }; })
        .on_mouse_move((_e, cx) => {
          const d = this.machineDrag;
          if (d && d.over !== m) { d.over = m; cx.notify(); }
        })
        .tooltip(login ? `${title} needs a login: run ${login}` : m ? `${title} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : title)
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .child(div().flex_1().min_w(0).whitespace_nowrap().overflow_hidden().child(title))
        .when(Boolean(status), el => el.child(div().id(`machine-status-${m}`).flex_none().font_normal().text_color(t[status.color])
          .tooltip(status.why ? `${title}: ${status.why}` : `${title}: ${status.text}`).child(status.text)))
        .when(!collapsed, el => el.when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : status?.color === "working" ? t.working : t.blocked))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(22).flex_none().px(3).gap(4).items_center().rounded(4)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .tooltip(`New space on ${title}`)
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .child(svg("mods/workspace-chrome/plus.svg").size(14).flex_none())
        .child(div().min_w(0).whitespace_nowrap().overflow_hidden().child("New space"));
      if (!collapsed && rebuilt) return [head];
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const shown = mine.map(r => draw(r).when(Boolean(status), el => el.opacity(0.5)));
      return [head, ...guidance, ...(folded ? [] : mine.length ? shown : [loading(m) ? loadingRow(m) : empty])];
    });
  }

  select(id, starred) {
    setShared(`space.starRow:${window().id}`, starred ? id : null);
    run("space.select", { id });
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const same = (a) => a.toLowerCase() === name.toLowerCase();
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    // What doesn't fit beside the name wraps onto a clipped second line. The empty
    // first child lets the real first one wrap too: a line's first item never does.
    return h_flex()
      .flex_1()
      .min_w(0)
      .h(18)
      .overflow_hidden()
      .flex_wrap()
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .child(div().flex_none().h(18))
      .when(Boolean(where), (el) => el.child(div().flex_1().min_w(32).text_right().truncate().child(where)))
      .when(g.ahead > 0 || g.behind > 0, (el) => el.child(h_flex().flex_none().gap(5)
        .when(g.ahead > 0, (el) => el.child(div().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
        .when(g.behind > 0, (el) => el.child(div().text_color(t.ansi1).child(`\u2193${g.behind}`)))));
  }

  draggable(row, w, i, t, copy) {
    const accepts = drag => drag?.copy === copy && (copy || drag.machine === w.machine);
    const drag = this.drag;
    return row
      .when(accepts(drag) && drag.id === w.id && drag.over !== w.id, (el) => el.opacity(0.5))
      .when(accepts(drag) && drag.over === w.id && drag.id !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .map(line => drag.index < i ? line.bottom(0) : line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.drag = { id: w.id, machine: w.machine, copy, index: i, over: w.id };
      })
      .on_mouse_move((_e, cx) => {
        const drag = this.drag;
        const over = accepts(drag) ? w.id : null;
        if (drag && drag.over !== over) {
          drag.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const drag = this.drag;
        this.drag = null;
        if (!accepts(drag) || drag.over !== w.id) return;
        if (drag.id === w.id) this.select(w.id, copy);
        else if (copy) {
          const stars = [...(shared("space.starred") ?? [])];
          const from = stars.indexOf(drag.id), to = stars.indexOf(w.id);
          if (from !== -1 && to !== -1) {
            stars.splice(from, 1);
            stars.splice(to, 0, drag.id);
            setShared("space.starred", stars);
          }
        } else {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: drag.id, index: index + 1 });
        }
        cx.notify();
      });
  }

  row({ w, i, g, tree, title = w.name }, t, collapsed, starred, copy = false) {
    const id = `${copy ? "starred" : "space"}-${w.id}`;
    const selected = w.active && (copy === (w.id === this.starRow) || (copy && !this.visibleSpaces.includes(w.id)));
    const color = (shared("space.colors") ?? {})[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    const label = `${starred ? "Unstar" : "Star"} ${w.name}`;
    const stop = (_e, cx) => cx.stop_propagation();
    return v_flex().relative().id(id).px(3).h(copy ? 20 : 22).flex_none().justify_center().rounded(4)
      .tooltip(copy ? `${w.name} · ${this.machineName(w.machine ?? null)}` : title)
      .when(selected && !w.flagged, el => el.bg(t.selected))
      .when(Boolean(w.flagged), el => el.bg(selected ? "#22c55e8c" : "#22c55e59"))
      .when(!selected && !w.flagged, el => el.hover(s => s.bg(t.hover)))
      .when(Boolean(w.dimmed) && !w.flagged, el => el.opacity(0.45))
      .when(collapsed, el => el.on_hover((over, cx) => {
        if (over) this.hovered = id;
        else if (this.hovered === id) this.hovered = null;
        cx.notify();
      }))
      .map(el => this.draggable(el, w, i, t, copy))
      .on_mouse_down("right", () => this.menu(w))
      .child(
        h_flex()
          .gap(collapsed ? 2 : 4)
          .items_center()
          .min_w(0).overflow_hidden()
          .when(Boolean(tree) && !collapsed, el => el.pl(8).child(svg("mods/workspace-chrome/branch.svg").size(10).flex_none().text_color(t.dim)))
          .child(h_flex().size(16).flex_none().rounded(4).bg(fill).items_center().justify_center().text_size(10).font_bold().text_color("#ffffff").child([...title][0]?.toUpperCase() ?? "?"))
          .child(div().min_w(0).whitespace_nowrap().overflow_hidden().text_color(t.foreground).child(title))
          .when(!collapsed || starred || this.hovered === id, el => el.child(h_flex().id(`${id}-star`).w(16).h(20).flex_none().items_center().justify_center().rounded(3).cursor_pointer()
            .text_size(14).text_color(starred ? t.accent : t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
            .role("button").accessibility_label(label).tooltip(label)
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => { cx.stop_propagation(); run(`tabs-fold.star.${w.id}`); })
            .child(starred ? "★" : "☆")))
          .when(!collapsed && Boolean(g), el => el.child(this.gitTail(g, tree, w.name, t))),
      );
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const stars = new Set(shared("space.starred") ?? []);
    const byId = new Map(sp.map(s => [s.id, s]));
    const starred = [...stars].map(id => byId.get(id)).filter(Boolean);
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => byId.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    const win = window();
    const cursor = win && shared(`space.starRow:${win.id}`);
    this.starRow = stars.has(cursor) ? cursor : null;
    const groups = this.grouped(t, collapsed, stars);
    if (win) setShared(`space.visibleRows:${win.id}`, this.visibleSpaces);
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(24).flex_none().pl(5).pr(2).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child("Spaces"))
        .child(div().id("space-new").size(22).flex_none().flex().items_center().justify_center().rounded(4).tooltip("New space").hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().flex_1().min_h(0).px(2).overflow_y_scrollbar().mode("scrolling")
        .on_mouse_up("left", (_e, cx) => { this.dropMachine(); this.drag = null; cx.notify(); })
        .when(starred.length > 0, el => el
          .child(div().h(16).flex_none().px(3).text_size(11).font_semibold().text_color(t.muted).child("Starred"))
          .children(starred.map((w, i) => this.row({ w, i }, t, collapsed, true, true)))
          .child(div().h(1).flex_none().map(line => this.hasMachineHeaders ? line.bg(t.border) : line.my(5).bg(t.muted))))
        .children(groups));
  }
}
