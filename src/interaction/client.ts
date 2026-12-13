import { createUlid, nodeIdEncoding } from "../domain/ulid.js";
import type { ParentRef } from "../domain/types.js";
import { response, validReply, type Intent, type Request, type Reply } from "../protocol/api.js";
import * as v from "../protocol/schema.js";

export class TransportLoss extends Error {}
export async function send<I extends Intent>(
  request: Request<I>,
  cwd?: ParentRef,
  implicitCwd = false,
): Promise<{ result: Reply<I>; cwd?: ParentRef; displayIdLength?: number }> {
  const requestId = createUlid();
  const envelope = { requestId, request, ...(cwd ? { cwd, implicitCwd } : {}) };
  let timer: number | undefined;
  try {
    const associated =
      location.pathname === "/ui/side-panel.html" ? (await chrome.windows.getCurrent()).id : undefined;
    const message = await Promise.race([
      chrome.runtime.sendMessage({ kind: "application", nodeIdEncoding, envelope, associated }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TransportLoss()), 60000);
      }),
    ]);
    if (
      !v.is(response, message) ||
      message.requestId !== requestId ||
      !validReply<I>(request.intent, message.result) ||
      // Validation or the initial snapshot can fail before a cwd is known.
      // In that case the correlated error remains authoritative.
      (message.result.ok && cwd && !message.cwd)
    )
      throw new TransportLoss();
    return {
      result: message.result,
      ...(message.cwd ? { cwd: message.cwd } : {}),
      ...(message.displayIdLength === undefined ? {} : { displayIdLength: message.displayIdLength }),
    };
  } catch {
    throw new TransportLoss();
  } finally {
    clearTimeout(timer);
  }
}
export async function launchWindow(fresh: boolean) {
  const result = await chrome.runtime.sendMessage({ kind: "workspace", nodeIdEncoding, fresh });
  if (!v.is(v.strictObject({ ok: v.literal(true), windowId: v.pipe(v.number(), v.safeInteger()) }), result))
    throw Error("Could not confirm workspace launch");
}
