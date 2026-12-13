import { fail as reject } from "../protocol/errors.js";
import { parse } from "./generated.js";

export interface Span {
  start: number;
  end: number;
}
export interface Token {
  value: string;
  span: Span;
}
export type LexicalType =
  | "lexical.trailing_escape"
  | "lexical.unterminated_quote"
  | "lexical.invalid_escape"
  | "lexical.unescaped_control_character";
export function lex(source: string) {
  return {
    source,
    tokens: parse(source, {
      fail(type, span, codeUnit) {
        if (type === "lexical.unescaped_control_character") reject(type, { span, codeUnit: codeUnit! });
        reject(type, { span });
      },
    }),
  };
}

// Keep printable names legible in the terminal. Escape by UTF-16 code unit
// because the CLI's double-quoted grammar accepts exactly four hex digits.
export function visibleText(value: string) {
  return value.replace(
    /\p{Default_Ignorable_Code_Point}|[^\x20-\x7e\p{Letter}\p{Number}\p{Punctuation}\p{Extended_Pictographic}]/gu,
    (s) =>
      s
        .split("")
        .map((c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))
        .join(""),
  );
}
export function quoteArgument(value: string) {
  return visibleText(JSON.stringify(value));
}
