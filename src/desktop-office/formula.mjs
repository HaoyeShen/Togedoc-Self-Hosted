// Shared, bounded spreadsheet evaluator. Parse the expression once, retain
// lazy branches (IF / IFERROR) and never evaluate code from a workbook.
export function colName(index) {
  let name = '';
  for (let n = index + 1; Number.isSafeInteger(n) && n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}
export function colIndex(name) {
  return [...name.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
}
const fail = code => { throw Error(code); };
const number = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fail('#VALUE!');
};
const numeric = value => value !== '' && String(value).trim() !== '' && Number.isFinite(Number(value));
const text = value => typeof value === 'boolean' ? value ? 'TRUE' : 'FALSE' : String(value);
const truth = value => typeof value === 'string' && /^(TRUE|FALSE)$/i.test(value) ? /^TRUE$/i.test(value) : number(value) !== 0;
const bounded = value => value.length > 32767 ? fail('#VALUE!') : value;
const errorPattern = /^#(?:CYCLE!|VALUE!|ERROR!|REF!|DIV\/0!|NAME\?|RANGE!|N\/A|NUM!|NULL!)$/;
const tokenPattern = /\s+|"(?:[^"]|"")*"|(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d+)?|\$?[A-Z]{1,3}\$?[1-9]\d{0,6}(?!\d)|[A-Z_][A-Z_.]*|#REF!|<>|>=|<=|[=><&%()+\-*/^,:;]/iy;

function parse(source) {
  if (source.length > 32767) fail('#ERROR!');
  const tokens = [];
  for (let at = 0; at < source.length;) {
    tokenPattern.lastIndex = at;
    const raw = tokenPattern.exec(source)?.[0];
    if (!raw || tokens.length >= 4096) fail('#ERROR!');
    at += raw.length;
    if (/^\s/.test(raw)) continue;
    tokens.push(raw[0] === '"' ? raw : raw.toUpperCase().replaceAll('$', '').replace(';', ','));
  }
  const precedence = { '=':1, '<>':1, '>':1, '<':1, '>=':1, '<=':1, '&':2, '+':3, '-':3, '*':4, '/':4, '^':5 };
  const reference = /^[A-Z]{1,3}[1-9]\d{0,6}$/;
  let i = 0;
  const expect = token => { if (tokens[i++] !== token) fail('#ERROR!'); };
  function atom(depth) {
    const token = tokens[i++];
    if (!token || depth > 128) fail('#ERROR!');
    if (token === '#REF!') return { error: token };
    if (token[0] === '"') return { value: token.slice(1,-1).replaceAll('""','"') };
    if (/^[\d.]/.test(token)) return { value: number(token) };
    if (token === '-' || token === '+') return { unary: token, child: atom(depth + 1) };
    if (token === '(') {
      const part = expression(0, depth + 1);
      expect(')');
      return part;
    }
    if (reference.test(token)) {
      if (tokens[i] !== ':') return { ref:token };
      i++;
      const end = tokens[i++];
      if (end === '#REF!') return { error:end };
      if (!reference.test(end)) fail('#REF!');
      return { range: [token,end] };
    }
    if (!/^[A-Z_]/.test(token)) fail('#ERROR!');
    if ((token === 'TRUE' || token === 'FALSE') && tokens[i] !== '(') return { value: token === 'TRUE' };
    if (token.includes('.') && !token.startsWith('_XLFN.')) fail('#ERROR!');
    expect('(');
    const args = [];
    if (tokens[i] !== ')') {
      while (true) {
        args.push(expression(0, depth + 1));
        if (tokens[i] !== ',') break;
        i++;
      }
    }
    expect(')');
    return { name: token.replace(/^_XLFN\./, ''), args };
  }
  function expression(minimum, depth) {
    let left = atom(depth);
    while (tokens[i] === '%') { i++; left = {unary:'%', child:left}; }
    while (precedence[tokens[i]] >= minimum) {
      const op = tokens[i++];
      const right = expression(precedence[op] + Number(op !== '^'), depth + 1);
      left = { op, left, right };
    }
    return left;
  }
  const expr = expression(0, 0);
  if (i !== tokens.length) fail('#ERROR!');
  return expr;
}

function compare(a, op, b) {
  const numericPair = numeric(a) && numeric(b);
  const compareBlank = op !== '=' && op !== '<>' && ((a === '' && numeric(b)) || (b === '' && numeric(a)));
  if (numericPair || compareBlank) {
    a = Number(a); b = Number(b);
  } else {
    a = text(a).toLocaleLowerCase(); b = text(b).toLocaleLowerCase();
  }
  switch (op) {
    case '=': return a === b;
    case '<>': return a !== b;
    case '>': return a > b;
    case '<': return a < b;
    case '>=': return a >= b;
    case '<=': return a <= b;
    default: fail('#ERROR!');
  }
}

function criterion(value,budget) {
  const [, op = '=', target] = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(text(value));
  if (!['=','<>'].includes(op) || !/[?*~]/.test(target)) return item => compare(item, op, target);
  // Match spreadsheet wildcards without compiling any user-supplied regex.
  const one = Symbol(), many = Symbol(), pattern = [];
  const chars = [...target.toLocaleLowerCase()];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '~' && ['*','?','~'].includes(chars[i+1])) pattern.push(chars[++i]);
    else pattern.push(ch === '*' ? many : ch === '?' ? one : ch);
  }
  function matches(item) {
    if (typeof item !== 'string' || !item) return false;
    const input = [...item.toLocaleLowerCase()];
    let i = 0, p = 0, star = -1, retry = 0;
    while (i < input.length) {
      if (--budget.matches < 0) fail('#RANGE!');
      if (pattern[p] === many) { star = p++; retry = i; }
      else if (pattern[p] === one || input[i] === pattern[p]) { i++; p++; }
      else if (star >= 0) { p = star + 1; i = ++retry; }
      else return false;
    }
    while (pattern[p] === many) p++;
    return p === pattern.length;
  }
  return item => matches(item) === (op === '=');
}

function arithmetic(a, op, b) {
  if (op === '&') return bounded(text(a) + text(b));
  if (!'+-*/^'.includes(op)) return compare(a,op,b);
  const x = number(a), y = number(b);
  if (op === '/' && !y) fail('#DIV/0!');
  return op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : x ** y;
}

function evaluate(ast, read, budget) {
  function range(node) {
    if (!node.range) return { height:1, width:1, values:[scalar(node)] };
    const [[y,x], [v,u]] = node.range.map(id => {
      const [,col,row] = /^([A-Z]+)(\d+)$/.exec(id);
      return [+row,colIndex(col)];
    });
    const width = Math.abs(x-u) + 1, height = Math.abs(y-v) + 1;
    if (width * height > 100000 || (budget.left -= width * height) < 0) fail('#RANGE!');
    const values = [];
    for (let r = Math.min(y,v); r <= Math.max(y,v); r++)
      for (let c = Math.min(x,u); c <= Math.max(x,u); c++) values.push(read(colName(c) + r));
    return { height, width, values };
  }

  function scalar(node) {
    if (!node || --budget.left < 0) fail('#VALUE!');
    if (node.error) fail(node.error);
    if ('value' in node) return node.value;
    if (node.ref) return read(node.ref);
    if (node.range) fail('#VALUE!');
    if (node.unary) {
      const value = number(scalar(node.child));
      return node.unary === '%' ? value / 100 : node.unary === '-' ? -value : value;
    }
    if (node.op) return arithmetic(scalar(node.left), node.op, scalar(node.right));
    const {name,args} = node;
    const arg = i => scalar(args[i]);
    const int = i => Math.trunc(number(arg(i)));
    const count = (min,max = min) => { if (args.length < min || args.length > max) fail('#VALUE!'); };
    if (name === 'IF') { count(2,3); return truth(arg(0)) ? arg(1) : args.length === 3 ? arg(2) : false; }
    if (name === 'IFERROR') {
      count(2);
      try { return arg(0); }
      catch (error) { if (error.message === '#CYCLE!' || error.message === '#RANGE!') throw error; return arg(1); }
    }
    if (name === 'TRUE' || name === 'FALSE') { count(0); return name === 'TRUE'; }
    if (name === 'NOT') { count(1); return !truth(arg(0)); }
    if (name === 'AND' || name === 'OR') {
      count(1,255);
      const all = args.flatMap(item => range(item).values);
      return name === 'AND' ? all.every(truth) : all.some(truth);
    }
    if (['COUNTIF','SUMIF','AVERAGEIF','COUNTIFS','SUMIFS','AVERAGEIFS','MINIFS','MAXIFS'].includes(name)) {
      const multi = name.endsWith('IFS'), counter = name.startsWith('COUNT');
      const conditions = [];
      let data;
      if (!multi) {
        count(2,counter ? 2 : 3);
        const grid = range(args[0]);
        conditions.push({ grid, test:criterion(arg(1),budget) });
        data = args.length === 3 ? range(args[2]) : grid;
      } else {
        const offset = counter ? 0 : 1;
        count(offset+2,255);
        if ((args.length-offset) % 2) fail('#VALUE!');
        for (let i = offset; i < args.length; i += 2)
          conditions.push({ grid:range(args[i]), test:criterion(arg(i+1),budget) });
        data = counter ? conditions[0].grid : range(args[0]);
      }
      if (conditions.some(({grid}) => data.width !== grid.width || data.height !== grid.height)) fail('#VALUE!');
      let total = 0, n = 0, min = Infinity, max = -Infinity;
      for (let i = 0; i < data.values.length; i++) {
        if (!conditions.every(({grid,test}) => test(grid.values[i]))) continue;
        if (counter) { n++; continue; }
        if (!numeric(data.values[i])) continue;
        const x = Number(data.values[i]);
        total += x;
        min = Math.min(min,x);
        max = Math.max(max,x);
        n++;
      }
      if (counter) return n;
      if (name === 'MINIFS') return n ? min : 0;
      if (name === 'MAXIFS') return n ? max : 0;
      if (name.startsWith('SUM')) return total;
      return n ? total / n : fail('#DIV/0!');
    }
    if (name === 'VLOOKUP' || name === 'HLOOKUP') {
      count(3,4);
      const needle = arg(0), grid = range(args[1]), n = int(2);
      const vertical = name === 'VLOOKUP';
      const approx = args.length < 4 || truth(arg(3));
      if (n < 1 || n > (vertical ? grid.width : grid.height)) fail('#REF!');
      let found = -1;
      for (let i = 0; i < (vertical ? grid.height : grid.width); i++) {
        const value = grid.values[vertical ? i * grid.width : i];
        if (compare(value, '=', needle)) { found = i; break; }
        if (approx && value !== '' && compare(value, '<=', needle)) found = i;
      }
      if (found < 0) fail('#N/A');
      return grid.values[vertical ? found * grid.width + n - 1 : (n-1) * grid.width + found];
    }
    if (name === 'XLOOKUP') {
      count(3,4);
      const needle = arg(0), lookup = range(args[1]), data = range(args[2]);
      if (lookup.width !== data.width || lookup.height !== data.height || Math.min(lookup.width, lookup.height) !== 1) fail('#VALUE!');
      const index = lookup.values.findIndex(value => compare(value,'=',needle));
      return index >= 0 ? data.values[index] : args.length === 4 ? arg(3) : fail('#N/A');
    }
    if (name === 'INDEX') {
      count(2,3);
      const grid = range(args[0]), row = int(1), col = args.length === 3 ? int(2) : 1;
      if (row < 1 || col < 1 || row > grid.height || col > grid.width) fail('#REF!');
      return grid.values[(row-1)*grid.width + col-1];
    }
    if (name === 'MATCH') {
      count(2,3);
      const needle = arg(0), lookup = range(args[1]), mode = args.length === 3 ? int(2) : 1;
      if (![-1,0,1].includes(mode) || Math.min(lookup.width,lookup.height) !== 1) fail('#VALUE!');
      let index = -1;
      for (const [i,value] of lookup.values.entries()) {
        if (compare(value,'=',needle)) return i + 1;
        if (mode && compare(value,mode > 0 ? '<' : '>',needle)) index = i;
      }
      return index >= 0 ? index + 1 : fail('#N/A');
    }
    if (name === 'CONCAT' || name === 'CONCATENATE') {
      let result = '';
      for (const item of args) for (const value of range(item).values) result = bounded(result + text(value));
      return result;
    }
    if (name === 'LEFT' || name === 'RIGHT' || name === 'MID') {
      if (name === 'MID') count(3); else count(1,2);
      const input = [...text(arg(0))];
      const n = name === 'MID' ? int(2) : args.length > 1 ? int(1) : 1;
      const start = name === 'MID' ? int(1) - 1 : name === 'LEFT' ? 0 : Math.max(0,input.length - n);
      if (start < 0 || n < 0) fail('#VALUE!');
      return input.slice(start,start+n).join('');
    }
    if (['LEN','TRIM','LOWER','UPPER'].includes(name)) {
      count(1);
      const input = text(arg(0));
      return name === 'LEN' ? [...input].length : name === 'TRIM' ? input.trim().replace(/ +/g,' ') :
        name === 'LOWER' ? input.toLowerCase() : input.toUpperCase();
    }
    if (['ROUND','ROUNDUP','ROUNDDOWN'].includes(name)) {
      count(2);
      const x = number(arg(0)), scale = 10 ** Math.max(-15,Math.min(15,int(1)));
      const operation = name === 'ROUND' ? Math.round : name === 'ROUNDUP' ? Math.ceil : Math.floor;
      return Math.sign(x) * operation(Math.abs(x) * scale + (name === 'ROUND' ? Number.EPSILON * Math.abs(x) * scale : 0)) / scale;
    }
    if (['ABS','SQRT','INT'].includes(name)) {
      count(1);
      const n = number(arg(0));
      if (name === 'SQRT' && n < 0) fail('#NUM!');
      return name === 'ABS' ? Math.abs(n) : name === 'INT' ? Math.floor(n) : Math.sqrt(n);
    }
    if (name === 'POWER' || name === 'MOD') {
      count(2);
      const x = number(arg(0)), y = number(arg(1));
      if (name === 'POWER') return x ** y;
      return y ? x - y * Math.floor(x/y) : fail('#DIV/0!');
    }
    const raw = args.flatMap(item => range(item).values);
    if (name === 'COUNTA') return raw.filter(value => value !== '').length;
    if (name === 'COUNTBLANK') return raw.filter(value => value === '').length;
    const numbers = raw.filter(numeric).map(Number);
    if (name === 'COUNT') return numbers.length;
    if (name === 'MEDIAN') {
      if (!numbers.length) fail('#NUM!');
      numbers.sort((a,b) => a-b);
      const middle = Math.floor(numbers.length/2);
      return numbers.length % 2 ? numbers[middle] : (numbers[middle-1]+numbers[middle])/2;
    }
    if (name === 'MIN' || name === 'MAX')
      return numbers.length ? numbers.reduce((a,b) => name === 'MIN' ? Math.min(a,b) : Math.max(a,b)) : 0;
    if (name === 'PRODUCT') return numbers.length ? numbers.reduce((a,b) => a*b) : 0;
    const total = numbers.reduce((a,b) => a+b,0);
    if (name === 'SUM') return total;
    if (name === 'AVERAGE') return numbers.length ? total / numbers.length : fail('#DIV/0!');
    fail('#NAME?');
  }
  return scalar(ast);
}

export function calculate(key, cells, seen = new Set(), cache = new Map(), kinds) {
  const budget = { left: 350000, matches: 2000000 };
  function read(ref) {
    if (seen.has(ref)) fail('#CYCLE!');
    if (seen.size >= 256) fail('#RANGE!');
    const raw = String(cells[ref] ?? '');
    if (kinds?.[ref] === 's') return raw;
    if (!raw.startsWith('=')) {
      // A direct grid read keeps its spelling. References and lookups should
      // propagate numbers into numeric formats and native XLSX formula caches.
      if (ref !== key && /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw) && numeric(raw)) return Number(raw);
      return raw;
    }
    if (cache.has(ref)) return cache.get(ref);
    seen.add(ref);
    try {
      let value = evaluate(parse(raw.slice(1)),read,budget);
      if (typeof value === 'boolean') value = text(value);
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) fail('#NUM!');
        if (Math.abs(value) < 1e6) value = Math.round(value * 1e10) / 1e10;
      }
      cache.set(ref,value);
      return value;
    } finally { seen.delete(ref); }
  }
  try { return read(key); }
  catch (error) { return errorPattern.test(error.message) ? error.message : '#ERROR!'; }
}
