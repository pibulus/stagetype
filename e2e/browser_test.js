// deno-lint-ignore-file no-window
// Most of this file runs inside the page (window.*), so it stays plain JavaScript.
// End-to-end browser suite: drives every page in headless Chromium against an in-process relay and a
// mock Deepgram. Run with `deno task e2e`. Screenshots land in e2e/screenshots (gitignored).
//
// Chromium: set CHROMIUM_PATH, or install Playwright's build once with
//   deno run -A npm:playwright@1.56.1 install chromium
import { chromium } from "playwright-core";
import { mockDeepgram } from "./mock_deepgram.ts";

const upstream = mockDeepgram(0);
Deno.env.set("DEEPGRAM_API_KEY", "test-key");
Deno.env.set("DEEPGRAM_URL", `ws://localhost:${upstream.addr.port}/listen`);
Deno.env.set("STAGETYPE_DEEPGRAM_PASS", "studio-test-pass");
const { handler } = await import("../server.ts");
const relay = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen() {} }, handler);
const base = `http://localhost:${relay.addr.port}`;
const SHOTS = new URL("./screenshots", import.meta.url).pathname;
await Deno.mkdir(SHOTS, { recursive: true });
let failed = 0;
const errors = [];
const browser = await chromium.launch({
  executablePath: Deno.env.get("CHROMIUM_PATH") || undefined,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
// Everything below runs inside this guard. A thrown wait (a stale expectation, a page that never
// settles) used to skip the cleanup at the bottom, leaving Chromium and the relays alive: the
// process never exited, so CI hung until the job timed out and reported "cancelled" instead of the
// real failure. Now a broken step fails fast and the run still tears itself down.
try {
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
const track = (page, name) => {
  page.on("pageerror", (e) => errors.push(`[${name}] pageerror: ${e.message}`));
  // A 404 on a room's stream is expected and designed for (ended rooms, wrong join codes, demo ids before a scan).
  page.on("console", (m) => { if (m.type() === "error" && !/status of 404/.test(m.text())) errors.push(`[${name}] console: ${m.text()}`); });
};
const ok = (cond, msg) => { console.log((cond ? "PASS " : "FAIL ") + msg); if (!cond) failed++; };

// Presenter
const p = await ctx.newPage(); track(p, "presenter");
// Headless Chromium has no working SpeechRecognition; stand in a fake so the local-mic path runs.
await p.addInitScript(() => {
  window.__recs = [];
  window.SpeechRecognition = class {
    constructor() { this.started = false; window.__recs.push(this); }
    start() { this.started = true; }
    stop() { this.started = false; this.onend?.(); }
    emit(text, isFinal) {
      this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });
    }
  };
  window.__rec = () => window.__recs.at(-1);
});
await p.goto(base + "/");
ok(await p.evaluate(() => typeof qrcode === "function"), "vendored qrcode.js loads");
const endTalk = async (pg = p) => {
  await pg.click("#stopBtn");
  await pg.click("#stopBtn");
};
// Lobby Lapel mic quick button opens private lapel mic modal in one click before going live
await p.waitForSelector("#lobbyMicBtn:not([disabled])");
await p.click("#lobbyMicBtn");
ok(await p.$eval("#fsModal", (m) => m.classList.contains("open")) && (await p.textContent("#fsNote")).includes("Keys ride"), "lobby Lapel mic button opens private pairing QR directly");
await p.keyboard.press("Escape");
await p.click("#startBtn");
await p.waitForSelector("#stopBtn:not([hidden])");
const url = await p.textContent("#urlDisplay");
ok(/\/live\/[a-z0-9]{32}$/.test(url), "room opened, audience URL shown: " + url);
ok((await p.$$eval("#qrGraphic svg", (n) => n.length)) === 1, "QR svg rendered");
ok(!(await p.$eval("#pauseBtn", (b) => b.hidden)), "pause button visible while live");
ok(!(await p.isVisible("#startBtn")) && await p.isVisible("#stopBtn"), "start button really hidden while live, end talk shown");
const roomId = url.split("/").pop();
// Room Ticket collapses cleanly into the top-right pill when live so the caption stage stays centered!
ok(await p.evaluate(() => document.body.dataset.roomCollapsed === "1"), "Room Ticket auto-collapses on going live");
await p.click("#roomToggleBtn");
ok(await p.evaluate(() => document.body.dataset.roomCollapsed !== "1"), "clicking room pill opens the Room Ticket popover");
// one clean QR on the front face; secondary room tools (code, copy link, project QR, lapel mic) live on the flipped back face
ok((await p.getAttribute("#roomTicket", "data-flipped")) === "0", "Room Ticket defaults to clean front QR face");
await p.click("#ticketFlipBtn");
ok((await p.getAttribute("#roomTicket", "data-flipped")) === "1", "Room Ticket flips to tools back face");
await p.click("#micBtn");
const micUrl = await p.evaluate(() => micUrl());
const token = micUrl.split("#")[1];
ok(token && token.length === 32, "mic pairing URL carries 32-char token");
ok((await p.textContent("#urlDisplay")).endsWith(roomId), "secret mic token never leaks into #urlDisplay");
ok((await p.textContent("#fsNote")).includes("Keys ride"), "pairing card warns about projecting the mic QR");
ok(await p.$eval("#fsModal", (m) => m.classList.contains("open")), "pairing card opens the modal");
await p.keyboard.press("Escape");
ok((await p.textContent("#urlDisplay")).endsWith(roomId), "card keeps the room link after the pairing card closes");
await p.click("#fsQrBtn"); ok(await p.$eval("#fsModal", (m) => m.classList.contains("open")), "fullscreen modal opens");
ok(await p.isVisible("#fsHost") && (await p.textContent("#fsHost")).includes("/join"), "fullscreen projector visibly prints the /join host");
ok((await p.textContent("#fsNote")).includes("Project"), "projector card is the audience copy");
await p.keyboard.press("Escape"); ok(await p.$eval("#fsModal", (m) => !m.classList.contains("open")), "escape closes modal");
await p.click("#ticketFlipBackBtn");
ok((await p.getAttribute("#roomTicket", "data-flipped")) === "0", "Room Ticket flips cleanly back to front QR face");
await p.keyboard.press("Escape");
ok(await p.evaluate(() => document.body.dataset.roomCollapsed === "1"), "Escape collapses live Room Ticket popover");
ok(await p.evaluate(() => window.__rec()?.started === true), "local recogniser started");
// Verify live stage toolbar stays strictly single-row at desktop width!
const rowCheck = await p.evaluate(() => {
  const tops = [...document.querySelectorAll(".stage-controls > *")].filter((el) => getComputedStyle(el).display !== "none").map((el) => Math.round(el.getBoundingClientRect().top));
  return Math.max(...tops) - Math.min(...tops) <= 6;
});
ok(rowCheck, "live stage controls stay on one crisp single row");

// Audience
const a = await ctx.newPage(); track(a, "audience");
await a.goto(`${base}/live/${roomId}`);
await a.waitForFunction(() => document.querySelector("#state").textContent === "Live");
ok(true, "audience connected, state Live");
// Presenter learns live reader count immediately via SSE without needing a POST ping!
await p.waitForFunction(() => document.querySelector("#compactCount").textContent === "1 reading");
ok(true, "presenter updates live reader count immediately via SSE: 1 reading");

// Mic page (token in hash; over http on localhost so no https warning)
const m = await ctx.newPage(); track(m, "mic");
await m.goto(`${base}/mic/${roomId}#${token}`);
ok(!(await m.textContent("#err")).includes("https"), "mic page: no https warning on localhost, err=" + JSON.stringify(await m.textContent("#err")));

// Push lines via API as the phone mic would
const push = (body) => fetch(`${base}/api/room/${roomId}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then(r => r.json());
await push({ text: "typing away", final: false });
await a.waitForFunction(() => document.querySelector("#waiting")?.hidden === true && document.querySelector("#statsPill").textContent === "2 words");
ok(true, "audience hides waiting state and counts live interim words immediately");
await push({ text: "First sentence.", final: true });
await push({ text: "First sentence.", final: true }); // genuine repeat must not be swallowed
await push({ text: "Second sentence.", final: true });
await a.waitForFunction(() => document.querySelectorAll("#feed p:not(#interim)").length === 3);
ok(true, "audience received 3 finals (repeat kept)");
// local mic final goes through the relay exactly once
await p.evaluate(() => { window.__rec().emit("mid sentence", false); window.__rec().emit("Local line.", true); });
await a.waitForFunction(() => document.querySelectorAll("#feed p:not(#interim)").length === 4);
await p.waitForFunction(() => document.querySelector("#ticker").textContent.includes("Local line."));
await new Promise((r) => setTimeout(r, 300));
ok((await p.textContent("#ticker")).split("Local line.").length === 2, "local final shows once on ticker (relay echo, no local dup)");
await p.waitForFunction(() => document.querySelectorAll("#ticker span.fresh-lead").length === 1);
const tick = await p.textContent("#ticker");
ok(
  tick.includes("First sentence.") && tick.includes("Second sentence.") && tick.includes("Local line.") &&
    (await p.$$eval("#ticker .fresh-accent", (n) => n.length)) === 0,
  "live console ticker shows rolling history (4 lines) with calm 3-state text (no competing fresh-accent box): " + JSON.stringify(tick.trim()),
);
const count = await push({ text: "", final: false });
ok(count.listeners === 2, "server sees 2 listeners (presenter + audience): " + count.listeners);
await p.evaluate(() => push({ ping: true }));
await p.waitForFunction(() => document.querySelector("#countBadge").textContent === "1 reading");
ok(true, "presenter badge excludes itself: 1 reading");

// Space pauses (not ends)
await p.click("body", { position: { x: 5, y: 5 } });
await p.keyboard.press("Space");
await p.waitForFunction(() => document.querySelector("#pauseBtn").textContent === "Resume");
ok(await p.$eval("#stopBtn", (b) => !b.hidden), "space paused mic, room still open");
ok(await p.evaluate(() => window.__rec().started === false), "recogniser stopped while paused");
ok((await p.textContent("#micSource")).includes("paused"), "mic pill shows paused");
await p.keyboard.press("Space");
await p.waitForFunction(() => document.querySelector("#pauseBtn").textContent === "Pause");
ok(await p.evaluate(() => window.__rec().started === true), "space resumed: fresh recogniser running");

// Audience reconnect with offset: simulate by reloading, should not duplicate
await a.reload();
await a.waitForFunction(() => document.querySelectorAll("#feed p:not(#interim)").length === 4);
ok(true, "audience reload replays backlog exactly once");

// Take screenshots
await p.screenshot({ path: `${SHOTS}/presenter.png` });
await a.setViewportSize({ width: 430, height: 880 });
await a.screenshot({ path: `${SHOTS}/audience.png` });
await m.setViewportSize({ width: 430, height: 880 });
await m.evaluate(() => { document.body.classList.add("live", "started"); document.querySelector("#go").classList.add("live"); document.querySelector("#goLabel").textContent = "Pause"; document.querySelector("#goSub").textContent = "Broadcasting to room"; document.querySelector("#pulseAura").classList.add("active"); document.querySelector("#stateText").textContent = "Live on stage"; document.querySelector("#state").classList.add("on"); document.querySelector("#pocketBtn").hidden = false; finals.push("Second sentence.", "Local line."); words = 4; listeners = 2; stats(); renderSettled(false); render("and this is what"); });
await new Promise((r) => setTimeout(r, 260));
await m.screenshot({ path: `${SHOTS}/mic.png` });

// End talk: single click arms 2-step confirmation without killing the room; Space disarms & pauses (never ends!); Escape disarms & blurs; two clicks end cleanly
await p.click("#stopBtn");
ok(
  (await p.textContent("#stopBtn")) === "End talk?" &&
    (await p.$eval("#stopBtn", (b) => b.classList.contains("armed"))) &&
    (await a.textContent("#state")) === "Live",
  "first click on End arms 'End talk?' without killing the live room",
);
await p.keyboard.press("Space");
await p.waitForFunction(() => document.querySelector("#pauseBtn").textContent === "Resume");
ok(
  (await p.textContent("#stopBtn")) === "End" &&
    (await a.$eval("#endCard", (c) => c.hidden)) &&
    (await a.textContent("#state")) !== "Talk ended",
  "pressing Space while End is armed disarms End and pauses mic (never ends talk!)",
);
await p.keyboard.press("Space");
await p.waitForFunction(() => document.querySelector("#pauseBtn").textContent === "Pause");
await p.click("#stopBtn");
await p.keyboard.press("Escape");
ok(
  (await p.textContent("#stopBtn")) === "End" &&
    !(await p.$eval("#stopBtn", (b) => b.classList.contains("armed"))),
  "Escape disarms End confirmation cleanly",
);
await p.keyboard.press("Space");
await p.waitForFunction(() => document.querySelector("#pauseBtn").textContent === "Resume");
ok(
  (await p.textContent("#stopBtn")) === "End" &&
    (await a.$eval("#endCard", (c) => c.hidden)) &&
    (await a.textContent("#state")) !== "Talk ended",
  "pressing Space after Escape disarm pauses mic instead of re-arming End",
);
await p.keyboard.press("Space");
await p.waitForFunction(() => document.querySelector("#pauseBtn").textContent === "Pause");
await endTalk();
await a.waitForFunction(() => !document.querySelector("#endCard").hidden);
ok(true, "audience got end card");
// Verify [hidden] buttons inside #endCard are genuinely NOT visible (no dead Share / Copy kept / Quote card leaks!)
ok(!(await a.isVisible("#copyKeptBtn")) && !(await a.isVisible("#quoteCardBtn")), "audience end card hides kept-only buttons when 0 lines are kept");
await new Promise((r) => setTimeout(r, 700));
await a.setViewportSize({ width: 430, height: 880 });
await a.screenshot({ path: `${SHOTS}/audience-end.png` });
ok((await p.textContent("#liveText")) === "Ended", "presenter shows Ended");
ok(await p.$eval("#pauseBtn", (b) => b.hidden), "pause hidden after end");
ok(!(await p.isVisible(".ticker-dock")) && (await p.textContent("#ticker")).trim() === "", "ended wrap screen hides ticker with zero lingering captions");

// Second talk: ticker must be clean
await p.click("#startBtn");
await p.waitForSelector("#stopBtn:not([hidden])");
ok((await p.textContent("#ticker")).trim() === "", "second talk starts with empty ticker");
await endTalk();

// Audience opens a dead room. This browser read that room earlier, so the saved copy comes back;
// a browser that never saw it gets a plain "Room closed" with no card.
const d = await ctx.newPage(); track(d, "dead");
await d.goto(`${base}/live/${roomId}`);
await d.waitForFunction(() => document.querySelector("#state").textContent === "Saved on this phone");
ok(!(await d.$eval("#endCard", (c) => c.hidden)) && (await d.$$eval("#feed p:not(#interim)", (n) => n.length)) === 4, "dead room on a phone that was there: saved copy and export card");
const fresh = await browser.newContext(); const d2 = await fresh.newPage(); track(d2, "dead-fresh");
await d2.goto(`${base}/live/${roomId}`);
await d2.waitForFunction(() => document.querySelector("#state").textContent === "Room closed");
ok(await d2.$eval("#endCard", (c) => c.hidden), "dead room on a phone that was never there: no card");
// Oracle P0 regression check: closed-room secondary button remains readable on dark themes (never 1.11:1 dark-on-dark)
await d2.evaluate(() => { document.documentElement.dataset.theme = "espresso"; });
const closedSecondaryColor = await d2.$eval("#closedCard .btn-link-secondary", (a) => getComputedStyle(a).color);
ok(closedSecondaryColor === "rgb(251, 241, 228)", "closed-room Try StageType button uses readable warm-cream ink in Espresso theme: " + closedSecondaryColor);
await fresh.close();

// ---- Title + ticker/reader preferences
await p.fill("#title", "COMP1010 Week 3");
await p.click("#startBtn");
await p.waitForSelector("#stopBtn:not([hidden])");
ok((await p.textContent("#qrTalk")) === "COMP1010 Week 3" && !(await p.$eval("#qrTalk", (e) => e.hidden)), "title shown on QR card");
ok(await p.$eval("#title", (i) => i.disabled), "title locked while live");
const url2 = await p.textContent("#urlDisplay"); const room2 = url2.split("/").pop();
const tok2 = (await p.evaluate(() => micUrl())).split("#")[1];
// ticker prefs: a style is a whole look (frame, face, weight), size carries the lines
await p.click("#openOptionsBtn");
await p.waitForSelector("#optionsModal.open");
await p.click('#optionsModal [data-pref="size"] [data-v="50px"]');
await p.click('#optionsModal [data-pref="style"] [data-v="hemingway"]');
await p.click('#optionsModal [data-pref="flow"] [data-v="settled"]');
const tk = await p.$eval("#ticker", (t) => ({ face: t.dataset.face, flow: t.dataset.flow, ring: t.dataset.ring, style: t.dataset.style, ff: getComputedStyle(t).fontFamily, fw: getComputedStyle(t).fontWeight, depth: t.style.getPropertyValue("--ticker-depth") }));
const optPrev = await p.$eval("#optLivePreview", (el) => ({ style: el.dataset.style, ring: el.dataset.ring, flow: el.dataset.flow }));
ok(tk.style === "hemingway" && tk.face === "fraunces" && tk.ff.includes("Fraunces") && tk.fw === "400" && tk.depth === "3" && tk.flow === "settled" && tk.ring === "clay", "style preset carries face, weight and frame: " + JSON.stringify(tk));
ok(optPrev.style === "hemingway" && optPrev.ring === "clay" && optPrev.flow === "settled", "Options live preview mirrors chosen look immediately: " + JSON.stringify(optPrev));
// Verify Options modal Flow segmented control never overflows its container!
const moreClean = await p.evaluate(() => {
  const seg = document.querySelector("#optionsModal .opt-flow");
  const btns = [...seg.querySelectorAll("button")];
  const sr = seg.getBoundingClientRect();
  return btns.every((b) => b.getBoundingClientRect().right <= sr.right + 1);
});
ok(moreClean, "Options modal Flow segmented control fits cleanly inside its border");
await p.click('#optionsModal [data-pref="style"] [data-v="brut"]');
ok((await p.$eval("#ticker", (t) => t.dataset.ring)) === "ink", "each style carries its own frame");
await p.click('#optionsModal [data-pref="style"] [data-v="ink"]');
ok((await p.evaluate(() => localStorage.getItem("st-style"))) === "ink", "ticker prefs persisted");
await p.click("#closeOptionsBtn");
const fontsLoaded = await p.evaluate(async () => { await document.fonts.load("700 20px Fraunces"); return document.fonts.check("700 20px Fraunces"); });
ok(fontsLoaded, "Fraunces webfont actually loads from /vendor/fonts");
const a2 = await ctx.newPage(); track(a2, "audience-title");
await a2.goto(`${base}/live/${room2}`);
await a2.waitForFunction(() => document.querySelector("#state").textContent === "Live");
ok((await a2.textContent("#talkTitle")) === "COMP1010 Week 3", "audience shows talk title");
ok((await a2.title()) === "COMP1010 Week 3 · StageType", "audience tab title uses talk title");
await a2.click("#panel summary");
await a2.selectOption("#face", "atkinson");
await a2.click('#weightSeg [data-v="700"]');
await a2.click('#flowSeg [data-v="settled"]');
const fd = await a2.$eval("#feed", (f) => ({ ff: getComputedStyle(f).fontFamily, fw: getComputedStyle(f).fontWeight, flow: document.documentElement.dataset.flow, interim: getComputedStyle(document.querySelector("#interim")).display }));
ok(fd.ff.includes("Atkinson") && fd.fw === "700" && fd.flow === "settled" && fd.interim === "none", "reader prefs applied: " + JSON.stringify(fd));
ok((await a2.evaluate(() => localStorage.getItem("stl-face"))) === "atkinson", "reader prefs persisted");
await a2.keyboard.press("Escape");
ok(!(await a2.$eval("#panel", (d) => d.open)), "Escape closes reader Aa settings panel");
const m2 = await ctx.newPage(); track(m2, "mic-title");
await m2.goto(`${base}/mic/${room2}#${tok2}`);
await m2.waitForFunction(() => document.querySelector("#talk").textContent === "COMP1010 Week 3");
ok(true, "mic page learns the title from the pairing ping");
const push2 = (body) => fetch(`${base}/api/room/${room2}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok2}` }, body: JSON.stringify(body) });
await push2({ text: "One.", final: true }); await push2({ text: "Two.", final: true }); await push2({ text: "Three.", final: true });
await push2({ text: "still talking", final: false });
await a2.waitForFunction(() => document.querySelectorAll("#feed p:not(#interim)").length === 3);
await p.waitForFunction(() => document.querySelectorAll("#ticker .prev").length === 2);
ok(true, "ticker shows 3 lines at depth 3");
ok((await p.$eval("#ticker .interim", (e) => getComputedStyle(e).display)) === "none", "settled flow hides interim on ticker");
await a2.setViewportSize({ width: 430, height: 880 });
await new Promise((r) => setTimeout(r, 450));
await a2.screenshot({ path: `${SHOTS}/audience-prefs.png` });
await p.click("#openOptionsBtn");
await p.waitForSelector("#optionsModal.open");
await p.screenshot({ path: `${SHOTS}/presenter-prefs.png` });
// keyboard navigation on .stage-select inside Options modal: ArrowDown opens and selects next option, Escape closes and restores focus
ok((await p.$$eval(".stage-select", (n) => n.length)) === 2, "custom Neo-Toybrut .stage-select popovers wrap selects (#lang and #faceSelect)");
await p.focus(".face-wrap .stage-select-btn");
const faceBefore = await p.inputValue("#faceSelect");
await p.keyboard.press("ArrowDown");
const faceAfter = await p.inputValue("#faceSelect");
ok(faceAfter !== faceBefore && (await p.getAttribute(".face-wrap .stage-select-btn", "aria-expanded")) === "true", ".stage-select ArrowDown opens menu and advances selection");
await p.keyboard.press("Escape");
ok((await p.getAttribute(".face-wrap .stage-select-btn", "aria-expanded")) === "false" && await p.evaluate(() => document.activeElement?.classList.contains("stage-select-btn")), ".stage-select Escape closes menu and restores focus");
await p.click("#closeOptionsBtn");
const vibeBefore = await p.evaluate(() => document.documentElement.dataset.vibe);
await p.click("#vibePill");
const vibeAfter = await p.evaluate(() => document.documentElement.dataset.vibe);
ok(vibeAfter !== vibeBefore && (vibeAfter === "night" || vibeAfter === "peach"), "vibe pill flips cleanly between Night Ink and Peach Sunset");
await p.click("#vibePill");
ok((await p.evaluate(() => document.documentElement.dataset.vibe)) === vibeBefore, "second click returns cleanly to original theme");
// elastic floating live #ticker geometry check across lines (zero vertical layout shift!)
const geomBefore = await p.evaluate(() => ({ frameH: document.querySelector(".ticker-frame").getBoundingClientRect().height, h: document.querySelector("#ticker").getBoundingClientRect().height, barTop: document.querySelector(".typed-bar").getBoundingClientRect().top }));
await push2({ text: "Long jumbo line one that wraps inside the fixed monitor box without shifting controls below.", final: true });
await push2({ text: "Long jumbo line two that also wraps inside the fixed monitor box.", final: true });
const geomAfter = await p.evaluate(() => ({ frameH: document.querySelector(".ticker-frame").getBoundingClientRect().height, h: document.querySelector("#ticker").getBoundingClientRect().height, barTop: document.querySelector(".typed-bar").getBoundingClientRect().top }));
ok(geomBefore.frameH >= 200 && Math.abs(geomBefore.h - geomAfter.h) < 0.5 && Math.abs(geomBefore.barTop - geomAfter.barTop) < 0.5, "floating live #ticker causes zero vertical layout shift");
// Duplicate inline QR tabs removed (safer Mic modal only); pinned Take-Home links reach reader!
ok((await p.$("#qrTabMic")) === null, "inline Phone mic tab removed to prevent accidental write-key screenshare");
// Title auto-primer only extracts real acronyms/compounds (never ransom-notes "The" or "Week")
ok((await p.evaluate(() => termsFrom("The Future of StageType and How Web Apps Work"))) === "StageType", "termsFrom extracts compounds/acronyms without ransom-noting plain Title Case words");
ok((await p.inputValue("#keyterms")) === "COMP1010", "COMP1010 Week 3 auto-primes only COMP1010");
await p.click("#openOptionsBtn");
await p.waitForSelector("#optionsModal.open");
await p.fill("#roomLinks", "Slides: https://maps.google.com/@-37.767,144.963,15z, https://madebypablo.app/slides");
await a2.waitForFunction(() => [...document.querySelectorAll("#linksList a")].some((a) => a.href.includes("madebypablo.app/slides")));
const readerHrefs = await a2.$$eval("#linksList a", (as) => as.map((a) => a.href));
ok(
  readerHrefs.includes("https://maps.google.com/@-37.767,144.963,15z") &&
    readerHrefs.includes("https://madebypablo.app/slides") &&
    !readerHrefs.some((h) => h.includes("144.0.3.195") || h.includes("://slides")),
  "Take-Home links preserve Google Maps commas and ignore plain words: " + JSON.stringify(readerHrefs),
);
// Clicking a caption while Aa popover is open dismisses Aa WITHOUT starring the line underneath!
await a2.click("#panel summary");
ok(await a2.$eval("#panel", (d) => d.open), "Aa panel opened before outside-click test");
const starsBefore = await a2.$$eval("#feed p.line.starred", (ns) => ns.length);
await a2.locator("#feed p.line").first().click({ position: { x: 12, y: 10 } });
ok(!(await a2.$eval("#panel", (d) => d.open)) && (await a2.$$eval("#feed p.line.starred", (ns) => ns.length)) === starsBefore, "outside-click closes Aa panel without starring the line underneath");
// Non-Latin fileStem fallback & email non-linkification in shared.js
ok(
  await a2.evaluate(() => !window.StageTypeShared.fileStem("日本語のトーク", "abc123").startsWith("-") && window.StageTypeShared.extractLinks(["email pablo@stagetype.app"]).length === 0),
  "shared.js handles non-Latin filenames and skips email addresses in LINK_RE",
);
await p.click("#closeOptionsBtn");
ok((await p.evaluate(() => applyRoomWords("welcome to stage type and soft stack", ["StageType", "SoftStack"]))) === "welcome to StageType and SoftStack", "client-side Room Words primer fixes proper nouns and CamelCase compounds");
await push2({ text: "Panel question.", final: true, speaker: "Host" });
await a2.waitForFunction(() => document.querySelector("#feed .speaker-tag")?.textContent === "Host");
await p.waitForFunction(() => transcript.includes("Panel question."));
ok(true, "speaker transition renders .speaker-tag badge on reader");
// prose() parity between presenter and audience across speaker turns
const [pProse, aProse] = await Promise.all([p.evaluate(() => prose(transcript, transcriptTimes, transcriptSpeakers, true)), a2.evaluate(() => prose(true))]);
ok(pProse === aProse && pProse.includes("**Host:** Panel question."), "presenter and audience prose() match on speaker transitions");
await endTalk();
await a2.waitForFunction(() => !document.querySelector("#endCard").hidden);
ok((await a2.textContent("#state")) === "Talk ended", "ends with 'Talk ended'");
ok((await a2.$$eval(".confetti", (n) => n.length)) === 0, "no confetti anywhere");
ok(await p.$eval("#title", (i) => !i.disabled), "title unlocked after end");

// ---- Join codes, typing box, standalone ticker
await p.click("#startBtn");
await p.waitForSelector("#stopBtn:not([hidden])");
const joinCode = await p.textContent("#joinCode");
ok(/^[A-Z]{4}$/.test(joinCode) && !(await p.$eval("#joinLine", (e) => e.hidden)), "console shows a 4-letter join code: " + joinCode);
await p.click("#roomToggleBtn");
await p.click("#ticketFlipBtn");
await p.click("#fsQrBtn");
ok((await p.textContent("#fsCodeText")) === joinCode && await p.isVisible("#fsCode"), "fullscreen card shows the code large");
await p.keyboard.press("Escape");
await p.click("#micBtn");
ok(await p.$eval("#fsCode", (e) => e.hidden), "the pairing card hides the four-letter code (it carries the write key)");
await p.keyboard.press("Escape");
await p.click("#ticketFlipBackBtn");
await p.keyboard.press("Escape");
const roomJ = (await p.textContent("#urlDisplay")).split("/").pop();
// join page: typing the code lands on the reader
const j = await ctx.newPage(); track(j, "join");
await j.goto(`${base}/join`);
await j.fill("#code", joinCode.toLowerCase());
await j.waitForURL(`**/live/${roomJ}`);
ok(true, "join page resolves the code to the reader");
await j.waitForFunction(() => document.querySelector("#state").textContent === "Live");
// wrong code shakes and explains
const j2 = await ctx.newPage(); track(j2, "join-bad");
await j2.goto(`${base}/join`);
await j2.fill("#code", "ZZZZ");
await j2.waitForFunction(() => document.querySelector("#err").textContent.length > 0);
ok((await j2.textContent("#err")).includes("No talk"), "bad code gets a clear message");
await j2.screenshot({ path: `${SHOTS}/join.png` });
// short link redirect
const j3 = await ctx.newPage(); track(j3, "join-short");
await j3.goto(`${base}/j/${joinCode}`);
await j3.waitForURL(`**/live/${roomJ}`);
ok(true, "/j/CODE redirects to the reader");
await j3.close();
// typing box: interim while typing, final on Enter — and rec.onend must NEVER steal or duplicate typed interim!
await p.click("#typed");
await p.keyboard.type("Typed by hand");
await j.waitForFunction(() => document.querySelector("#interim").textContent === "Typed by hand");
ok(true, "typing shows as interim on the phones");
await p.evaluate(() => { window.__rec().onend?.(); });
await new Promise((r) => setTimeout(r, 250));
ok((await j.$$eval("#feed p.line", (n) => n.length)) === 0, "rec.onend never steals or duplicates typed interim text");
await p.keyboard.press("Enter");
await j.waitForFunction(() => [...document.querySelectorAll("#feed p:not(#interim)")].some((x) => x.textContent === "Typed by hand"));
ok((await p.inputValue("#typed")) === "" && (await j.textContent("#interim")) === "", "Enter sends the line and clears the box and the interim");
// standalone ticker with prefs in the query string
const tkUrl = await p.evaluate(() => tickerUrl());
ok(tkUrl.includes(`/ticker/${roomJ}?`) && tkUrl.includes("face=") && tkUrl.includes("ring="), "second-screen URL carries the prefs: " + tkUrl.split("?")[1]);
const tkp = await ctx.newPage(); track(tkp, "ticker");
await tkp.setViewportSize({ width: 1280, height: 200 });
await tkp.goto(`${base}/ticker/${roomJ}?style=paper&face=inter&weight=500&depth=1&flow=settled&ring=lilac`);
await tkp.waitForFunction(() => document.querySelector("#ticker").textContent.includes("Typed by hand"));
const tkst = await tkp.evaluate(() => ({ style: document.body.dataset.style, ff: getComputedStyle(document.body).fontFamily, fw: getComputedStyle(document.body).fontWeight, bg: getComputedStyle(document.body).backgroundColor, prev: document.querySelectorAll(".prev").length }));
ok(tkst.style === "paper" && tkst.ff.includes("Inter") && tkst.fw === "500" && tkst.bg === "rgb(255, 253, 247)" && tkst.prev === 0, "standalone ticker honours query prefs: " + JSON.stringify(tkst));
await p.click("#typed"); await p.keyboard.type("half a"); await new Promise((r) => setTimeout(r, 400));
ok((await tkp.$eval(".interim", (e) => getComputedStyle(e).display)) === "none", "settled ticker hides typed interim");
await p.keyboard.press("Enter");
await tkp.waitForFunction(() => document.querySelector("#ticker").textContent.includes("half a"));
await tkp.screenshot({ path: `${SHOTS}/ticker-paper.png` });
const tki = await ctx.newPage(); track(tki, "ticker-ink");
await tki.setViewportSize({ width: 1280, height: 200 });
await tki.goto(`${base}/ticker/${roomJ}?face=fraunces&depth=2`);
await tki.waitForFunction(() => document.querySelector("#ticker").textContent.includes("half a"));
await tki.screenshot({ path: `${SHOTS}/ticker-ink.png` });
await p.screenshot({ path: `${SHOTS}/presenter-join.png` });
await p.click('.stage-controls [data-pref="style"] [data-v="paper"]');
ok((await p.$eval("#ticker", (t) => t.dataset.style)) === "paper", "console ticker switches to paper");
await p.click('.stage-controls [data-pref="style"] [data-v="ink"]');
await endTalk();
await tkp.waitForFunction(() => document.querySelector("#ticker").classList.contains("over"));
ok(true, "standalone ticker notices the end");
await p.waitForFunction((prev) => {
  const c = document.querySelector("#joinCode")?.textContent || "";
  return /^[A-Z]{4}$/.test(c) && c !== prev;
}, joinCode);
ok(
  await p.$eval("#typed", (i) => i.disabled) &&
    (await (await fetch(`${base}/api/join/${joinCode}`)).status) === 404,
  "typing box locks on end, old room code retires, and a fresh lobby pass stands ready",
);

// ---- Phone handoff: the laptop mic steps aside for the phone and only comes back on its own if the phone drops
await p.click("#startBtn");
await p.waitForSelector("#stopBtn:not([hidden])");
ok((await p.textContent("#micSource")) === "Laptop mic" && await p.evaluate(() => window.__rec().started === true), "laptop mic live before the phone joins");
ok(!(await p.$eval("#floatBtn", (b) => b.disabled)) || !(await p.evaluate(() => "documentPictureInPicture" in window)), "float button enabled while live where PiP exists");
const roomH = (await p.textContent("#urlDisplay")).split("/").pop();
const tokH = (await p.evaluate(() => micUrl())).split("#")[1];
// the real mic page announces itself on Go live
const mh = await ctx.newPage(); track(mh, "mic-handoff");
await mh.addInitScript(() => { window.SpeechRecognition = class { start() {} stop() { this.onend?.(); } }; });
await mh.goto(`${base}/mic/${roomH}#${tokH}`);
const mhPhoneId = await mh.evaluate(() => phoneId);
const phone = (body) => fetch(`${base}/api/room/${roomH}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokH}` }, body: JSON.stringify({ source: "phone", phone: mhPhoneId, ...body }) });
ok(await mh.isVisible("#guide") && (await mh.$$eval("#guide li", (l) => l.length)) === 3, "mic page shows the three-step guide before going live");
await mh.click("#go");
await p.waitForFunction(() => document.querySelector("#micSource").textContent === "Phone mic live");
ok(await p.evaluate(() => window.__rec().started === false && paused === true), "console paused the laptop recogniser when the phone went live");
ok((await p.textContent("#micSource")) === "Phone mic live" && (await p.textContent("#pauseBtn")) === "Resume", "console status shows the phone as the mic");
ok(!(await mh.isVisible("#guide")), "guide gives way to the echo once live");
// phone words flow with their source; nothing doubled
await phone({ text: "From the pocket.", final: true });
await p.waitForFunction(() => document.querySelector("#ticker").textContent.includes("From the pocket."));
ok((await p.textContent("#ticker")).split("From the pocket.").length === 2, "phone line appears once on the ticker");
// presenter pauses the phone: laptop stays paused, console says why
await mh.click("#go");
await p.waitForFunction(() => document.querySelector("#micSource").textContent === "Phone mic paused");
ok(await p.evaluate(() => paused === true && window.__rec().started === false), "laptop mic stays paused after a deliberate phone pause");
ok((await p.textContent("#notice")).includes("Resume"), "notice tells the presenter how to take over: " + JSON.stringify(await p.textContent("#notice")));
// phone back on, then it vanishes: after the server marks it lost the laptop comes back by itself
await mh.click("#go");
await p.waitForFunction(() => document.querySelector("#micSource").textContent === "Phone mic live");
await mh.close();
ok(true, "phone tab closed (goodbye sent on pagehide)");
await p.waitForFunction(() => document.querySelector("#micSource").textContent !== "Phone mic live", null, { timeout: 5000 });
ok((await p.textContent("#micSource")) === "Phone mic paused", "closing the phone tab announces a pause immediately: " + await p.textContent("#micSource"));
// simulate the lost case directly: live again, then silence past the threshold isn't testable in 45 s here,
// so check the console's lost handling via a synthetic event
await phone({ ping: true, live: true });
await p.waitForFunction(() => document.querySelector("#micSource").textContent === "Phone mic live");
await p.evaluate(() => onPhone(false, true));
ok(await p.evaluate(() => paused === false && window.__rec().started === true), "on a dropped phone the laptop mic resumes by itself");
ok((await p.textContent("#notice")).includes("back on"), "notice explains the takeover");
await p.screenshot({ path: `${SHOTS}/presenter-handoff.png` });
// presenter manually resumes while the phone is live: their call, allowed
await phone({ ping: true, live: false }); // sync the relay with the synthetic drop above
await p.waitForFunction(() => document.querySelector("#micSource").textContent === "Phone mic paused");
await phone({ ping: true, live: true });
await p.waitForFunction(() => document.querySelector("#micSource").textContent === "Phone mic live");
await p.click("body", { position: { x: 5, y: 5 } });
await p.keyboard.press("Space");
await p.waitForFunction(() => paused === false);
ok(await p.evaluate(() => paused === false && window.__rec().started === true), "space resumes the laptop mic even while the phone is live (presenter's call)");
await endTalk();
ok((await p.textContent("#micSource")) === "Laptop mic", "labels reset after the talk");

// ---- Transcript survives: on the phone, on the console, through a reload
await p.fill("#title", "Persist 101");
await p.click("#startBtn");
await p.waitForSelector("#stopBtn:not([hidden])");
const roomP = (await p.textContent("#urlDisplay")).split("/").pop();
const tokP = (await p.evaluate(() => micUrl())).split("#")[1];
const pushP = (text) => fetch(`${base}/api/room/${roomP}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokP}` }, body: JSON.stringify({ text, final: true, source: "phone" }) });
const ap = await ctx.newPage(); track(ap, "audience-persist");
await ap.goto(`${base}/live/${roomP}`);
await ap.waitForFunction(() => document.querySelector("#state").textContent === "Live");
for (let i = 1; i <= 60; i++) await pushP(`Sentence number ${i}.`);
await ap.waitForFunction(() => document.querySelectorAll("#feed p:not(#interim)").length === 60);
await p.waitForFunction(() => transcript.length === 60);
ok(await p.evaluate(() => finals.length === 50 && transcript.length === 60), "console keeps the full transcript beyond the ticker's 50-line tail");
await new Promise((r) => setTimeout(r, 1000));
ok(await ap.evaluate(() => JSON.parse(localStorage.getItem(`stl-talk-${location.pathname.split("/").pop()}`)).lines.length === 60), "reader saved 60 lines on the phone");
ok(await p.evaluate(() => JSON.parse(localStorage.getItem("st-talks"))[0].title === "Persist 101"), "console indexed the talk on this machine");
// console reload mid-talk resumes the same room
await p.reload();
await p.waitForFunction(() => typeof room !== "undefined" && room && room.id, null, { timeout: 10000 });
await p.waitForSelector("#stopBtn:not([hidden])");
ok((await p.evaluate(() => room.id)) === roomP && (await p.evaluate(() => transcript.length)) === 60, "console reload resumed the room with the transcript intact");
ok((await p.inputValue("#title")) === "Persist 101" && (await p.textContent("#notice")).includes("Picked"), "resumed console restores the title and says so");
await pushP("After the reload.");
await p.waitForFunction(() => transcript.length === 61);
ok(await p.evaluate(() => transcript[60] === "After the reload."), "lines keep flowing into the resumed transcript");
// console export during the talk
ok(!(await p.$eval("#saveTxMd", (b) => b.disabled)), "export enabled mid-talk");
await p.evaluate(() => { document.querySelector("#exportMenu").open = true; });
const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#saveTxMd")]);
ok(dl.suggestedFilename().startsWith("persist-101-") && dl.suggestedFilename().endsWith(".md"), "markdown named after the title: " + dl.suggestedFilename());
const md = await (await import("node:fs/promises")).readFile(await dl.path(), "utf8");
ok(md.startsWith("# Persist 101") && md.includes("Sentence number 60.") && md.includes("After the reload."), "markdown has the heading and every line");
// end the talk; the reader page and a fresh visit both keep it
await endTalk();
await ap.waitForFunction(() => !document.querySelector("#endCard").hidden);
ok((await p.textContent("#transcriptStat")).includes("saved on this machine") && !(await p.$eval("#saveTxTxt", (b) => b.disabled)) && await p.isVisible("#wrapSummary"), "console wrap card & export work after End talk");
const [dl2] = await Promise.all([p.waitForEvent("download"), p.click("#wrapTxtBtn")]);
ok(dl2.suggestedFilename().endsWith(".txt"), "txt export after end: " + dl2.suggestedFilename());
await new Promise((r) => setTimeout(r, 300));
const ap2 = await ctx.newPage(); track(ap2, "audience-restored");
await ap2.goto(`${base}/live/${roomP}`);
await ap2.waitForFunction(() => document.querySelector("#state").textContent === "Saved on this phone");
ok((await ap2.$$eval("#feed p:not(#interim)", (n) => n.length)) === 61 && !(await ap2.$eval("#endCard", (c) => c.hidden)), "reopening the link after the room is gone shows the saved talk with the export card");
ok((await ap2.textContent("#talkTitle")) === "Persist 101" && (await ap2.title()).startsWith("Persist 101"), "restored reader keeps the title");
await ap2.setViewportSize({ width: 430, height: 800 });
await ap2.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
await ap2.screenshot({ path: `${SHOTS}/audience-saved.png` });
const jp = await ctx.newPage(); track(jp, "join-saved");
await jp.goto(`${base}/join`);
ok(await jp.isVisible("#saved") && (await jp.textContent("#savedList")).includes("Persist 101"), "join page lists the saved talk");
await jp.setViewportSize({ width: 430, height: 800 });
await jp.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
await jp.screenshot({ path: `${SHOTS}/join-saved.png` });
await p.screenshot({ path: `${SHOTS}/presenter-transcript.png` });
// reader restore + still-live room: no duplicates after a reload mid-talk
await p.click("#startBtn");
await p.waitForSelector("#stopBtn:not([hidden])");
const roomR = (await p.textContent("#urlDisplay")).split("/").pop();
const tokR = (await p.evaluate(() => micUrl())).split("#")[1];
const ar = await ctx.newPage(); track(ar, "audience-reload");
await ar.goto(`${base}/live/${roomR}`);
await ar.waitForFunction(() => document.querySelector("#state").textContent === "Live");
for (const t of ["Alpha.", "Beta.", "Gamma."]) await fetch(`${base}/api/room/${roomR}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokR}` }, body: JSON.stringify({ text: t, final: true }) });
await ar.waitForFunction(() => document.querySelectorAll("#feed p:not(#interim)").length === 3);
await new Promise((r) => setTimeout(r, 1000));
await ar.reload();
await ar.waitForFunction(() => document.querySelector("#state").textContent === "Live");
await fetch(`${base}/api/room/${roomR}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokR}` }, body: JSON.stringify({ text: "Delta.", final: true }) });
await ar.waitForFunction(() => document.querySelectorAll("#feed p:not(#interim)").length === 4);
ok((await ar.$$eval("#feed p:not(#interim)", (n) => n.map((x) => x.textContent).join(" "))) === "Alpha. Beta. Gamma. Delta.", "reader reload mid-talk restores its copy and merges the backlog without duplicates");

// ---- The reader keeps what matters: links become taps, a tap keeps a line
await fetch(`${base}/api/room/${roomR}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tokR}` }, body: JSON.stringify({ text: "Slides live at madebypablo.app/decks and the source is https://github.com/pibulus/stagetype", final: true }) });
await ar.waitForFunction(() => document.querySelectorAll("#feed a").length === 2);
ok(true, "links inside a caption become taps");
ok(
  await ar.evaluate(() =>
    [...document.querySelectorAll("#feed p.line")].every((p) => p.getAttribute("role") !== "button") &&
    document.querySelectorAll("#feed .keep-btn").length >= 5
  ),
  "caption paragraphs avoid nested role=button around links and pair with sibling .keep-btn controls",
);
await ar.locator("#feed p.line").nth(1).click();
await ar.locator("#feed .keep-btn").nth(2).click();
ok(await ar.$eval("#feed p.line.starred", (n) => !!n), "tap keeps a line");
ok((await ar.$$eval("#feed a", (n) => n.map((a) => a.href))).every((h) => h.startsWith("https://")), "link targets carry a scheme");
await ar.reload();
await ar.waitForFunction(() => document.querySelectorAll("#feed p.line").length === 5);
ok(await ar.$eval("#feed p.line.starred", (n) => !!n), "kept lines survive a reload");

// ---- The clipboard: a copied screenshot reaches the phones without a file picker
await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
await p.evaluate(async () => {
  const c = document.createElement("canvas");
  c.width = 420; c.height = 280;
  const g = c.getContext("2d");
  g.fillStyle = "#ff6ac2"; g.fillRect(0, 0, 420, 280);
  g.fillStyle = "#1e1714"; g.font = "bold 40px Helvetica"; g.fillText("SLIDE 4", 30, 150);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
});
await p.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
await p.waitForFunction(() => !document.querySelector("#clipChip").hidden);
ok((await ar.$$eval("#feed figure.catch", (n) => n.length)) === 0, "coming back to the window offers the image, it does not send it");
await p.click("#clipChip");
await ar.waitForFunction(() => document.querySelectorAll("#feed figure.catch").length === 1);
ok(true, "sharing the clipboard image lands it on the phones");
await p.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
await new Promise((r) => setTimeout(r, 600));
ok(await p.$eval("#clipChip", (n) => n.hidden), "the same screenshot is not offered twice");
await ar.click("#feed figure.catch img");
ok(await ar.$eval("#lightbox", (n) => n.classList.contains("open")), "tapping the image opens the full frame");
await ar.click("#lightbox");
// pull it back: the wrong screenshot leaves every phone
await p.click("#assetTray .tray-thumb");
await ar.waitForFunction(() => document.querySelectorAll("#feed figure.catch").length === 0);
ok(true, "pulling a picture back removes it from the phones");
// Presenter Wi-Fi hiccup replay queue: a final spoken during a brief relay blip stays visible locally (even across an SSE reconnect backlog!) and replays to phones with zero duplication
const txBeforeDrop = await p.evaluate(() => transcript.length);
await p.evaluate(async () => {
  const realFetch = globalThis.fetch;
  globalThis.__realFetch = realFetch;
  globalThis.fetch = (url, opts) => {
    if (String(url).includes("/api/room/") && opts?.method === "POST") return Promise.reject(new TypeError("offline blip"));
    return realFetch(url, opts);
  };
  await pushFinalWithReplay({ text: "Survived a wifi blip.", final: true, source: "mic" });
  globalThis.fetch = realFetch;
});
ok(
  (await p.evaluate(() => transcript.includes("Survived a wifi blip.") && unsentFinals.length === 1)),
  "offline final lands locally and queues for replay",
);
// Simulate an SSE reconnect delivering server backlog BEFORE flush runs: offline line must NOT vanish from #ticker!
await p.evaluate(() => {
  listenToRoomStream(room.id, room.hostSig || "");
});
await ar.waitForFunction(() => [...document.querySelectorAll("#feed p.line")].some((n) => n.textContent === "Survived a wifi blip."));
await new Promise((r) => setTimeout(r, 300));
ok(
  (await p.evaluate((before) =>
    transcript.length === before + 1 &&
    unsentFinals.length === 0 &&
    document.querySelector("#ticker").textContent.includes("Survived a wifi blip."), txBeforeDrop)),
  "replayed offline final survives SSE reconnect, reaches audience phones, stays on ticker, and never duplicates",
);
await endTalk();
await ar.waitForFunction(() => !document.querySelector("#endCard").hidden);
// pointer drag-to-reorder on kept quote handle + keyboard Move Up/Down focus preservation + reload persistence
const qHandles = await ar.$$("#keptQuotes .quote-handle");
if (qHandles.length === 2) {
  await qHandles[1].scrollIntoViewIfNeeded();
  const b0 = await qHandles[0].boundingBox();
  const b1 = await qHandles[1].boundingBox();
  await ar.mouse.move(b1.x + b1.width / 2, b1.y + b1.height / 2);
  await ar.mouse.down();
  await ar.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2, { steps: 5 });
  await ar.mouse.up();
}
ok((await ar.$$eval("#keptQuotes blockquote", (qs) => qs.map((q) => q.textContent).join("|"))) === "Gamma.|Beta.", "pointer drag reorders kept quotes on reader end card");
// Keyboard move preserves focus inside #keptQuotes (never drops focus to document.body!)
await ar.click("#keptQuotes .quote-row:nth-child(2) .move-up");
const kbFocusKept = await ar.evaluate(() => Boolean(document.activeElement?.closest?.("#keptQuotes .quote-row")));
ok(kbFocusKept && (await ar.$$eval("#keptQuotes blockquote", (qs) => qs.map((q) => q.textContent).join("|"))) === "Beta.|Gamma.", "keyboard Move Up reorders kept quote and preserves button focus");
await ar.click("#keptQuotes .quote-row:nth-child(2) .move-up");
ok((await ar.$$eval("#keptQuotes blockquote", (qs) => qs.map((q) => q.textContent).join("|"))) === "Gamma.|Beta.", "keyboard Move Up restores Gamma.|Beta. before reload check");
ok(await ar.isVisible("#copyKeptBtn") && await ar.isVisible("#quoteCardBtn"), "kept-quote actions (Copy kept + Quote card) appear once lines are starred");
const [qdl] = await Promise.all([ar.waitForEvent("download"), ar.click("#quoteCardBtn")]);
ok(qdl.suggestedFilename().endsWith("-quote.png"), "Quote card downloads a crisp PNG on desktop: " + qdl.suggestedFilename());
await ar.reload();
await ar.waitForFunction(() => !document.querySelector("#endCard").hidden);
ok((await ar.$$eval("#keptQuotes blockquote", (qs) => qs.map((q) => q.textContent).join("|"))) === "Gamma.|Beta.", "reordered kept quotes survive reader reload");
// Already-ended saved talk opens straight into #endCard even without SSE
ok((await ar.textContent("#state")) === "Saved on this phone", "ended saved talk restores straight to Saved on this phone without hanging");

// ---- Mic End talk saves local transcript so "Open saved transcript" never hits a dead end
await p.fill("#title", "Mic Takehome");
await p.click("#startBtn");
await p.waitForSelector("#stopBtn:not([hidden])");
const roomM = (await p.textContent("#urlDisplay")).split("/").pop();
const tokM = (await p.evaluate(() => micUrl())).split("#")[1];
const mm = await ctx.newPage(); track(mm, "mic-end-saved");
await mm.addInitScript(() => {
  window.__recs = [];
  window.SpeechRecognition = class {
    constructor() { this.started = false; window.__recs.push(this); }
    start() { this.started = true; }
    stop() { this.started = false; this.onend?.(); }
    emit(text, isFinal) { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] }); }
  };
  window.__rec = () => window.__recs.at(-1);
});
await mm.goto(`${base}/mic/${roomM}#${tokM}`);
await mm.waitForFunction(() => document.querySelector("#talk").textContent === "Mic Takehome");
await mm.click("#go");
await mm.waitForFunction(() => document.body.classList.contains("live"));
await mm.evaluate(() => window.__rec().emit("Saved from the lapel mic.", true));
await mm.waitForFunction(() => document.querySelector("#echoSettled").textContent.includes("Saved from the lapel mic."));
// Double-tap End talk on the lapel mic
await mm.click("#end");
await mm.click("#end");
await mm.waitForSelector("#openTranscript:not([hidden])");
await mm.click("#openTranscript");
await mm.waitForFunction(() => !document.querySelector("#endCard").hidden);
ok(
  (await mm.textContent("#feed")).includes("Saved from the lapel mic.") && (await mm.$eval("#closedCard", (c) => c.hidden)),
  "mic End talk -> Open saved transcript opens the saved take-home copy (no dead end)",
);
await mm.close();

// Event Pass modal: Have a pass code? toggle expands #passCodeRow cleanly
await p.evaluate(() => sessionStorage.removeItem("st-dg-pass"));
await p.click("#buyPassBtn");
await p.waitForSelector("#passModal.open");
ok(await p.$eval("#passCodeRow", (r) => r.hidden), "Event Pass modal keeps pass-code input collapsed by default");
await p.click("#togglePassCodeBtn");
ok(!(await p.$eval("#passCodeRow", (r) => r.hidden)), "Have a pass code? toggle expands pass-code input inline");
await p.keyboard.press("Escape");
ok(!(await p.$eval("#passModal", (m) => m.classList.contains("open"))), "Escape closes Event Pass modal");

// ---- Studio speech through the relay (Wizard of Oz: zero engine dropdown, auto-engages when pass/studio key is present!)
await p.evaluate(() => sessionStorage.setItem("st-dg-pass", "studio-test-pass"));
await p.reload();
await p.waitForFunction(() => document.querySelector("#micSource").textContent === "Laptop mic · Studio");
ok(!await p.$("#engine"), "engine dropdown removed (Wizard of Oz automatic cascade)");
await p.click("#startBtn");
await p.waitForSelector("#stopBtn:not([hidden])");
await p.waitForFunction(() => document.querySelector("#micSource").textContent === "Laptop mic · Studio");
ok(true, "console streams automatically to the relay in Studio mode");
const roomD = (await p.textContent("#urlDisplay")).split("/").pop();
const ad = await ctx.newPage(); track(ad, "audience-deepgram");
await ad.goto(`${base}/live/${roomD}`);
await ad.waitForFunction(() => document.querySelector("#state").textContent === "Live");
await p.waitForFunction(() => document.querySelector("#ticker").textContent.includes("Hello from the relay."), null, { timeout: 15000 });
ok(true, "relay-side transcript reaches the console ticker");
await ad.waitForFunction(() => [...document.querySelectorAll("#feed p:not(#interim)")].some((x) => x.textContent === "Hello from the relay."));
ok(true, "and every phone");
await p.waitForFunction(() => transcript.includes("Second line"), null, { timeout: 15000 });
ok(await p.evaluate(() => transcript.join("|")) === "Hello from the relay.|Second line", "utterance end closes the second line: " + await p.evaluate(() => transcript.join("|")));
await p.click("#pauseBtn");
await p.waitForFunction(() => document.querySelector("#micSource").textContent === "Laptop mic paused");
ok(true, "pause stops the audio link");
await endTalk();
await p.screenshot({ path: `${SHOTS}/presenter-trim.png` });

// ---- On-device offline model load state stays honest through download, warmup, ready, and mid-load abort
const od = await ctx.newPage(); track(od, "presenter-ondevice");
await od.addInitScript(() => {
  delete window.SpeechRecognition;
  delete window.webkitSpeechRecognition;
});
await od.goto(base + "/");
await od.evaluate(() => {
  window.__odCalls = [];
  window.StageTypeDeepgram.startOnDevice = (opts) => {
    const call = { opts, aborted: false, stopped: false };
    window.__odCalls.push(call);
    opts.signal?.addEventListener("abort", () => { call.aborted = true; });
    return new Promise((resolve) => {
      call.finish = () => {
        if (call.aborted) { resolve({ stop() {} }); return; }
        opts.onStatus?.(null);
        opts.onReady?.();
        resolve({ stop() { call.stopped = true; } });
      };
    });
  };
});
await od.click("#startBtn");
await od.waitForSelector("#stopBtn:not([hidden])");
await od.waitForFunction(() => window.__odCalls.length === 1);
ok(
  (await od.textContent("#liveText")) === "Loading" &&
    (await od.textContent("#micSource")) === "Offline model…" &&
    (await od.textContent("#monitorPrompt")).includes("Loading offline model"),
  "on-device startup shows honest Loading state in both badge and stage card",
);
await od.evaluate(() => window.__odCalls[0].opts.onStatus({ phase: "download", pct: 42 }));
await new Promise((r) => setTimeout(r, 1400));
ok(
  (await od.textContent("#liveText")) === "Loading" &&
    (await od.textContent("#micSource")) === "Offline model 42%" &&
    (await od.textContent("#monitorPrompt")).includes("42%") &&
    !(await od.textContent("#monitorPrompt")).includes("Listening on"),
  "on-device download stays honest past 1.2s warmup window (never claims Listening prematurely)",
);
await od.evaluate(() => window.__odCalls[0].opts.onStatus({ phase: "warmup", pct: 100 }));
ok(
  (await od.textContent("#liveText")) === "Warming up" &&
    (await od.textContent("#micSource")) === "Offline model…" &&
    (await od.textContent("#monitorPrompt")).includes("Warming up offline model"),
  "on-device switches from download % to Warming up during ONNX/WebGPU session compile",
);
// Mid-load Pause aborts the load signal immediately so the mic worklet does not linger open
await od.click("#pauseBtn");
ok(
  await od.evaluate(() => window.__odCalls[0].aborted === true) &&
    (await od.textContent("#liveText")) === "Paused" &&
    (await od.textContent("#monitorPrompt")).includes("Mic paused"),
  "pausing mid-load aborts the on-device load signal and clears loading copy",
);
// Resuming starts a fresh on-device load that completes cleanly into Listening
await od.click("#pauseBtn");
await od.waitForFunction(() => window.__odCalls.length === 2);
await od.evaluate(() => window.__odCalls[1].finish());
await od.waitForFunction(() => document.querySelector("#liveText").textContent === "Live");
ok(
  (await od.textContent("#micSource")) === "Laptop mic · Offline" &&
    (await od.textContent("#monitorPrompt")) === "Listening on Laptop mic · Offline. Speak or type below.",
  "on-device ready hands off cleanly to Live · Laptop mic · Offline",
);
// Pre-permission mic honesty: while awaiting browser mic permission, never claim Listening prematurely (even past 3s silenceInterval!)
await od.evaluate(() => { setAwaitingMicPermission(true); setWarmingUp(true); });
await new Promise((r) => setTimeout(r, 3200));
ok(
  (await od.textContent("#liveText")) === "Allow mic" &&
    (await od.textContent("#monitorPrompt")).includes("Allow mic to start listening"),
  "pre-permission mic state stays honest past 1.2s warmup and 3s silenceInterval",
);
await od.evaluate(() => { setAwaitingMicPermission(false); setWarmingUp(false); });
await od.waitForFunction(() => document.querySelector("#liveText").textContent === "Live");
await endTalk(od);
await od.close();

// ---- Demo: signed noise until the phone scans, then typing lands on it
const dctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const lap = await dctx.newPage(); track(lap, "demo-laptop");
await lap.goto(`${base}/demo`);
await lap.waitForFunction(() => document.querySelector("#link").dataset.url);
const demoUrl = await lap.$eval("#link", (e) => e.dataset.url);
ok(/\/live\/d[0-9a-f]{12}\?s=/.test(demoUrl) && await lap.isVisible("#qr svg"), "demo shows a signed QR: " + demoUrl.split("/live/")[1].slice(0, 20));
const demoId = demoUrl.split("/live/")[1].split("?")[0];
ok((await (await fetch(`${base}/api/room/${demoId}`, { method: "POST", headers: { "content-type": "application/json", body: "{}" } })).status) === 404, "room doesn't exist before the scan");
// Desktop local sandbox + live mini phone preview works immediately before any phone scans (and keeps room unmaterialised)
await lap.click("#chipPhone");
await lap.waitForFunction(() => document.querySelector("#demoCard").dataset.tab === "phone" && document.querySelector("#miniPhoneFeed").textContent.includes("hide the plumbing"));
ok(
  (await (await fetch(`${base}/api/room/${demoId}`, { method: "POST", headers: { "content-type": "application/json", body: "{}" } })).status) === 404,
  "demo local sandbox + Phone preview work in 1 click without allocating a server room before scan",
);
await lap.click("#tabQrBtn");
await lap.screenshot({ path: `${SHOTS}/demo-waiting.png` });
const ph = await dctx.newPage(); track(ph, "demo-phone");
await ph.setViewportSize({ width: 390, height: 800 });
await ph.goto(demoUrl);
await ph.waitForFunction(() => document.querySelector("#state").textContent === "Live");
ok((await ph.textContent("#talkTitle")) === "StageType demo", "scan brings the room alive on the phone");
await lap.waitForFunction(() => document.body.classList.contains("connected"), null, { timeout: 8000 });
ok((await lap.textContent("#statusText")).includes("Type something"), "laptop notices the phone");
await lap.click("#typed");
await lap.keyboard.type("Hello from the landing page");
await ph.waitForFunction(() => document.querySelector("#interim").textContent === "Hello from the landing page");
ok(true, "typing shows live on the phone");
await lap.keyboard.press("Enter");
await ph.waitForFunction(() => [...document.querySelectorAll("#feed p:not(#interim)")].some((x) => x.textContent === "Hello from the landing page"));
await lap.waitForFunction(() => document.querySelector("#ticker").textContent.includes("Hello from the landing page"));
ok(true, "Enter lands the line on the phone and the laptop bar");
await new Promise((r) => setTimeout(r, 1100));
await lap.screenshot({ path: `${SHOTS}/demo-connected.png` });
await ph.screenshot({ path: `${SHOTS}/demo-phone.png` });
const mob = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
const mp = await mob.newPage(); track(mp, "demo-mobile");
await mp.goto(`${base}/demo`);
ok(await mp.isVisible("#sample") && !(await mp.isVisible(".card")), "on a phone: sample instead of a QR to scan");
await mp.click("#sample");
await mp.waitForFunction(() => document.querySelector("#ticker").textContent.includes("Everyone here reads along"), null, { timeout: 15000 });
ok(true, "sample plays into the bar");
await mob.close(); await dctx.close();
} catch (e) {
  console.error("suite aborted: " + (e?.stack ?? e?.message ?? e));
  failed++;
} finally {
  await browser.close().catch(() => {});
  await relay.shutdown();
  await upstream.shutdown();
}

console.log(errors.length ? "JS ERRORS:\n" + errors.join("\n") : "no JS errors on any page");
if (failed || errors.length) {
  console.error(`\n${failed} failed assertion(s), ${errors.length} JS error(s)`);
  Deno.exit(1);
}
console.log("\nall browser checks passed");
Deno.exit(0);
