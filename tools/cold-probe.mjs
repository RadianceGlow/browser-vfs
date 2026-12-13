// Chrome restores ordinary window.open popups in this setup, but not
// extension windows.create popups. Exercise the exact H05 cold predicate
// with real restored tabs, including two deliberately similar controls.
import { profile, launch, cleanup, connect, until } from "./lib/browser.mjs";
import { evaluate } from "./lib/cdp.mjs";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

const p = profile();
let r, sw, url, before;
const ev = (code) => evaluate(sw, "(async()=>(" + code + "))()");
const snap = () => ev("await __browserVfsDebug.getSnapshot()");
const report = [];
try {
  for (const mode of ["initial", "restore"]) {
    r = await launch(p, { extra: mode === "restore" ? ["--restore-last-session"] : [] });
    url = "chrome-extension://" + r.id + "/ui/workspace.html";
    sw = await connect(r.port, (t) => t.type === "service_worker" && t.url.includes(r.id));
    await until("startup", snap);
    if (mode === "initial") {
      await ev("await chrome.tabs.create({url:" + JSON.stringify(url) + "})");
      const page = await connect(r.port, (t) => t.url === url);
      await until("document complete", () => evaluate(page, "document.readyState==='complete'"));
      for (const suffix of ["", "?variant=1"]) {
        assert.ok(
          await evaluate(
            page,
            "!!window.open(location.href+" + JSON.stringify(suffix) + ",'_blank','popup,width=680,height=670')",
          ),
        );
      }
      page.close();
    }
    const all = await until("startup URL and popup controls", async () => {
      const windows = await ev("await chrome.windows.getAll({populate:true})");
      const entries = windows.flatMap((w) =>
        w.tabs.map((t) => ({ type: w.type, id: t.id, window: w.id, url: t.url })),
      );
      return (
        entries.some((t) => t.type === "popup" && t.url === url) &&
        entries.some((t) => t.type === "popup" && t.url === url + "?variant=1") &&
        entries.some((t) => t.type === "normal" && t.url === url) &&
        entries
      );
    });
    const exact = all.find((t) => t.type === "popup" && t.url === url);
    const state = await until("inventory settled", async () => {
      const s = await snap();
      const bound = Object.values(s.session.bindings).map((b) => b.chromeTabId);
      return all.every((t) => bound.includes(t.id) || s.session.workspaces[t.id] === t.window) && s;
    });
    const { bindings, workspaces } = state.session;
    const bound = Object.values(bindings).map((b) => b.chromeTabId);
    const n = Object.keys(state.durable.nodes).length;
    report.push({ mode, all, bound, workspaces, n });
    console.log(JSON.stringify(report.at(-1)));
    if (mode === "initial") {
      assert.equal(Object.keys(workspaces).length, 0);
      assert.ok(all.every((t) => bound.includes(t.id)));
      before = n;
      await sleep(1400);
    } else {
      assert.equal(workspaces[exact.id], exact.window);
      assert.equal(Object.keys(workspaces).length, 1);
      assert.equal(n, before + all.length - 1);
      assert.ok(all.every((t) => bound.includes(t.id) === (t.id !== exact.id)));
      console.log("PASS H-G08 real restored popup, ordinary tab and path variant");
    }
    sw.close();
    await r.stop();
  }
} finally {
  writeFileSync(".agent/runtime/cold-report.json", JSON.stringify(report));
  sw?.close();
  try {
    await r?.stop();
  } finally {
    cleanup(p);
  }
}
