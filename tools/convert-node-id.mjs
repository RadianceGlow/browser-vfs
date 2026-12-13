// Offline conversion of known, complete legacy locators. Never try both encodings in the resolver.
import { encodeNodeId, isCanonicalUlid } from "../dist/domain/ulid.js";
const ids = process.argv.slice(2).map((s) => s.replace(/^@/, ""));
if (!ids.length || !ids.every(isCanonicalUlid)) {
  console.error("Provide complete legacy IDs only. Usage  node tools/convert-node-id.mjs OLD_ID [OLD_ID ...]");
  process.exitCode = 1;
} else {
  for (const id of ids) console.log("@" + id + " -> @" + encodeNodeId(id));
}
