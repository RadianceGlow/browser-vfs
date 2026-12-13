{
  function fail(type, codeUnit) {
    const {start,end} = location();
    return options.fail(type, {start:start.offset,end:end.offset}, codeUnit);
  }
}
Invocation = Sep* args:(arg:Argument Sep* {return arg})* !. {return args}
Sep = [ \t\n\r]
Argument = parts:Fragment+ {
  const {start,end} = location();
  return {value:parts.join(""), span:{start:start.offset,end:end.offset}};
}
Fragment
 = "'" value:$[^']* "'" {return value}
 / "'" [^']* !. {fail("lexical.unterminated_quote")}
 / '"' value:DoubleChar* '"' {return value.join("")}
 / '"' DoubleChar* !. {fail("lexical.unterminated_quote")}
 / "\\" value:. {return value}
 / "\\" !. {fail("lexical.trailing_escape")}
 / value:$[^ \t\n\r'"\\]+ {return value}
DoubleChar
 = value:$("\\" (["\\/bfnrt] / "u" Hex Hex Hex Hex)) {return JSON.parse('"' + value + '"')}
 / "\\" !. {fail("lexical.trailing_escape")}
 / "\\" "u" Hex? Hex? Hex? .? {fail("lexical.invalid_escape")}
 / "\\" . {fail("lexical.invalid_escape")}
 / c:[\x00-\x1f] {fail("lexical.unescaped_control_character", c.charCodeAt(0))}
 / value:$[^"\\\x00-\x1f]+ {return value}
Hex = [0-9a-fA-F]
