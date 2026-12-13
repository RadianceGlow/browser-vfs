import { until } from "./browser.mjs";
import { evaluate } from "./cdp.mjs";
import assert from "node:assert/strict";
export async function click(page, selector) {
  const xy = await until(selector, () =>
    evaluate(
      page,
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return; e.scrollIntoView();const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
    ),
  );
  for (const type of ["mousePressed", "mouseReleased"])
    await page.send("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, ...xy });
}
export async function command(page, line, failure = false) {
  await until("CLI ready", () => evaluate(page, "document.querySelector('#source')?.dataset.ready === 'true'"));
  const before = await evaluate(page, "document.querySelectorAll('#history section').length");
  await evaluate(page, `document.querySelector('#source').focus()`);
  await page.send("Input.insertText", { text: line });
  await page.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    text: "\r",
  });
  await page.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
  });
  const output = await until(line, () =>
    evaluate(
      page,
      `(()=>{const all=document.querySelectorAll('#history section');if(all.length<=${before})return;const e=all[all.length-1].lastElementChild;return {kind:e.className,text:e.textContent}})()`,
    ),
  );
  assert.equal(output.kind === "error", failure, line + " => " + output.text);
  return output.text;
}
