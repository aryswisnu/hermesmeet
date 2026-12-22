let ctx,
  tab,
  microphone,
  node,
  paused = false,
  ended = false,
  watchdog;
let pendingMic = [],
  used = 0,
  blockT0 = 0,
  me = [],
  win = { n: 0, mic: 0, tab: 0 },
  buffer = new Int16Array(16000 * 20),
  queue = Promise.resolve(),
  micOn = false;
const send = (msg) => chrome.runtime.sendMessage(msg);
function flush() {
  if (!used) return;
  const bytes = new Uint8Array(buffer.buffer, 0, used * 2);
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const data = btoa(text);
  const block = { op: "block", data, t0: blockT0, me: microphone ? me : null };
  used = 0;
  me = [];
  win = { n: 0, mic: 0, tab: 0 };
  queue = queue.then(() => send(block));
}
function gate(enabled) {
  micOn = enabled && !paused;
  if (!micOn) pendingMic = [];
  if (microphone) microphone.getAudioTracks()[0].enabled = micOn;
  clearTimeout(watchdog);
  watchdog = setTimeout(end, 4000);
}
async function begin(m) {
  if (m.id) tab = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: m.id },
    },
    video: false,
  });
  ctx = new AudioContext({ sampleRate: 16000 });
  const remote = ctx.createMediaStreamSource(tab);
  if (m.id) remote.connect(ctx.destination);
  const mixer = ctx.createChannelMerger(2);
  remote.connect(mixer, 0, 0);
  if (m.mic) {
    microphone = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    });
    ctx.createMediaStreamSource(microphone).connect(mixer, 0, 1);
  }
  gate(m.enabled);
  node = ctx.createScriptProcessor(4096, 2, 1);
  node.onaudioprocess = (e) => {
    if (paused || ended) return;
    const a = e.inputBuffer.getChannelData(0),
      b = e.inputBuffer.getChannelData(1);
    // Delay microphone samples so a mute detected on the next poll can discard them.
    if (micOn && microphone) pendingMic.push(b.slice());
    const voice = pendingMic.length > 4 ? pendingMic.shift() : null;
    const now = Date.now();
    for (let i = 0; i < a.length; i++) {
      if (!used) blockT0 = Math.round(now - ((a.length - i) * 1000) / 16000);
      const s = voice ? voice[i] : 0;
      win.mic += s * s;
      win.tab += a[i] * a[i];
      // Half-second windows where the mic dominates are labelled as the user.
      if (++win.n === 8000) {
        const mic = Math.sqrt(win.mic / 8000), tab = Math.sqrt(win.tab / 8000);
        me.push(mic > 0.01 && mic > 2 * tab ? 1 : 0);
        win = { n: 0, mic: 0, tab: 0 };
      }
      const v = a[i] + s;
      buffer[used++] = Math.round(Math.max(-1, Math.min(1, v)) * 32767);
      if (used === buffer.length) flush();
    }
  };
  mixer.connect(node);
  node.connect(ctx.destination);
  await ctx.resume();
  tab.getTracks()[0].onended = () => send({ op: "end" });
  return { ok: true };
}
async function end() {
  if (ended) return;
  ended = true;
  pendingMic = [];
  clearTimeout(watchdog);
  node?.disconnect();
  for (const s of [tab, microphone]) s?.getTracks().forEach((t) => t.stop());
  await ctx?.close();
  flush();
  await queue;
  await send({ op: "flush" });
}
chrome.runtime.onMessage.addListener((m, _, reply) => {
  if (m.to !== "audio") return;
  (async () => {
    if (m.op === "choose") {
      tab = await navigator.mediaDevices.getDisplayMedia({
        video:{displaySurface:"browser"}, audio:{suppressLocalAudioPlayback:false},
        monitorTypeSurfaces:"exclude",systemAudio:"exclude",surfaceSwitching:"exclude"
      });
      const video = tab.getVideoTracks()[0];
      const surface = video.getSettings().displaySurface;
      video.stop();
      tab.removeTrack(video);
      if (surface !== "browser" || !tab.getAudioTracks().length) throw Error('Select the Meet tab with tab audio.');
      return {ok:true};
    }
    if (m.op === "begin") return begin(m);
    if (m.op === "pause") {
      paused = m.paused;
      gate(false);
      if (paused) flush();
    }
    if (m.op === "heartbeat") gate(m.mic);
    if (m.op === "end") await end();
    return { ok: true };
  })().then(reply, (e) => reply({ error: e.message }));
  return true;
});