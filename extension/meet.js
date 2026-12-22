function inspect() {
  const labels = [
    ...document.querySelectorAll(
      "button[aria-label],[role=button][aria-label]",
    ),
  ]
    .filter((e) => e.getClientRects().length && !e.disabled)
    .map((e) => e.getAttribute("aria-label"));
  const inCall = labels.some((s) =>
    /^(leave call|leave meeting|end call|keluar dari (panggilan|rapat)|akhiri panggilan)/i.test(
      s,
    ),
  );
  const mic =
    !labels.some((s) =>
      /^(turn on (your )?microphone|unmute|aktifkan mikrofon)/i.test(s),
    ) &&
    labels.some((s) =>
      /^(turn off (your )?microphone|mute (your )?microphone|nonaktifkan mikrofon|matikan mikrofon)/i.test(
        s,
      ),
    );
  return { inCall, mic, title: document.title, path: location.pathname };
}
let speech = [];
const seen = new WeakMap(), spoke = new Map();
function captionRegion() {
  return [...document.querySelectorAll("[role=region][aria-label], [aria-live][aria-label]")].find((e) =>
    /caption|teks|subtitle|subtitel/i.test(e.getAttribute("aria-label")),
  );
}
function readCaptions() {
  const region = captionRegion();
  if (!region) return;
  for (const img of region.querySelectorAll("img")) {
    const header = img.parentElement, item = header?.parentElement;
    if (!item || !region.contains(item) || item === region) continue;
    const who = header.querySelector("span")?.textContent.trim();
    const text = item.lastElementChild?.textContent || "";
    if (!who || seen.get(item) === text) continue;
    seen.set(item, text);
    const now = Date.now();
    if (now - (spoke.get(who) || 0) < 300) continue;
    spoke.set(who, now);
    speech.push({ t: now, who });
  }
  speech = speech.slice(-500);
}
function captionsOn() {
  if (captionRegion()) return;
  const button = [...document.querySelectorAll("button[aria-label]")].find((b) =>
    /^(turn on (closed )?captions|aktifkan teks)/i.test(b.getAttribute("aria-label")),
  );
  if (button) button.click();
  else document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "c", code: "KeyC", bubbles: true }));
}
chrome.runtime.onMessage.addListener((m, _, reply) => {
  if (m.op === "started") {
    speech = [];
    captionsOn();
    prompted = location.pathname;
    reminder?.remove();
  }
  if (m.op === "inspect" && m.drain) {
    readCaptions();
    reply({ ...inspect(), speech: speech.splice(0) });
  } else if (m.op === "inspect") reply(inspect());
});
window.addEventListener("pagehide", () =>
  chrome.runtime.sendMessage({ op: "left" }).catch(() => {}),
);
let prompted, reminder;
function checkReminder() {
  if (!chrome.runtime?.id) {
    clearInterval(reminderTimer);
    reminder?.remove();
    return;
  }
  if (document.hidden) return;
  if (!/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\b/.test(location.pathname) || !inspect().inCall) {
    prompted = null;
    reminder?.remove();
    return;
  }
  if (prompted === location.pathname) return;
  prompted = location.pathname;
  reminder?.remove();
  const box = document.createElement('aside');
  reminder = box;
  box.id = 'hermes-meet-reminder';
  box.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;max-width:calc(100vw - 32px)';
  const root = box.attachShadow({mode:'open'});
  root.innerHTML = `<style>
    .card{font:14px/1.5 Futura,"Century Gothic","Avenir Next",sans-serif;color:#fff;background:#000;border:1px solid #fff;padding:14px 16px 16px;box-shadow:0 10px 28px #0008;width:300px;max-width:calc(100vw - 72px);display:grid;gap:10px}
    .top{display:flex;align-items:center;gap:10px}
    .logo{width:30px;height:30px;border-radius:50%;border:1px solid #fff;padding:2px;flex:none}
    .logo img{width:100%;height:100%;border-radius:50%;display:block}
    strong{flex:1;font:400 18px/1 Didot,"Bodoni 72",Georgia,serif;letter-spacing:.4px}
    .pill{font:500 9px Futura,sans-serif;letter-spacing:2px;text-transform:uppercase;border:1px solid #fff;padding:3px 7px}
    button{cursor:pointer;background:none;border:0;color:#9a9a9a;font-size:18px;line-height:1;padding:2px 4px}
    button:hover{color:#000;background:#fff}
    p{margin:0;font:italic 15px/1.4 Didot,"Bodoni 72",Georgia,serif;color:#e6e6e6}
    kbd{font:500 11px Futura,sans-serif;letter-spacing:1px;border:1px solid #fff;padding:1px 6px;color:#fff}
    span{color:#9a9a9a;font-size:12.5px}
    span:empty{display:none}
  </style><div class="card" role="status"><div class="top"><i class="logo"><img src="${chrome.runtime.getURL('icons/hermes-48.png')}" alt=""></i><strong>Hermes Meet</strong><b class="pill">Ready</b><button aria-label="Dismiss reminder">×</button></div>
    <p>After everyone agrees, click the Hermes Meet icon in the toolbar ↗ and press Start.</p>
    <span></span></div>`;

  root.querySelector('button').onclick = () => box.remove();
  document.body.append(box);
  chrome.runtime.sendMessage({op:'shortcut'}).then(key=>{
    if (!key) return;
    const span = root.querySelector('span');
    span.append('Or press ');
    const k = document.createElement('kbd');
    k.textContent = key;
    span.append(k, ' to start right away.');
  }).catch(()=>{});
}
const reminderTimer = setInterval(checkReminder, 1000);
checkReminder();