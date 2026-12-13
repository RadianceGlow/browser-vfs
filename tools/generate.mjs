import peggy from "peggy";
import { readFileSync } from "node:fs";
export function generate() {
  return peggy.generate(
    readFileSync(new URL("../grammar/cli.peggy", import.meta.url), "utf8").replaceAll("\r\n", "\n"),
    { output: "source", format: "es" },
  );
}
