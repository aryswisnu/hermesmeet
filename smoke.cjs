const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  path = require("path"),
  fs = require("fs");
const dir = path.join(__dirname, "extension");
(async () => {
  const profile = fs.mkdtempSync(path.join(process.env.TMPDIR, "hm-test-"));
  const hosts = path.join(profile,"NativeMessagingHosts");
  fs.mkdirSync(hosts);
  const host = "local.hermes.meet";
  // Run the helper with default settings, never a real config.json. Run this whole test with HOME set to a temp dir.
  const wrapper = path.join(profile, "host.sh");
  fs.writeFileSync(wrapper, `#!/bin/sh\nHM_CONFIG='${path.join(profile, "no-config.json")}' exec /opt/homebrew/bin/python3 '${path.join(__dirname, "host.py")}' "$@"\n`, { mode: 0o700 });
  fs.writeFileSync(path.join(hosts,host+".json"),JSON.stringify({
    name:host,description:"Test",type:"stdio",path:wrapper,
    allowed_origins:["chrome-extension://iocjpomfbcjhkhddgpjgeffkhkoeieff/"]
  }));
  const ctx = await chromium.launchPersistentContext(
    profile,
    {
      channel: "chromium",
      executablePath: process.env.PW_CHROME || undefined,
      headless: true,
      ignoreDefaultArgs: ["--mute-audio"],
      args: [
        ...(process.env.TEST_DIRECT || process.env.TEST_OPEN ? ['--auto-select-tab-capture-source-by-title=Test Meeting'] : []),
        "--enable-unsafe-extension-debugging",
        `--disable-extensions-except=${dir}`,
        `--load-extension=${dir}`,
        "--autoplay-policy=no-user-gesture-required",
      ],
    },
  );
  try {
    const sw =
      ctx.serviceWorkers()[0] ||
      (await ctx.waitForEvent("serviceworker", { timeout: 4000 }));
    const origin = new URL(sw.url()).host;
    const meet = await ctx.newPage();
    await meet.route("https://meet.google.com/**", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<title>Test Meeting</title><button aria-label="Leave call">Leave</button><button aria-label="Turn off microphone" data-is-muted="false">Mic</button><button aria-label="Turn on captions" id="cc">CC</button>' +
          '<script>document.getElementById("cc").onclick=()=>{if(document.querySelector("[role=region]"))return;const r=document.createElement("div");r.setAttribute("role","region");r.setAttribute("aria-label","Captions");' +
          'r.innerHTML=\'<div><div><div><img src="https://lh3.googleusercontent.com/a/x" data-iml="1"><span>Test Speaker</span></div><div class="t">Hello</div></div></div>\';document.body.append(r);' +
          'let n=0;setInterval(()=>{r.querySelector(".t").textContent="Hello "+(++n)},250)}</script>',
      }),
    );
    await meet.goto("https://meet.google.com/abc-defg-hij");
    assert.equal(await meet.title(), "Test Meeting");
    const notice = meet.locator('#hermes-meet-reminder');
    await notice.waitFor({timeout:3500});
    await meet.screenshot({path:process.env.TMPDIR+'/meet-reminder.png',clip:{x:870,y:0,width:410,height:260}});
    await notice.locator('[aria-label="Dismiss reminder"]').click();
    await meet.waitForTimeout(1400);
    assert.equal(await notice.count(),0);
    await meet.evaluate(()=>document.querySelector('button').setAttribute('aria-label','Join now'));
    await meet.waitForTimeout(1400);
    assert.equal(await notice.count(),0);
    await meet.evaluate(()=>document.querySelector('button').setAttribute('aria-label','Leave call'));
    await notice.waitFor({timeout:3500});
    assert(!(await sw.evaluate(()=>globalThis.eval('state.active'))));
    console.log(
      "Native",
      await sw.evaluate(async () => {
        try {
          return await chrome.runtime.sendNativeMessage("local.hermes.meet", {
            op: "check",
          });
        } catch (e) {
          return e.message;
        }
      }),
    );
    const popup = await ctx.newPage();
    await popup.goto(`chrome-extension://${origin}/popup.html`);
    await popup.waitForTimeout(400);
    assert(await popup.locator("#start").isDisabled());
    await popup.evaluate(()=>localStorage.clear());
    await meet.bringToFront();
    await popup.reload();
    await popup.waitForFunction(()=>!document.querySelector('#start').disabled,null,{timeout:4000});
    assert.equal(await popup.locator('input[type=checkbox]').count(), 0);
    assert.match(await popup.locator('#start').innerText(), /consent/i);
    assert(await popup.locator('#start').isEnabled());
    assert.equal(await popup.locator('#mic').inputValue(), 'tab');
    assert(await popup.locator('#weekLink').isVisible(), 'in a call the week list is one link away');
    assert(await popup.locator('#week').isHidden(), 'in a call setup comes first');
    await popup.selectOption('#mic','both');
    assert(await popup.locator('#start').isDisabled());
    assert(await popup.locator('#perm').isVisible());
    await popup.selectOption('#mic','tab');
    await popup.selectOption('#lang','en');
    await popup.reload();
    await popup.waitForFunction(()=>!document.querySelector('#start').disabled,null,{timeout:4000});
    assert.equal(await popup.locator('#lang').inputValue(),'en');
    assert.equal(await popup.locator('#mic').inputValue(),'tab');
    assert(!(await sw.evaluate(()=>globalThis.eval('state.active'))));
    await popup.selectOption('#lang','auto');
    await popup.screenshot({path:process.env.TMPDIR+'/meetquick.png',clip:{x:0,y:0,width:360,height:390}});
    console.log(origin, await popup.locator("body").innerText());
    const check = () =>
      sw.evaluate(async () => {
        const t = (await chrome.tabs.query({})).find((t) =>
          t.url?.includes("meet.google.com"),
        );
        return chrome.tabs.sendMessage(t.id, { op: "inspect" });
      });
    assert((await check()).inCall);
    await meet.bringToFront();
    if (!process.env.TEST_DIRECT && !process.env.TEST_OPEN) {
    const client = await ctx.browser().newBrowserCDPSession();
    const { targetInfos } = await client.send("Target.getTargets", {
      filter: [{ type: "tab" }],
    });
    console.log(targetInfos.map((t) => [t.url, t.type]));
    const targetInfo = targetInfos.find((t) =>
      t.url.includes("meet.google.com"),
    );
    await (
      await ctx.browser().newBrowserCDPSession()
    ).send("Extensions.triggerAction", {
      id: origin,
      targetId: targetInfo.targetId,
    });
    }
    await meet.evaluate(() => {
      window.actx = new AudioContext();
      window.osc = actx.createOscillator();
      let gain = actx.createGain();
      gain.gain.value = 0;
      osc.connect(gain).connect(actx.destination);
      osc.start();
    });
    assert((await sw.evaluate(()=>chrome.commands.getAll())).some(c=>c.name==='confirm-start' && c.shortcut));
    const countNotes = () => fs.existsSync(path.join(process.env.HOME,"Documents/ObsidianVault/Meetings")) ? fs.readdirSync(path.join(process.env.HOME,"Documents/ObsidianVault/Meetings")).length : 0;
    const notesBefore = countNotes();
    if (process.env.TEST_OPEN) {
      await popup.close();
      assert.equal(await notice.locator('button').count(), 1, 'reminder must only have the dismiss button');
      assert.match(await notice.locator('[role=status]').innerText(), /toolbar/);
      await sw.evaluate(()=>chrome.action.openPopup());
      await meet.waitForTimeout(800);
      console.log('notice:',await notice.locator('span').allTextContents());
      const bc = await ctx.browser().newBrowserCDPSession();
      const t = (await bc.send('Target.getTargets')).targetInfos.filter(x=>x.url.includes('popup.html'));
      console.log('popup targets:',t.map(x=>[x.type,x.url.slice(-11)]));
      assert(t.length,'popup did not open');
      const {sessionId} = await bc.send('Target.attachToTarget',{targetId:t[0].targetId,flatten:false});
      let seq = 0; const waiting = new Map();
      bc.on('Target.receivedMessageFromTarget', e => {
        const msg = JSON.parse(e.message);
        if (waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
      });
      const inPopup = (method, params) => new Promise((resolve, reject) => {
        const id = ++seq;
        waiting.set(id, msg => msg.error ? reject(Error(msg.error.message)) : resolve(msg.result));
        bc.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({id,method,params})}).catch(reject);
      });
      let box;
      for (let i = 0; i < 40 && !box; i++) {
        const r = await inPopup('Runtime.evaluate',{returnByValue:true,expression:
          "(()=>{const b=document.querySelector('#start');if(!b||b.disabled)return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()"});
        box = r.result.value;
        if (!box) await meet.waitForTimeout(100);
      }
      assert(box,'popup start never enabled');
      for (const type of ['mousePressed','mouseReleased'])
        await inPopup('Input.dispatchMouseEvent',{type,x:box.x,y:box.y,button:'left',clickCount:1});
      await meet.waitForTimeout(1800);
      console.log('Open mode:',await sw.evaluate(()=>globalThis.lastStartMode));
      assert.equal(countNotes() - notesBefore, 1, 'failed first attempt left an extra note');
      assert.doesNotMatch((await sw.evaluate(()=>chrome.storage.session.get('last'))).last || '', /invoked/, 'raw invocation error shown');
    } else if (process.env.TEST_SHORTCUT) {
      await popup.close();
      await sw.evaluate(async()=>{
        const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
        await onShortcut('confirm-start',tab);
      });
    } else await popup.locator("#start").click();
    await meet.waitForTimeout(1200);
    const state = () => sw.evaluate(() => globalThis.eval("state"));
    console.log("after start", await state());
    assert((await state()).active);
    await notice.waitFor({state:"detached",timeout:3000});
    console.log("PASS prompt, dismissal, rejoin, no auto-capture and hide on start");
    await sw.evaluate(() => {
      globalThis.stats = [];
      chrome.runtime.onMessage.addListener((m) => {
        if (m.op === "block") {
          const b = Int16Array.from(
            new Int16Array(
              Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0)).buffer,
            ),
          );
          stats.push([
            b.length,
            b.reduce((v, n) => Math.max(v, Math.abs(n)), 0),
          ]);
        }
      });
    });
    await meet.evaluate(() =>
      document
        .querySelectorAll("button")[1]
        .setAttribute("aria-label", "Turn on microphone"),
    );
    assert.equal((await check()).mic, false);
    const controls = async () => {
      const w = await ctx.newPage();
      await w.goto(`chrome-extension://${origin}/popup.html`);
      await w.locator("#pause").click({ timeout: 2000 });
      await meet.waitForTimeout(400);
    };
    await controls();
    assert((await state()).paused);
    await controls();
    assert(!(await state()).paused);
    await meet.evaluate(
      async (b) => {
        const a = actx.createBufferSource();
        a.buffer = await actx.decodeAudioData(
          Uint8Array.from(atob(b), (c) => c.charCodeAt(0)).buffer,
        );
        a.connect(actx.destination);
        await new Promise((r) => {
          a.onended = r;
          a.start();
        });
      },
      fs.readFileSync(process.env.HM_WAV).toString("base64"),
    );
    await meet.waitForTimeout(600);
    await meet.evaluate(() => document.querySelector("button").remove());
    assert(!(await check()).inCall);
    await meet.waitForTimeout(5000);
    const s = await state();
    console.log(s, await sw.evaluate(() => stats));
    assert(!s.active && s.text.startsWith("Saved: "));
    const note = fs.readFileSync(
      path.join(process.env.HOME, "Documents/ObsidianVault/Meetings", s.text.slice(7)),
      "utf8",
    );
    assert.match(note, /budget/i);
    assert(await meet.locator('[role=region][aria-label=Captions]').count(), 'captions were not turned on');
    assert.match(note, /\*\*\d\d:\d\d Test Speaker:\*\* .*budget/i, 'caption speaker label missing');
    console.log('PASS captions on and speaker label');
    assert.match(s.text,/ Test Meeting [0-9a-f]{6}\.md$/);
    assert(note.startsWith('# Test Meeting\n'));
    const saved = await ctx.newPage();
    await saved.goto(`chrome-extension://${origin}/popup.html`);
    const link = saved.locator('#openNote');
    await link.waitFor({timeout:2000});
    assert.equal(await link.getAttribute('href'),'obsidian://open?vault=ObsidianVault&file=Meetings%2F'+encodeURIComponent(s.text.slice(7)));
    assert(await saved.locator('#savedSummary').isVisible(), 'finished meeting shows a Summary button');
    await saved.screenshot({path:process.env.TMPDIR+'/meet-note.png',clip:{x:0,y:0,width:360,height:400}});
    await saved.evaluate(()=>chrome.storage.session.set({last:'No speech recognized.'}));
    await saved.waitForFunction(()=>document.querySelector('#openNote').hidden,null,{timeout:2000});
    console.log('PASS exact saved note URL and no stale link on failure');
    console.log(
      "PASS consent, mute detection, pause, resume, real tab audio, automatic stop and note",
      note.slice(0, 230),
    );
    const stuck = await sw.evaluate(async () => {
      state = { active: true, text: "Starting..." };
      port = null;
      await stop();
      return state.active;
    });
    assert.equal(stuck, false, "Stop must cancel a session stuck before the helper starts");
    console.log("PASS stop cancels a stuck start");
  } finally {
    await ctx.close();
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:5});
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});