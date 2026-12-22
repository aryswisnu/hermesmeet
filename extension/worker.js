let state = {},
  port,
  timer,
  tabId,
  callPath,
  lost = 0,
  lastMic = false;
const publish = async (text, active = true) => {
  state = { ...state, active, text };
  if (!active) await chrome.storage.session.set({ last: text });
  await chrome.action.setBadgeBackgroundColor({
    color: state.paused ? "#91630a" : "#bf3535",
  });
  await chrome.action.setBadgeText({
    text: active
      ? state.finishing
        ? "SAVE"
        : state.paused
          ? "II"
          : "REC"
      : text.startsWith("Saved")
        ? "OK"
        : "!",
  });
};
const audio = (op, opts = {}) =>
  chrome.runtime.sendMessage({ to: "audio", op, ...opts });
async function cleanup(text) {
  clearInterval(timer);
  tabId = null;
  state = {};
  const p = port;
  port = null;
  p?.disconnect();
  await chrome.offscreen.closeDocument().catch(() => {});
  await publish(text, false);
}
async function stop() {
  if (!port) {
    if (state.active) await cleanup("Cancelled.");
    return;
  }
  if (state.finishing) return;
  state.finishing = true;
  clearInterval(timer);
  await publish("Finishing the local note...");
  await audio("end");
}
async function inspect(drain = false) {
  const info = await chrome.tabs
    .sendMessage(tabId, { op: "inspect", drain })
    .catch(() => null);
  if (!info?.inCall || info.path !== callPath) return null;
  return info;
}
async function poll() {
  const p = port,
    info = await inspect(true);
  if (!p || p !== port || state.finishing) return;
  if (!info) return stop();
  if (info.speech?.length) p.postMessage({ op: "speakers", events: info.speech });
  await audio("heartbeat", { mic: info.mic });
  if (lastMic !== info.mic) {
    lastMic = info.mic;
    await show();
  }
}
function show() {
  state.micOn = lastMic;
  return publish(
    state.paused
      ? "Paused."
      : `Transcribing · ${state.count} blocks saved · ` +
          (state.mic ? (lastMic ? "Mic on" : "Mic excluded") : "Tab only"),
  );
}
async function start(m) {
  if (state.active || port || m.consent !== true)
    throw Error("Confirm consent before starting a new session.");
  const t = await chrome.tabs.get(m.tab);
  if (
    !t.active ||
    !/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}\b/.test(t.url)
  )
    throw Error("Open a Google Meet call.");
  const id = m.direct ? null : await chrome.tabCapture.getMediaStreamId({ targetTabId: t.id });
  tabId = t.id;
  callPath = new URL(t.url).pathname;
  const info = await inspect();
  if (!info) throw Error("Could not confirm an active meeting.");
  state = { active: true, count: 0, mic: m.mic, text: "Starting...", startedAt: Date.now() };
  lastMic = info.mic;
  lost = 0;
  try {
    await chrome.offscreen.createDocument({
      url: "audio.html",
      reasons: ["USER_MEDIA", "DISPLAY_MEDIA"],
      justification:
        "Process consented Meet audio locally while the popup is closed.",
    });
    if (m.direct) {
      await publish("In Chrome's window: choose this Meet tab, keep tab audio on, click Share.");
      const chosen = await Promise.race([
        audio("choose"),
        new Promise((_, reject) => setTimeout(() => reject(Error("Sharing window not completed. Start again.")), 60000)),
      ]);
      if (!chosen?.ok) throw Error(chosen?.error || 'Select the Meet tab with audio.');
      if (!await inspect()) throw Error('Meeting ended.');
    }
    const p = (port = chrome.runtime.connectNative("local.hermes.meet"));
    p.onDisconnect.addListener(() => {
      const e = chrome.runtime.lastError?.message;
      if (p === port)
        cleanup(e || "Host disconnected. Check the partial note.");
    });
    const ready = new Promise((resolve, reject) => {
      p.onDisconnect.addListener(() =>
        reject(Error("Install the local Hermes Meet helper.")),
      );
      p.onMessage.addListener((r) => {
        if (port !== p) return;
        if (r.error) {
          reject(Error(r.error));
          cleanup(r.error);
          return;
        }
        if (r.ready) resolve();
        if (r.ok) {
          lost--;
          state.count = r.count;
          if (!state.finishing) show();
        }
        if (r.done)
          cleanup(
            r.count
              ? "Saved: " + r.file
              : "No speech recognized. Check the microphone and tab.",
          );
      });
    });
    p.postMessage({
      op: "start",
      consent: true,
      title: info.title,
      lang: m.lang,
    });
    await ready;
    const r = await audio("begin", { id, mic: m.mic, enabled: info.mic });
    if (!r?.ok) throw Error(r?.error || "Audio unavailable");
    await show();
    chrome.tabs.sendMessage(tabId, {op: "started"}).catch(()=>{});
    timer = setInterval(() => poll().catch((e) => cleanup(e.message)), 500);
  } catch (e) {
    await cleanup(e.message);
    throw e;
  }
}
async function handle(m, s) {
  if (s.tab && s.url?.startsWith("https://meet.google.com/")) {
    if (m.op === "shortcut") {
      const commands = await chrome.commands.getAll();
      return commands.find(c => c.name === "confirm-start")?.shortcut || "";
    }
    if (m.op === "left" && s.tab.id === tabId) await stop();
    return;
  }
  if (!s.url?.startsWith(chrome.runtime.getURL(""))) return;
  if (m.op === "status")
    return state.active
      ? state
      : { text: (await chrome.storage.session.get("last")).last };
  if (m.op === "start") {
    try {
      await start(m);
      globalThis.lastStartMode = "direct";
    } catch (e) {
      if (!/invoked/i.test(e.message)) throw e;
      await start({ ...m, direct: true });
      globalThis.lastStartMode = "picker";
    }
  }
  if (m.op === "end") await stop();
  if (m.op === "pause" && port && !state.finishing) {
    state.paused = !state.paused;
    await audio("pause", { paused: state.paused });
    await show();
  }
  if (s.url === chrome.runtime.getURL("audio.html") && port) {
    if (m.op === "block") {
      if (++lost > 10) {
        await cleanup("Transcription fell behind. Check the partial note.");
        return;
      }
      port.postMessage({ op: "audio", data: m.data, t0: m.t0, me: m.me });
    }
    if (m.op === "flush") port.postMessage({ op: "end" });
    if (m.op === "failure") await cleanup(m.error);
  }
  return { ok: true };
}
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (m.to === "audio") return;
  handle(m, s).then(reply, (e) => reply({ error: e.message }));
  return true;
});
chrome.tabs.onRemoved.addListener((id) => {
  if (id === tabId) stop();
});
chrome.tabs.onUpdated.addListener((id, c) => {
  if (
    id === tabId &&
    (c.status === "loading" || (c.url && new URL(c.url).pathname !== callPath))
  )
    stop();
});
async function onShortcut(command, tab) {
  if (command !== "confirm-start" || state.active || port ||
      !tab?.url?.startsWith("https://meet.google.com/")) return;
  const { mic, lang } = await chrome.storage.local.get(["mic", "lang"]);
  if (state.active || port) return;
  try {
    await start({ tab: tab.id, consent: true, mic: mic === "both", lang: lang || "auto" });
  } catch (e) {
    if (!state.active) await publish(e.message, false);
  }
}
chrome.commands.onCommand.addListener(onShortcut);