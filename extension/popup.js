const $ = (id) => document.getElementById(id);
const send = (m) => chrome.runtime.sendMessage(m);
let tab,
  permitted = false,
  ready = false,
  inCall = false,
  last = {},
  ticker;
const pad = (n) => String(n).padStart(2, "0");
const native = (m) => chrome.runtime.sendNativeMessage("local.hermes.meet", m);
// view: "home" (default for the current state), "week" (list opened from a call) or "summary".
let view = "home",
  backTo = "home",
  week = monday(new Date()),
  shown = null,
  poller;
function monday(d) {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
}
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (s) => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const fmt = (d, o) => d.toLocaleDateString("en-GB", o);
// "~" marks older notes where the length is estimated from the last transcript time.
function duration(n) {
  if (typeof n.minutes !== "number") return "";
  const h = Math.floor(n.minutes / 60),
    m = n.minutes % 60;
  const text = n.minutes < 1 ? "<1 min" : h ? `${h} h${m ? " " + m + " min" : ""}` : `${m} min`;
  return (n.estimated ? "~" : "") + text;
}
// Vault name and notes folder come from the local helper's config.json. Without them, links stay hidden.
let links = null,
  openFile = null;
const obsidianUrl = (file) =>
  links && file
    ? `obsidian://open?vault=${encodeURIComponent(links.vault_name)}&file=${encodeURIComponent(links.notes_folder + "/" + file)}`
    : "";
async function helper(m) {
  const r = await native(m).catch((e) => ({ error: e.message }));
  // A helper from before this feature rejects unknown ops this way.
  if (r?.error === "Start requires consent") throw Error("Update the Hermes Meet helper on this Mac to see meetings.");
  if (!r || r.error) throw Error(r?.error || "Local helper unavailable.");
  return r;
}
function enable() {
  $("perm").hidden = $("mic").value !== "both" || permitted;
  $("start").disabled = !ready || !$("perm").hidden;
}
function savedFile(text) {
  return /^Saved: ([^/\\\r\n]+\.md)$/.exec(text || "")?.[1];
}
function noteLink(file) {
  const link = $("openNote");
  link.hidden = !obsidianUrl(file);
  if (!link.hidden) link.href = obsidianUrl(file);
  else link.removeAttribute("href");
}
function pill(kind, label) {
  $("pill").className = "pill " + kind;
  $("pill").textContent = label;
}
function notice(text, info = false) {
  $("status").hidden = !text;
  $("status").textContent = text || "";
  $("status").classList.toggle("info", info);
}
function clock(startedAt) {
  const s = Math.max(0, Math.floor((Date.now() - (startedAt || Date.now())) / 1000));
  const h = Math.floor(s / 3600);
  $("clock").textContent = (h ? h + ":" : "") + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60);
}
function render(s) {
  last = s;
  const file = s.active ? null : savedFile(s.text);
  noteLink(file);
  for (const id of ["saved", "setup", "live", "finishing", "week", "summary", "weekLink"]) $(id).hidden = true;
  notice("");
  if (s.active) view = "home";
  if (view === "summary") {
    pill("saved", "Summary");
    $("summary").hidden = false;
  } else if (view === "week") {
    pill("", "Meetings");
    $("week").hidden = false;
  } else if (s.active && s.finishing) {
    pill("", "Saving");
    $("finishing").hidden = false;
  } else if (s.active) {
    pill(s.paused ? "paused" : "rec", s.paused ? "Paused" : "Rec");
    $("live").hidden = false;
    $("pause").textContent = s.paused ? "Resume" : "Pause";
    $("lines").textContent = s.count || 0;
    $("micState").textContent = !s.mic ? "Not recorded" : s.micOn ? "On" : "Muted";
    clock(s.startedAt);
    if (s.paused) notice("Paused. Nothing is recorded until you resume.", true);
    else if (s.text && !/^Transcribing/.test(s.text)) notice(s.text, true);
  } else {
    if (file) {
      const m = /^(\d{4}-\d{2}-\d{2}) (\d{2})\.(\d{2})\.\d{2} (.*) [0-9a-f]{6}\.md$/.exec(file);
      $("savedTitle").textContent = m ? m[4] : file.replace(/\.md$/, "");
      $("savedMeta").textContent = (m ? `Saved ${m[2]}:${m[3]} · ` : "Saved · ") + "Summary arrives in about a minute.";
      $("saved").hidden = false;
      $("savedSummary").dataset.file = file;
    } else if (s.text) notice(s.text);
    if (inCall) {
      pill("ready", "Ready");
      $("setup").hidden = false;
      $("weekLink").hidden = false;
    } else {
      pill(file ? "saved" : "", file ? "Saved" : "Idle");
      $("week").hidden = false;
    }
  }
  clearInterval(ticker);
  if (s.active && !s.finishing) ticker = setInterval(refresh, 1000);
}
async function refresh() {
  render(await send({ op: "status" }));
}
const TAGS = { summary: ["ready", "Summary"], pending: ["", "Pending"], empty: ["", "No speech"], partial: ["", "Partial"] };
async function loadWeek() {
  const end = new Date(week);
  end.setDate(end.getDate() + 6);
  const current = isoDay(week) === isoDay(monday(new Date()));
  $("weekLabel").textContent = current ? "This week" : "Week of";
  $("weekRange").textContent = `${fmt(week, { day: "numeric", month: "short" })} - ${fmt(end, { day: "numeric", month: "short" })}`;
  $("nextWeek").disabled = current;
  const list = $("weekList");
  list.replaceChildren();
  $("weekEmpty").hidden = true;
  const asked = isoDay(week);
  let found;
  try {
    found = (await helper({ op: "meetings", week: asked })).meetings;
  } catch (e) {
    $("weekEmpty").textContent = e.message;
    $("weekEmpty").hidden = false;
    return;
  }
  if (asked !== isoDay(week)) return; // The user moved on to another week.
  let day;
  for (const m of found) {
    if (m.day !== day) {
      day = m.day;
      const head = document.createElement("li");
      head.className = "day";
      head.textContent = fmt(fromIso(day), { weekday: "long", day: "numeric", month: "short" });
      list.append(head);
    }
    const li = document.createElement("li");
    const row = document.createElement("button");
    row.className = "meeting";
    row.dataset.file = m.file;
    const [kind, label] = TAGS[m.status] || TAGS.partial;
    const cell = (cls, text, parent = row) => {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = text;
      parent.append(span);
      return span;
    };
    cell("t", m.time);
    const info = cell("info", "");
    cell("name", m.title, info);
    if (duration(m)) cell("dur", duration(m), info);
    cell("tag " + kind, label);
    row.title = m.title;
    // Only finished meetings get a summary. Empty or partial notes have nothing to open here.
    row.disabled = !(m.status === "summary" || m.status === "pending");
    row.onclick = () => openSummary(m.file);
    li.append(row);
    list.append(li);
  }
  $("weekEmpty").textContent = current
    ? "No meetings recorded this week. Join a Google Meet call, then open Hermes Meet from that tab."
    : "No meetings recorded that week.";
  $("weekEmpty").hidden = found.length > 0;
}
function longDuration(n) {
  if (typeof n.minutes !== "number") return "";
  const plural = (v, w) => `${v} ${w}${v === 1 ? "" : "s"}`;
  const h = Math.floor(n.minutes / 60),
    m = n.minutes % 60;
  const text = n.minutes < 1 ? "under 1 minute" : [h && plural(h, "hour"), m && plural(m, "minute")].filter(Boolean).join(" ");
  return (n.estimated ? "~" : "") + text;
}
// Copy shape: "# Title", "**22 December 2026 | 53 minutes**", the Participants line, then "##" sections.
function summaryMarkdown(n) {
  const when = fmt(fromIso(n.day), { day: "numeric", month: "long", year: "numeric" });
  const head = `# ${n.title}\n**${[when, longDuration(n)].filter(Boolean).join(" | ")}**  \n`;
  const body = n.summary
    .replace(/^## Summary\s*\n/, "")
    .replace(/^###\s/gm, "## ")
    .trim();
  return head + (/^Participants:/.test(body) ? "" : "\n") + body + "\n";
}
// Turn "**bold**" spans into <strong> nodes. Text only, never HTML.
function inline(el, text) {
  text.split(/\*\*(.+?)\*\*/).forEach((part, i) => {
    if (!part) return;
    if (i % 2) {
      const b = document.createElement("strong");
      b.textContent = part;
      el.append(b);
    } else el.append(part);
  });
  return el;
}
const cells = (line) => line.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
function renderSummaryBody(md) {
  // Build DOM nodes from the Markdown lines. Never use innerHTML: the text comes from a transcript.
  const body = $("sumBody");
  body.replaceChildren();
  let list = null,
    table = null;
  for (const raw of md.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith("|")) table = null;
    if (!/^([-*]|\d+\.) /.test(line)) list = null;
    if (!line || line === "## Summary") continue;
    if (line.startsWith("#")) {
      body.append(inline(document.createElement("h3"), line.replace(/^#+\s*/, "")));
    } else if (line.startsWith("|")) {
      if (/^\|[\s:|-]+\|$/.test(line)) continue; // header separator row
      const head = !table;
      if (!table) body.append((table = document.createElement("table")));
      const tr = table.insertRow();
      for (const c of cells(line)) tr.append(inline(document.createElement(head ? "th" : "td"), c));
    } else if (/^([-*]|\d+\.) /.test(line)) {
      const tag = /^\d/.test(line) ? "ol" : "ul";
      if (!list || list.tagName.toLowerCase() !== tag) body.append((list = document.createElement(tag)));
      const text = line.replace(/^[-*] \[ \] /, "☐ ").replace(/^[-*] \[x\] /i, "☑ ").replace(/^([-*]|\d+\.) /, "");
      list.append(inline(document.createElement("li"), text));
    } else {
      body.append(inline(document.createElement("p"), line));
    }
  }
}
async function openSummary(file, recheck = false) {
  clearTimeout(poller);
  if (!recheck) {
    if (view !== "summary") backTo = view;
    view = "summary";
    shown = null;
    $("sumTitle").textContent = "Loading…";
    $("sumMeta").textContent = "";
    $("sumBody").replaceChildren();
    $("sumPending").hidden = $("copy").hidden = true;
    $("sumOpen").hidden = !obsidianUrl(file);
    $("sumOpen").href = obsidianUrl(file);
    openFile = file;
    render(last);
  }
  let n;
  try {
    n = (await helper({ op: "summary", file })).note;
  } catch (e) {
    if (view !== "summary") return;
    $("sumTitle").textContent = "Summary unavailable";
    $("sumPending").hidden = true;
    notice(e.message);
    return;
  }
  if (view !== "summary" || openFile !== file) return; // the user moved on
  shown = n;
  $("sumPending").hidden = $("copy").hidden = true;
  $("sumTitle").textContent = n.title;
  $("sumMeta").textContent = [fmt(fromIso(n.day), { weekday: "short", day: "numeric", month: "short" }), n.time, duration(n)]
    .filter(Boolean)
    .join(" · ");
  if (n.summary) {
    renderSummaryBody(n.summary);
    $("copy").hidden = false;
  } else if (n.status === "pending") {
    $("sumPending").hidden = false;
    poller = setTimeout(() => view === "summary" && openSummary(file, true), 5000);
  } else {
    $("sumBody").textContent = "This note has no summary. Only finished meetings with speech get one.";
  }
}
async function copySummary() {
  if (!shown?.summary) return;
  const text = summaryMarkdown(shown);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (!ok) return notice("Could not copy. Open the note in Obsidian instead.");
  }
  $("copy").textContent = "Copied ✓";
  setTimeout(() => ($("copy").textContent = "Copy to clipboard"), 1500);
}
$("copy").onclick = copySummary;
$("back").onclick = () => {
  clearTimeout(poller);
  view = backTo;
  render(last);
  if (view === "week" || !inCall) loadWeek();
};
$("savedSummary").onclick = () => openSummary($("savedSummary").dataset.file);
$("weekLink").onclick = () => {
  view = "week";
  render(last);
  loadWeek();
};
for (const [id, step] of [["prevWeek", -7], ["nextWeek", 7]])
  $(id).onclick = () => {
    week.setDate(week.getDate() + step);
    loadWeek();
  };
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.last) {
    render({ text: changes.last.newValue });
    if (!$("week").hidden) loadWeek();
  }
});
for (const id of ["mic", "lang"]) {
  const field = $(id);
  const saved = localStorage.getItem(id);
  if ([...field.options].some((o) => o.value === saved)) field.value = saved;
  field.onchange = () => {
    localStorage.setItem(id, field.value);
    chrome.storage.local.set({ [id]: field.value });
    enable();
  };
}
$("perm").onclick = () =>
  chrome.tabs.create({ url: chrome.runtime.getURL("permission.html") });
$("start").onclick = async (event) => {
  if (!event.isTrusted || $("start").disabled) return;
  $("start").disabled = true;
  const r = await send({
    op: "start",
    tab,
    consent: true,
    lang: $("lang").value,
    mic: $("mic").value === "both",
  });
  if (r?.error) {
    notice(r.error);
    enable();
  } else window.close();
};
for (const op of ["pause", "end"])
  $(op).onclick = async () => {
    await send({ op });
    window.close();
  };
chrome.commands?.getAll().then((all) => {
  const key = all.find((c) => c.name === "confirm-start")?.shortcut;
  if (key) $("key").textContent = key;
  $("keyHint").hidden = !key;
}).catch(() => {});
(async () => {
  links = await helper({ op: "config" }).catch(() => null);
  const s = await send({ op: "status" });
  if (s.active) return render(s);
  tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
  const info = await chrome.tabs
    .sendMessage(tab, { op: "inspect" })
    .catch(() => null);
  inCall = !!info?.inCall;
  render(s);
  if (!inCall) return loadWeek();
  permitted =
    (await navigator.permissions.query({ name: "microphone" })).state ===
    "granted";
  if (!localStorage.getItem("mic") && permitted) $("mic").value = "both";
  await chrome.storage.local.set({ mic: $("mic").value, lang: $("lang").value });
  ready = true;
  enable();
})().catch((e) => notice(e.message));