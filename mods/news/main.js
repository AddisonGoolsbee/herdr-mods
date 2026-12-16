import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, home, appHome, focused, window as herdrWindow, theme, settings, shared, setShared, panes, run } from "herdr";

const PROFILE = `${home()}/agent-config/news/news_profile.py`;
const EVERY = 5 * 60000;
const W = { agent: 22, tag: 34, title: 560, source: 110, cov: 26, age: 34, pts: 50, cmts: 44 };
const GAP = 8, PX = 8;
const ROW_W = Object.values(W).reduce((a, w) => a + w, 0) + GAP * (Object.keys(W).length - 1) + 2 * PX;
const READ = "news.read", FILTER = "news.tag", AGENTS = "npanel.agents", LAST_PANE = "npanel.lastAgentPane";
const HERDR = `${home()}/.local/bin/herdr-app`;
const CLAUDE = ["zsh", "-c", 'exec "$HOME/.local/bin/ai-claude" "$@"', "claude"];
const short = n => n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`;
const prompt = (p, i) => [
  "Addison wants to talk about this story from the npanel (their Herdr news panel).",
  `Title: ${i.title}`,
  `Link: ${i.url}`,
  `Source: ${i.source}${i.also?.length ? ` (also covered by ${i.also.join(", ")})` : ""}`,
  i.discuss ? `Discussion thread: ${i.discuss}` : null,
  i.desc ? `Description: ${i.desc}` : null,
  i.reader ? `Paywalled: read it through ${i.reader}` : null,
  "",
  `About Addison: ${p.about}`,
  `Read the article first with WebFetch.${p.read_hint ? ` ${p.read_hint}` : ""} If there is an HN thread, skim its top comments through https://hn.algolia.com/api/v1/items/<id>; for Lobsters, append .json to the thread URL.`,
  "Then give a short take: what happened, why it matters, and anything relevant to Addison's work or projects. Keep it brief, then discuss whatever Addison asks.",
  `If Addison asks for more or less of this kind of story, add a dated line to ${p.preferences} under Wants or Doesn't want.`,
].filter(l => l !== null).join("\n");

const lastLine = s => (s || "").trim().split("\n").pop();
const loadProfile = async () => {
  const out = await exec("/usr/bin/python3", [PROFILE]);
  if (out.code !== 0) throw new Error(`npanel profile: ${lastLine(out.stderr) || `exit ${out.code}`}`);
  return JSON.parse(out.stdout);
};
const edition = (p, urls) => exec("sh", ["-c", 'py=$1; shift; case $py in "~/"*) py=$HOME/${py#"~/"};; esac; exec "$py" "$HOME/agent-config/news/read_state.py" "$@"',
  "news", p.python, "edition", ...urls], { ...(p.feed_host ? { on: p.feed_host } : {}), timeout: 60000 });
const chrome = url => exec("open", ["-a", "Google Chrome", url]);
const age = ts => {
  if (!ts) return "";
  const h = (Date.now() / 1000 - ts) / 3600;
  return h < 1 ? `${Math.max(1, Math.round(h * 60))}m` : h < 48 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`;
};

export default class News extends View {
  init(_props, cx) {
    this.data = null;
    this.pending = null;
    this.err = null;
    this.hovered = false;
    this.swallow = 0;
    this.refresh(cx);
    cx.timer.every(EVERY, (cx) => this.refresh(cx));
  }

  refresh(cx, marksChanged = false) {
    if (this.loading) {
      if (marksChanged) this.again = true;
      return;
    }
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        let delay = 250;
        for (;;) {
          this.again = false;
          const read = shared(READ) ?? {};
          let out;
          try {
            if (!this.profile) this.profile = await loadProfile();
            out = await edition(this.profile, Object.keys(read));
          }
          catch (e) {
            if (!/\b\d+ execs are running already$/.test(String(e.message ?? e))) throw e;
            this.waiting = true;
            this.err = null;
            cx.notify();
            await cx.sleep(delay + Math.floor(Math.random() * delay / 4));
            delay = Math.min(delay * 2, 4000);
            continue;
          }
          if (out.code !== 0) throw new Error(lastLine(out.stderr) || `exit ${out.code}`);
          const d = JSON.parse(out.stdout);
          if (this.hovered && this.data && d.updated !== this.data.updated) this.pending = d; else this.data = d;
          const visible = new Set(this.data.items.map(i => i.url));
          const local = Object.entries(shared(READ) ?? {});
          const keep = local.filter(([url, stamp]) => visible.has(url) || read[url] !== stamp);
          if (keep.length < local.length) setShared(READ, Object.fromEntries(keep));
          this.waiting = false;
          this.err = null;
          if (!this.again) break;
          delay = 250;
        }
      } catch (e) { this.err = String(e.message ?? e); }
      finally {
        this.waiting = false;
        this.loading = false;
        cx.notify();
      }
    });
  }

  isRead(i) {
    return i.read || Boolean((shared(READ) ?? {})[i.url]);
  }

  open(i, cx) {
    chrome(i.reader ?? i.url);
    if (this.isRead(i)) return;
    setShared(READ, { ...(shared(READ) ?? {}), [i.url]: Date.now() });
    this.refresh(cx, true);
    cx.notify();
  }

  agent(i, cx) {
    const live = (shared(AGENTS) ?? {})[i.url];
    if (live && panes().some(p => p.terminal === live)) {
      run("pane.focus", { terminal: live });
      return;
    }
    const tab = focused()?.tab;
    const here = panes().filter(p => p.tab === tab);
    const last = shared(LAST_PANE);
    const target = here.some(p => p.pane === last) ? last : here.find(p => p.mod === "news")?.pane;
    if (!target) {
      this.err = "No news pane in this tab";
      cx.notify();
      return;
    }
    cx.spawn(async (cx) => {
      const split = await exec("env", [`HERDR_APP_HOME=${appHome()}`, HERDR, "--window", herdrWindow().id, "do", "pane.split",
        JSON.stringify({ direction: "right", pane: target, argv: [...CLAUDE, prompt(this.profile, i)] })]);
      let made;
      try { made = JSON.parse(split.stdout); } catch (_) { made = null; }
      if (!made?.terminal) {
        this.err = `pane.split: ${lastLine(split.stdout || split.stderr)}`;
        cx.notify();
        return;
      }
      setShared(LAST_PANE, made.pane);
      const keep = new Set((this.data?.items ?? []).map(x => x.url));
      const agents = Object.entries(shared(AGENTS) ?? {}).filter(([u, term]) => keep.has(u) && panes().some(p => p.terminal === term));
      setShared(AGENTS, Object.fromEntries([...agents, [i.url, made.terminal]]));
      cx.notify();
    });
  }

  agentCell(t, i, n) {
    const term = (shared(AGENTS) ?? {})[i.url];
    const live = Boolean(term && panes().some(p => p.terminal === term));
    return div().id(`ag-${n}`).w(W.agent).h(18).flex_none().flex().items_center().justify_center().rounded(4)
      .border_1().border_color(live ? t.accent : t.border).text_color(live ? t.accent : t.dim)
      .cursor_pointer().hover(el => el.bg(t.border).text_color(live ? t.accent : t.foreground))
      .tooltip(live ? "Go to the Claude discussing this" : "Discuss this with a Claude")
      .on_click((_e, cx) => { cx.stop_propagation(); this.swallow = Date.now(); this.agent(i, cx); })
      .child(svg("mods/news/agent.svg").size(14));
  }

  chip(t, key, label, color, active) {
    return div().id(`chip-${key}`).flex_none().px(5).rounded(3).cursor_pointer()
      .text_color(active ? t.surface : color).when(active, el => el.bg(color))
      .hover(el => el.underline())
      .on_click((_e, cx) => { setShared(FILTER, key); cx.notify(); })
      .child(label);
  }

  header(t, d, items) {
    const counts = {};
    for (const i of d.items) counts[i.tag] = (counts[i.tag] ?? 0) + 1;
    const filter = shared(FILTER) ?? "all";
    const fresh = d.items.filter(i => i.new).length;
    const unread = items.filter(i => !this.isRead(i)).length;
    const stats = h_flex().flex_none().min_w(ROW_W).px(PX).pt(5).gap(GAP).items_center().text_color(t.dim)
      .child(div().flex_none().text_color(t.foreground).font_weight(700).child("NEWS"))
      .child(div().flex_none().child(`updated ${d.updated_pt} · next ${d.next_pt}`))
      .child(div().flex_none().child(`${d.items.length} picked from ${d.candidates} across ${d.sources} sources`))
      .child(div().flex_none().text_color(t.accent).child(`${fresh} new`))
      .child(div().flex_none().child(`${unread} unread`))
      .when(d.failed_sources?.length > 0, el => el.child(div().flex_none().text_color(t.ansi3).child(`failed: ${d.failed_sources.join(", ")}`)));
    const chips = h_flex().flex_none().min_w(ROW_W).px(PX).pt(3).pb(4).gap(4).items_center()
      .child(this.chip(t, "all", `all ${d.items.length}`, t.foreground, filter === "all"))
      .children(d.tags.filter(([k]) => counts[k]).map(([k, c]) => this.chip(t, k, `${k} ${counts[k]}`, t[c] ?? t.muted, filter === k)));
    return [stats, chips];
  }

  item(t, i, n, colors) {
    const read = this.isRead(i);
    const line = h_flex().flex_none().gap(GAP).items_center().h(18)
      .child(this.agentCell(t, i, n))
      .child(div().w(W.tag).flex_none().text_size(9).font_weight(700).text_color(t[colors[i.tag]] ?? t.muted).child(i.tag.toUpperCase()))
      .child(h_flex().w(W.title).flex_none().gap(5).items_center()
        .when(i.new, el => el.child(div().flex_none().text_size(8).font_weight(600).text_color(read ? t.dim : t.accent).child("NEW")))
        .when(i.wall, el => el.child(div().flex_none().text_size(8).font_weight(600).text_color(read ? t.dim : t.ansi3).child("WALL")))
        .child(div().flex_1().min_w(0).truncate().font_weight(read ? 400 : 600).text_color(read ? t.muted : t.foreground).child(i.title)))
      .child(div().w(W.source).flex_none().truncate().text_color(t.dim).child(i.source))
      .child(i.also?.length
        ? div().id(`cov-${n}`).w(W.cov).flex_none().text_color(t.muted).tooltip(`Also covered by ${i.also.join(", ")}`).child(`+${i.also.length}`)
        : div().w(W.cov).flex_none())
      .child(div().w(W.age).flex_none().text_color(t.dim).child(age(i.published)))
      .child(div().w(W.pts).flex_none().text_color(t.dim).child(i.points != null ? `▲${short(i.points)}` : i.reads != null ? `◎${short(i.reads)}` : ""))
      .child(i.discuss
        ? div().id(`c-${n}`).w(W.cmts).flex_none().cursor_pointer().text_color(t.dim)
            .hover(el => el.text_color(t.accent).underline()).tooltip("Open the discussion in Chrome")
            .on_click((_e, cx) => { cx.stop_propagation(); this.swallow = Date.now(); chrome(i.discuss); })
            .child(`💬${i.comments ?? 0}`)
        : div().w(W.cmts).flex_none());
    const desc = h_flex().flex_none().gap(GAP).h(15)
      .child(div().w(W.agent + GAP + W.tag).flex_none())
      .child(div().w(W.title + GAP + W.source + GAP + W.cov).flex_none().truncate().text_size(10).text_color(read ? t.dim : t.muted).child(i.desc || ""));
    return v_flex().id(`n-${n}`).flex_none().min_w(ROW_W).px(PX).py(2).cursor_pointer()
      .hover(el => el.bg(t.border))
      .on_click((_e, cx) => { if (Date.now() - this.swallow < 100) return; this.open(i, cx); })
      .child(line).child(desc);
  }

  render() {
    const t = theme();
    const root = v_flex().id("news").size_full().overflow_scroll().bg(t.surface).pb(6)
      .font_family(settings().font_family ?? "JetBrains Mono").text_size(10.5)
      .on_hover((on, cx) => {
        this.hovered = on;
        if (!on && this.pending) { this.data = this.pending; this.pending = null; cx.notify(); }
      });
    const body = v_flex().flex_none().min_w(ROW_W);
    const d = this.data;
    if (this.err) body.child(div().flex_none().px(PX).pt(4).text_color(t.ansi1).child(`news: ${this.err}`));
    if (!d) {
      if (!this.err) body.child(div().flex_none().px(PX).pt(4).text_color(t.dim).child(this.waiting ? "Waiting to load headlines…" : "loading…"));
      return root.child(body);
    }
    const filter = shared(FILTER) ?? "all";
    const items = d.items.filter(i => filter === "all" || i.tag === filter);
    body.children(this.header(t, d, items));
    const colors = Object.fromEntries(d.tags);
    items.forEach((i, n) => body.child(this.item(t, i, n, colors)));
    return root.child(body);
  }
}
