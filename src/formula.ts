// A small, deterministic formula parser. No JavaScript evaluation is used.
export function columnName(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export function cellPosition(ref: string): [number, number] {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m) throw Error("#REF!");
  return [
    Number(m[2]) - 1,
    [...m[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1,
  ];
}
export function evaluateCell(
  ref: string,
  cells: Record<string, string>,
  visited = new Set<string>(),
  cache?: Map<string, string | number>,
): string | number {
  if (cache?.has(ref)) return cache.get(ref)!;
  const raw = cells[ref] || "";
  if (!raw.startsWith("=")) {
    cache?.set(ref, raw);
    return raw;
  }
  if (visited.has(ref)) return "#CYCLE!";
  const path = new Set(visited);
  path.add(ref);
  try {
    const input = raw
      .slice(1)
      .toUpperCase()
      .replace(/\$/g, "")
      .replace(/\s/g, "");
    const tokens =
      input.match(
        /(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d+)?|[A-Z]+\d+|[A-Z]+|[()+\-*/^,:]/g,
      ) || [];
    if (tokens.join("") !== input) throw Error("#ERROR!");
    let i = 0;
    const num = (key: string): number => {
      const val = evaluateCell(key, cells, path, cache);
      if (String(val).startsWith("#")) throw Error(String(val));
      if (val === "") return 0;
      const n = Number(val);
      if (!Number.isFinite(n)) throw Error("#VALUE!");
      return n;
    };
    const atom = (): number => {
      const t = tokens[i++];
      if (!t) throw Error("#ERROR!");
      if (t === "-") return -atom();
      if (t === "+") return atom();
      if (t === "(") {
        const v = expression();
        if (tokens[i++] !== ")") throw Error("#ERROR!");
        return v;
      }
      if (/^\d|^\./.test(t)) return Number(t);
      if (/^[A-Z]+\d+$/.test(t)) return num(t);
      if (/^[A-Z]+$/.test(t) && tokens[i++] === "(") {
        const values: number[] = [];
        if (tokens[i] !== ")")
          do {
            if (/^[A-Z]+\d+$/.test(tokens[i] || "") && tokens[i + 1] === ":") {
              const [r1, c1] = cellPosition(tokens[i]);
              const [r2, c2] = cellPosition(tokens[i + 2]);
              i += 3;
              if ((Math.abs(r2 - r1) + 1) * (Math.abs(c2 - c1) + 1) > 100000)
                throw Error("#REF!");
              for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
                for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
                  const key = columnName(c) + (r + 1);
                  if (
                    cells[key] !== undefined &&
                    cells[key] !== "" &&
                    (cells[key].startsWith("=") ||
                      Number.isFinite(Number(cells[key])))
                  )
                    values.push(num(key));
                }
            } else values.push(expression());
            if (tokens[i] !== ",") break;
            i++;
          } while (i < tokens.length);
        if (tokens[i++] !== ")") throw Error("#ERROR!");
        const sum = values.reduce((a, b) => a + b, 0);
        if (t === "SUM") return sum;
        if (t === "AVERAGE") {
          if (!values.length) throw Error("#DIV/0!");
          return sum / values.length;
        }
        if (t === "COUNT") return values.length;
        if (t === "MIN") {
          if (!values.length) return 0;
          let m = values[0];
          for (let k = 1; k < values.length; k++) if (values[k] < m) m = values[k];
          return m;
        }
        if (t === "MAX") {
          if (!values.length) return 0;
          let m = values[0];
          for (let k = 1; k < values.length; k++) if (values[k] > m) m = values[k];
          return m;
        }
        if (t === "ROUND" && values.length === 2)
          return Number(
            values[0].toFixed(Math.max(0, Math.min(15, values[1]))),
          );
        throw Error("#NAME?");
      }
      throw Error("#ERROR!");
    };
    const power = (): number => {
      let v = atom();
      if (tokens[i] === "^") {
        i++;
        v = v ** power();
      }
      return v;
    };
    const term = (): number => {
      let v = power();
      while (tokens[i] === "*" || tokens[i] === "/") {
        const op = tokens[i++],
          b = power();
        if (op === "/" && b === 0) throw Error("#DIV/0!");
        v = op === "*" ? v * b : v / b;
      }
      return v;
    };
    const expression = (): number => {
      let v = term();
      while (tokens[i] === "+" || tokens[i] === "-") {
        const op = tokens[i++],
          b = term();
        v = op === "+" ? v + b : v - b;
      }
      return v;
    };
    const value = expression();
    if (i !== tokens.length || !Number.isFinite(value)) throw Error("#ERROR!");
    const rounded = Math.round(value * 1e10) / 1e10;
    cache?.set(ref, rounded);
    return rounded;
  } catch (e) {
    const err = e instanceof Error && e.message.startsWith("#")
      ? e.message
      : "#ERROR!";
    if (err !== "#CYCLE!") cache?.set(ref, err);
    return err;
  }
}

export { columnName as colName, evaluateCell as calculate };
export function colIndex(s: string) {
  return cellPosition(s + "1")[1];
}
