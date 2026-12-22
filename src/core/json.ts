/**
 * Strict JSON parse that rejects duplicate object members, like Adam's
 * ParseVoiceIDValue: two parsers must never resolve one value two ways.
 */
export function parseStrictJson(text: string): unknown {
  const value = JSON.parse(text); // syntax check
  checkDuplicates(text);
  return value;
}

function checkDuplicates(s: string): void {
  let i = 0;
  const ws = () => {
    while (i < s.length && ' \t\n\r'.includes(s[i])) i++;
  };
  const str = (): string => {
    const start = i;
    i++;
    while (s[i] !== '"') i += s[i] === '\\' ? 2 : 1;
    i++;
    return JSON.parse(s.slice(start, i));
  };
  const val = (): void => {
    ws();
    const c = s[i];
    if (c === '{') {
      i++;
      const seen = new Set<string>();
      ws();
      if (s[i] === '}') return void i++;
      for (;;) {
        ws();
        const k = str();
        if (seen.has(k)) throw new SyntaxError(`duplicate member "${k}"`);
        seen.add(k);
        ws();
        i++; // :
        val();
        ws();
        if (s[i++] === '}') return;
      }
    } else if (c === '[') {
      i++;
      ws();
      if (s[i] === ']') return void i++;
      for (;;) {
        val();
        ws();
        if (s[i++] === ']') return;
      }
    } else if (c === '"') str();
    else while (i < s.length && !',}] \t\n\r'.includes(s[i])) i++;
  };
  val();
}
