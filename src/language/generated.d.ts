import type { Token, LexicalType, Span } from "./lexer.js";
export function parse(
  input: string,
  options: { fail(type: LexicalType, span: Span, codeUnit?: number): never },
): Token[];
