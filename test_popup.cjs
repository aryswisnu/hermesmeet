// Popup check for the meetings list, summary view and copy button.
// Uses an isolated Chromium profile and a temporary HOME with fixture notes, never your real vault.
// Run: NODE_PATH=<dir with playwright or playwright-core> node test_popup.cjs
let pw;
try { pw = require("playwright"); } catch { pw = require("playwright-core"); }
const assert = require("node:assert/strict"),
  path = require("path"),
  fs = require("fs");
const dir = path.join(__dirname, "extension");
const ID = "iocjpomfbcjhkhddgpjgeffkhkoeieff";
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shots = process.env.HM_SHOTS || process.env.TMPDIR;

(async () => {
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR, "hm-popup-"));
  const home = path.join(root, "home"),
    profile = path.join(root, "profile");
  // A custom config, so links prove the vault name and folder come from config.json.
  const config = path.join(root, "config.json");
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ vault: "~/Vault", vault_name: "Team Vault", notes_folder: "Notes/Meetings" }));
  const vault = path.join(home, "Vault/Notes/Meetings");
  fs.mkdirSync(vault, { recursive: true, mode: 0o700 });
  const today = new Date(),
    monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  const lastWeek = new Date(monday);
  lastWeek.setDate(lastWeek.getDate() - 3);
  const note = (title, summary, end = "Complete.", tail = "") =>
    `# ${title}\n\n2026-12-21T10:00:00+08:00 · en\n\nLocal transcription.\n\n` +
    (summary ? summary + "\n\n" : "") + `## Transcript\n\n**00:00 Jordan:** Hi.\n\n**34:40 Jordan:** Ship it Monday.\n\n${tail}${end}\n`;
  const SUMMARY = [
    "## Summary", "", "Participants: Alex, Sam, Riley and you.", "",
    "### TL;DR", "", "The demo worked, but **data privacy remains unresolved before rollout.**", "",
    "### What has been built", "", "- Request form in chat.", "- Approval in one click.", "",
    "### Key concerns raised by Riley", "", "| Concern | Details |", "|---|---|", "| **Data privacy** | Personal data sits in a shared spreadsheet. |", "",
    "### Action items", "", "| Owner | Action |", "|---|---|", "| Sam | Remove unused fields. |", "| Riley | Check the calculation. |", "",
    "### What concerns you as Team Lead", "", "There was **no explicit action item assigned to you**.", "",
    "1. **Storage:** Move records to an access-controlled database.", "2. **Document checks:** Compare uploads.", "",
    "My take: prioritize data security first.",
  ].join("\n");
  const files = {
    ready: `${iso(monday)} 10.01.44 Project Alpha Demo a1b2c3.md`,
    pending: `${iso(monday)} 15.30.00 Requirements Review d4e5f6.md`,
    empty: `${iso(monday)} 16.00.00 Google Meet 0a0b0c.md`,
    old: `${iso(lastWeek)} 09.00.00 Weekly Sync 1f2e3d.md`,
  };
  fs.writeFileSync(path.join(vault, files.ready), note("Project Alpha Demo", SUMMARY, "Complete.", "Duration: 72 min.\n\n"));
  fs.writeFileSync(path.join(vault, files.pending), note("Requirements Review"));
  fs.writeFileSync(path.join(vault, files.empty), note("Google Meet", "", "No speech recognized."));
  fs.writeFileSync(path.join(vault, files.old), note("Weekly Sync", "## Summary\n\n- Old point."));

  const wrapper = path.join(root, "host.sh");
  fs.writeFileSync(wrapper, `#!/bin/sh\nHOME='${home}' HM_CONFIG='${config}' exec /opt/homebrew/bin/python3 '${path.join(__dirname, "host.py")}' "$@"\n`, { mode: 0o700 });
  fs.mkdirSync(path.join(profile, "NativeMessagingHosts"), { recursive: true });
  fs.writeFileSync(path.join(profile, "NativeMessagingHosts/local.hermes.meet.json"), JSON.stringify({
    name: "local.hermes.meet", description: "Test", type: "stdio", path: wrapper,
    allowed_origins: [`chrome-extension://${ID}/`],
  }));
  const ctx = await pw.chromium.launchPersistentContext(profile, {
    channel: "chromium",
    executablePath: process.env.PW_CHROME || undefined,
    headless: true,
    ignoreDefaultArgs: ["--hide-scrollbars"], // so the scrollbar check measures a real scrollbar
    viewport: { width: 360, height: 620 },
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  try {
    const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker", { timeout: 5000 }));
    assert.equal(new URL(sw.url()).host, ID);
    const popup = await ctx.newPage();
    await popup.goto(`chrome-extension://${ID}/popup.html`);

    // Week list: three meetings this week, newest first, grouped by day.
    const rows = popup.locator("#weekList .meeting");
    await rows.first().waitFor({ timeout: 5000 });
    assert.equal(await rows.count(), 3);
    assert.deepEqual(await popup.locator("#weekList .name").allInnerTexts(),
      ["Google Meet", "Requirements Review", "Project Alpha Demo"]);
    assert.deepEqual(await popup.locator("#weekList .tag").allTextContents(), ["No speech", "Pending", "Summary"]);
    assert(await rows.nth(0).isDisabled(), "no-speech note has nothing to open");
    // Recorded length for new notes, "~" estimate from the last transcript time for older ones.
    assert.deepEqual(await popup.locator("#weekList .dur").allTextContents(), ["~35 min", "~35 min", "1 h 12 min"]);
    assert.equal(await popup.locator("#weekLabel").textContent(), "This week");
    assert(await popup.locator("#nextWeek").isDisabled(), "cannot browse into the future");
    await popup.screenshot({ path: path.join(shots, "hm-week.png"), fullPage: true });
    console.log("PASS week list, order, status tags");

    // Previous week shows only last week's meeting, next comes back.
    await popup.click("#prevWeek");
    await popup.waitForFunction(() => document.querySelectorAll("#weekList .meeting").length === 1);
    assert.equal(await popup.locator("#weekList .name").innerText(), "Weekly Sync");
    assert(await popup.locator("#nextWeek").isEnabled());
    await popup.click("#nextWeek");
    await popup.waitForFunction(() => document.querySelectorAll("#weekList .meeting").length === 3);
    console.log("PASS week navigation");

    // Summary view and copy.
    await rows.nth(2).click();
    await popup.locator("#copy").waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await popup.locator("#sumTitle").innerText(), "Project Alpha Demo");
    assert.match(await popup.locator("#sumMeta").innerText(), / · 10:01 · 1 h 12 min$/);
    const bodyText = await popup.locator("#sumBody").innerText();
    assert.match(bodyText, /Participants: Alex, Sam, Riley and you\./);
    assert.deepEqual(await popup.locator("#sumBody strong").allTextContents(), [
      "data privacy remains unresolved before rollout.", "Data privacy", "no explicit action item assigned to you",
      "Storage:", "Document checks:"]);
    assert.equal(await popup.locator("#sumBody table").count(), 2);
    assert.deepEqual(await popup.locator("#sumBody table").nth(1).locator("th").allTextContents(), ["Owner", "Action"]);
    assert.deepEqual(await popup.locator("#sumBody table").nth(1).locator("tr").nth(2).locator("td").allTextContents(),
      ["Riley", "Check the calculation."]);
    assert.equal(await popup.locator("#sumBody ol li").count(), 2);
    assert.match(await popup.locator("#sumBody p").last().innerText(), /^My take: /);
    assert.equal(await popup.locator("#sumOpen").getAttribute("href"),
      "obsidian://open?vault=Team%20Vault&file=Notes%2FMeetings%2F" + encodeURIComponent(files.ready));
    await popup.screenshot({ path: path.join(shots, "hm-summary.png"), fullPage: true });
    // Chromium will not grant clipboard-read to an extension origin, so record what the page writes.
    // The real writeText still runs; "Copied" only shows if it (or the fallback) succeeded.
    await popup.evaluate(() => {
      const real = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = (t) => ((globalThis.copied = t), real(t));
    });
    await popup.click("#copy");
    await popup.waitForFunction(() => document.querySelector("#copy").textContent.includes("Copied"));
    const copied = await popup.evaluate(() => globalThis.copied);
    // Same shape as the summary template: title, bold date | duration line, participants, then ## sections.
    const day = monday.getDate() + " " + monday.toLocaleDateString("en-GB", { month: "long" }) + " " + monday.getFullYear();
    assert(copied.startsWith(`# Project Alpha Demo\n**${day} | 1 hour 12 minutes**  \nParticipants: Alex, Sam, Riley and you.\n\n## TL;DR\n\n`), copied);
    assert(copied.includes("\n## Key concerns raised by Riley\n\n| Concern | Details |\n|---|---|\n| **Data privacy** |"), copied);
    assert(copied.includes("\n## What concerns you as Team Lead\n") && copied.endsWith("My take: prioritize data security first.\n"), copied);
    assert(!copied.includes("## Summary") && !copied.includes("###"), copied);
    assert(!copied.includes("## Transcript") && !copied.includes("Ship it Monday"), "copy must hold the summary only");
    console.log("PASS summary view, safe rendering, copy to clipboard");

    await popup.click("#back");
    await rows.first().waitFor({ timeout: 3000 });
    assert(await popup.locator("#week").isVisible());

    // A pending summary appears on its own once the summarizer writes it.
    await rows.nth(1).click();
    await popup.locator("#sumPending").waitFor({ state: "visible", timeout: 5000 });
    assert(await popup.locator("#copy").isHidden());
    await popup.screenshot({ path: path.join(shots, "hm-pending.png"), fullPage: true });
    fs.writeFileSync(path.join(vault, files.pending), note("Requirements Review", "## Summary\n\n- Compare options by cost.\n- <b>not bold</b> <img src=x onerror=alert(1)> stays text.\n\n### Decisions\n\n- None."));
    await popup.locator("#copy").waitFor({ state: "visible", timeout: 8000 });
    assert(await popup.locator("#sumPending").isHidden());
    assert.match(await popup.locator("#sumBody").innerText(), /Compare options by cost/);
    assert.equal(await popup.locator("#sumBody b, #sumBody img").count(), 0, "summary text must never become HTML");
    assert.match(await popup.locator("#sumBody").innerText(), /<b>not bold<\/b> <img src=x onerror=alert\(1\)> stays text\./);
    console.log("PASS pending summary refreshes by itself");

    // Right after a meeting: the saved card has a Summary button.
    await popup.evaluate((f) => chrome.storage.session.set({ last: "Saved: " + f }), files.ready);
    await popup.reload();
    await popup.locator("#savedSummary").waitFor({ state: "visible", timeout: 5000 });
    assert(await popup.locator("#week").isVisible(), "week list still shows under the saved card");
    await rows.first().waitFor({ timeout: 5000 });
    await popup.screenshot({ path: path.join(shots, "hm-saved.png"), fullPage: true });
    await popup.click("#savedSummary");
    await popup.locator("#copy").waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await popup.locator("#sumTitle").innerText(), "Project Alpha Demo");
    await popup.click("#back");
    await popup.locator("#savedSummary").waitFor({ state: "visible", timeout: 3000 });
    console.log("PASS saved card Summary button");

    // A busy week scrolls inside the list with a slim scrollbar.
    for (let i = 0; i < 12; i++)
      fs.writeFileSync(path.join(vault, `${iso(monday)} 0${i % 10}.${pad(10 + i)}.00 Standup ${i} ${pad(i)}aaaa.md`), note("Standup " + i, "## Summary\n\n- x"));
    await popup.evaluate(() => chrome.storage.session.set({ last: "" }));
    await popup.reload();
    await popup.waitForFunction(() => document.querySelectorAll("#weekList .meeting").length === 15, null, { timeout: 5000 });
    const bar = await popup.locator("#weekList").evaluate((el) => ({
      scrolls: el.scrollHeight > el.clientHeight,
      width: el.offsetWidth - el.clientWidth,
    }));
    assert(bar.scrolls, "fixture should overflow the list");
    assert(bar.width > 0 && bar.width <= 4, `scrollbar is ${bar.width}px`);
    await popup.screenshot({ path: path.join(shots, "hm-busy.png"), fullPage: true });
    console.log("PASS slim scrollbar", bar.width + "px");
  } finally {
    await ctx.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
