import { profile, launch, cleanup, connect, until } from "./lib/browser.mjs";
import { evaluate, listTargets } from "./lib/cdp.mjs";
import { setTimeout as sleep } from "node:timers/promises";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const dir = profile(),
  steps = [];
let run, sw;
const input = (...args) => run.chrome.input(...args);
const list = () => input("list");
const target = (name) =>
  connect(run.port, (t) => t.url === "chrome-extension://" + run.id + "/ui/" + name + ".html");
const ev = (code) => evaluate(sw, "(async()=>(" + code + "))()");
const snap = () => ev("await __browserVfsDebug.getSnapshot()");
const log = (step) => {
  steps.push(step);
  console.log("PASS", step);
};
async function click(hwnd, page, selector, anchor = "right") {
  const { x, y, width, height } = await until(selector, () =>
    evaluate(
      page,
      `(()=>{const b=document.querySelector(${JSON.stringify(selector)});if(!b||b.disabled)return;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,width:innerWidth,height:innerHeight}})()`,
    ),
  );
  const w = (await list()).find((t) => t[0] === hwnd);
  const dx = anchor === "right" ? w[4] - width : 0,
    dy = w[5] - height;
  console.log("click", selector, hwnd, dx, dy, x, y);
  await input("click", hwnd, Math.round(dx + x), Math.round(dy + y));
}
async function submit(h, page, text) {
  const count = await evaluate(page, "document.querySelectorAll('#history section').length");
  await click(h, page, "#source");
  await sleep(180);
  if (!(await evaluate(page, "document.activeElement?.id==='source' && document.hasFocus()"))) {
    await input("key", h, 27);
    await click(h, page, "#source");
    await sleep(200);
  }
  for (const ch of text)
    await input(
      "key",
      h,
      ch === " " ? 32 : ch === "/" ? 191 : ch === "-" ? 189 : ch === ":" ? 186 : ch.toUpperCase().charCodeAt(0),
      ...(ch === ":" ? [16] : []),
    );
  const actual = await until(
    "native text " + text,
    () => evaluate(page, "document.querySelector('#source').value"),
    2500,
  );
  if (actual !== text) await input("capture", h);
  assert.equal(actual, text);
  await input("key", h, 13);
  const output = await until(text, () =>
    evaluate(
      page,
      `document.querySelectorAll('#history section').length>${count}&&document.querySelector('#history section:last-child pre:last-child').textContent`,
    ),
  );
  assert.doesNotMatch(output, /^(E[A-Z]+ |Response lost)/);
  return output;
}
try {
  run = await launch(dir, { headed: true, extra: ["--window-size=1100,780", "--force-device-scale-factor=1"] });
  sw = await connect(run.port, (t) => t.type === "service_worker" && t.url.includes(run.id));
  await until("ready", snap);
  const main = (await until("window", async () => (await list()).find((w) => w[2])))[0];
  async function panel(fromToolbar = false) {
    if (fromToolbar) {
      // Clean Chrome 158 profile, 100% scale, single unpacked extension.
      const normal = (await list()).find((w) => w[0] === main);
      await input("click", main, normal[4] - 113, 62);
      const menu = await until("extensions menu", async () => (await list()).find((w) => !w[2] && w[4] > 300));
      await sleep(300);
      await input("click", menu[0], 117, 136);
    } else await input("key", main, 89, 17, 16);
    const popup = await target("popup");
    await sleep(450);
    const widget = (await list()).find((w) => !w[2] && w[4] > 300);
    await click(widget[0], popup, "#panel");
    popup.close();
    const c = await target("side-panel");
    await sleep(700);
    return c;
  }
  let c = await panel(true);
  log("native toolbar, extension menu, action and click opens C");
  assert.match(await submit(main, c, "touch project"), /applied/);
  const cwd = await submit(main, c, "cd project");
  assert.match(cwd, /^@/);
  await submit(main, c, "touch child");
  await input("key", main, 84, 17);
  await sleep(1400);
  await input("key", main, 27);
  await input("key", main, 49, 17);
  await sleep(700);
  assert.equal(await submit(main, c, "pwd"), cwd);
  await input("capture", main);
  log("C tab switch and session");
  const before = Object.keys((await snap()).durable.nodes).length;
  const resources = Object.keys((await snap()).durable.resources).sort();
  await click(main, c, "#launch");
  const w = await target("workspace");
  await sleep(500);
  const wh = (await list()).find((x) => x[2].includes("Workspace"))[0];
  await input("resize", wh, 80, 60, 724, 542);
  await sleep(300);
  const resized = (await list()).find((x) => x[0] === wh);
  assert.ok(Math.abs(resized[4] - 724) < 36 && Math.abs(resized[5] - 542) < 48);
  assert.equal(await submit(wh, w, "pwd"), "/");
  assert.match(await submit(wh, w, "tree /"), /"child"/);
  const shot = await w.send("Page.captureScreenshot", { format: "png" });
  assert.ok(shot.data.length > 1024);
  writeFileSync(".agent/runtime/workspace.png", Buffer.from(shot.data, "base64"));
  assert.equal(Object.keys((await snap()).durable.nodes).length, before);
  assert.deepEqual(Object.keys((await snap()).durable.resources).sort(), resources);
  log("W move, resize, independent cwd and screenshot");
  await submit(wh, w, "rm -r project");
  assert.equal(await submit(main, c, "pwd"), "/");
  log("shared deletion repairs C");
  await click(main, c, "#launch");
  await sleep(450);
  assert.equal(Object.keys((await snap()).session.workspaces).length, 1);
  await click(wh, w, "#launch");
  await until("fresh W", async () => Object.keys((await snap()).session.workspaces).length === 2);
  const next = (await list()).find((x) => x[2].includes("Workspace") && x[0] !== wh)[0];
  await input("key", next, 115, 18);
  await until("second W closed", async () => Object.keys((await snap()).session.workspaces).length === 1);
  await submit(wh, w, "touch live");
  await submit(wh, w, "attach live about:blank");
  await submit(wh, w, "open live");
  const idOfLive = Number((await submit(wh, w, "stat live")).match(/^chromeTabId +(\d+)$/m)[1]);
  await submit(wh, w, "goto live");
  const tab = await ev("await chrome.tabs.query({active:true,windowType:'normal'})");
  assert.ok(tab.some((t) => t.id === idOfLive && t.url === "about:blank"));
  await submit(wh, w, "rm live");
  w.close();
  await input("key", wh, 115, 18);
  await until("W closed", async () => Object.keys((await snap()).session.workspaces).length === 0);
  assert.equal(Object.keys((await snap()).durable.nodes).length, before - 2);
  assert.deepEqual(Object.keys((await snap()).durable.resources).sort(), resources);
  log("reuse, New Window, cross-window goto and close");
  const normal = (await list()).find((w) => w[0] === main);
  c.close();
  await input("click", main, normal[4] - 23, 106);
  await until(
    "panel destroyed",
    async () => !(await listTargets(run.port)).some((t) => t.url.endsWith("/side-panel.html")),
  );
  c = await panel();
  assert.equal(await submit(main, c, "pwd"), "/");
  c.close();
  log("native C close button, action shortcut and document recreation");
} catch (e) {
  console.error(e, await list().catch(() => []));
  process.exitCode = 1;
} finally {
  writeFileSync(
    ".agent/runtime/native-report.json",
    JSON.stringify({ steps, status: process.exitCode ? "FAIL" : "PASS" }),
  );
  sw?.close();
  try {
    await run?.stop();
  } finally {
    cleanup(dir);
  }
}
