function colName(n) {
  let s = "";
  for (n++; n; n = Math.floor((n - 1) / 26))
    s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}
function colIndex(s) {
  return [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
}
function calculate(key, cells, seen = /* @__PURE__ */ new Set()) {
  if (seen.has(key)) return "#CYCLE!";
  const input = String(cells[key] ?? "");
  if (!input.startsWith("=")) return input;
  const visited = new Set(seen).add(key);
  try {
    const expr = input.slice(1).toUpperCase().replace(/\$/g, "").replace(/\s/g, "");
    const tokens = expr.match(/\d+(?:\.\d+)?|[A-Z]+\d+|[A-Z]+|[()+\-*/^,:]/g) || [];
    if (tokens.join("") !== expr) throw Error("#ERROR!");
    let at = 0;
    const ref = (id) => {
      const value = calculate(id, cells, visited);
      if (String(value).startsWith("#")) throw Error(String(value));
      const n = value === "" ? 0 : Number(value);
      if (!Number.isFinite(n)) throw Error("#VALUE!");
      return n;
    };
    const primary = () => {
      const t = tokens[at++];
      if (t === "-") return -primary();
      if (t === "+") return primary();
      if (t === "(") {
        const v = sum();
        if (tokens[at++] !== ")") throw Error("#ERROR!");
        return v;
      }
      if (/^\d/.test(t || "")) return Number(t);
      if (/^[A-Z]+\d+$/.test(t || "")) return ref(t);
      if (/^[A-Z]+$/.test(t || "") && tokens[at++] === "(") {
        const values = [];
        if (tokens[at] !== ")") {
          do {
            if (tokens[at] === ",") at++;
            if (/^[A-Z]+\d+$/.test(tokens[at] || "") && tokens[at + 1] === ":") {
              const a = tokens[at++].match(/^([A-Z]+)(\d+)$/);
              at++;
              const b = tokens[at++]?.match(/^([A-Z]+)(\d+)$/);
              if (!b) throw Error("#REF!");
              let count = 0;
              for (let r = Math.min(+a[2], +b[2]); r <= Math.max(+a[2], +b[2]); r++)
                for (let c = Math.min(colIndex(a[1]), colIndex(b[1])); c <= Math.max(colIndex(a[1]), colIndex(b[1])); c++) {
                  if (++count > 26e3) throw Error("#RANGE!");
                  const id = colName(c) + r;
                  if (cells[id] !== void 0 && cells[id] !== "" && (!isNaN(Number(cells[id])) || String(cells[id]).startsWith("=")))
                    values.push(ref(id));
                }
            } else values.push(sum());
          } while (tokens[at] === ",");
        }
        if (tokens[at++] !== ")") throw Error("#ERROR!");
        if (t === "SUM") return values.reduce((a, b) => a + b, 0);
        if (t === "AVERAGE")
          return values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;
        if (t === "MEDIAN") {
          if (!values.length) return NaN;
          const ordered = values.sort((a, b) => a - b);
          const m = Math.floor(ordered.length / 2);
          return ordered.length % 2 ? ordered[m] : (ordered[m - 1] + ordered[m]) / 2;
        }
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
        if (t === "COUNT") return values.length;
        if (t === "ROUND" && values.length === 2)
          return Number(values[0].toFixed(Math.max(0, Math.min(15, values[1]))));
        throw Error("#NAME?");
      }
      throw Error("#ERROR!");
    };
    const power = () => {
      let v = primary();
      if (tokens[at] === "^") {
        at++;
        v = Math.pow(v, power());
      }
      return v;
    };
    const product = () => {
      let v = power();
      while (["*", "/"].includes(tokens[at])) {
        const op = tokens[at++];
        const n = power();
        if (op === "/" && n === 0) throw Error("#DIV/0!");
        v = op === "*" ? v * n : v / n;
      }
      return v;
    };
    const sum = () => {
      let v = product();
      while (["+", "-"].includes(tokens[at])) {
        const op = tokens[at++];
        const n = product();
        v = op === "+" ? v + n : v - n;
      }
      return v;
    };
    const result = sum();
    if (at !== tokens.length || !Number.isFinite(result))
      throw Error("#ERROR!");
    return Math.round(result * 1e8) / 1e8;
  } catch (e) {
    return e.message.startsWith("#") ? e.message : "#ERROR!";
  }
}
export {
  calculate,
  colIndex,
  colName
};
