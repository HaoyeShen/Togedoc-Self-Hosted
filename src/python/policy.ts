import { parser } from "@lezer/python";
import type { SyntaxNode } from "@lezer/common";

export const limits = {
  source: 16_384,
  input: 4096,
  output: 16_384,
  milliseconds: 2000,
};

const builtins = new Set(
  "print input range len int float str bool abs min max sum round".split(" "),
);
const structures = new Set(
  (
    "Script Body ExpressionStatement AssignStatement UpdateStatement IfStatement ForStatement WhileStatement " +
    "FunctionDefinition ReturnStatement PassStatement BreakStatement ContinueStatement StatementGroup " +
    "BinaryExpression UnaryExpression ParenthesizedExpression CallExpression ArgList ParamList " +
    "ArrayExpression TupleExpression MemberExpression Subscript"
  ).split(" "),
);
const operators = new Set(
  "= += -= *= /= //= %= **= + - * / // % ** == != < <= > >= and or not in is".split(
    " ",
  ),
);
const punctuation = new Set(["(", ")", "[", "]", ":", ",", ";"]);
const keywords = new Set(
  "if elif else for in while def return break continue pass True False None and or not is".split(
    " ",
  ),
);
const identifier = /^[\p{L}_][\p{L}\p{M}\p{N}_]*$/u;
const literal =
  /^(?:"(?:[^"\\\r\n]|\\[\\'"nrt])*"|'(?:[^'\\\r\n]|\\[\\'"nrt])*')$/u;
const decimal = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const basedInteger = /^0(?:[xX][\da-fA-F]+|[bB][01]+|[oO][0-7]+)$/;

// Emit only reviewed tokens. User identifiers live in a separate namespace, so
// an unbound name cannot fall back to a capability from the runtime's builtins.
export function prepareProgram(source: string): string {
  if (source.length > limits.source) throw Error("程序超过 16,384 个字符。");
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(source.replace(/\r/g, "")))
    throw Error("源码含有不支持的控制字符。");
  source = source.replace(/\r\n?/g, "\n");
  const root = parser.parse(source).topNode;
  const functions = new Set<string>();

  let count = 0,
    offset = 0;
  const output: string[] = [];
  const value = (node: SyntaxNode) => source.slice(node.from, node.to);
  const reject = (node: SyntaxNode, why: string): never => {
    const line = source.slice(0, node.from).split("\n").length;
    throw Error(`第 ${line} 行：${why}`);
  };
  for (let n = root.firstChild; n; n = n.nextSibling) {
    const fn = n.name === "FunctionDefinition" && n.getChild("VariableName");
    if (fn) functions.add(value(fn));
  }
  function gap(end: number) {
    const text = source.slice(offset, end);
    if (!/^[ \t\n]*$/.test(text)) throw Error("程序包含不支持的语法。");
    output.push(text);
  }
  function emit(node: SyntaxNode, text: string) {
    gap(node.from);
    output.push(text);
    offset = node.to;
  }
  function variable(name: string, node: SyntaxNode) {
    if (name === "__name__") return '"__main__"';
    if (
      !identifier.test(name) ||
      name.normalize("NFKC") !== name ||
      name.startsWith("__") ||
      builtins.has(name)
    )
      reject(node, "不支持该变量名称。");
    return "_tdv_" + name;
  }
  function visit(node: SyntaxNode, depth: number) {
    if (++count > 4096 || depth > 48) reject(node, "程序结构过于复杂。");
    if (node.type.isError) reject(node, "请检查 Python 语法。");
    const kind = node.name;
    const raw = value(node);
    if (kind === "Comment") {
      emit(node, "");
      return;
    }
    if (kind === "ImportStatement") reject(node, "简易运行不支持导入模块。");
    if (kind === "String") {
      if (!literal.test(raw))
        reject(node, "请使用普通的单引号或双引号字符串。");
      emit(node, raw);
      return;
    }
    if (kind === "Number") {
      if (raw.length > 100 || (!decimal.test(raw) && !basedInteger.test(raw)))
        reject(node, "不支持该数字写法。");
      emit(node, raw);
      return;
    }
    if (kind === "VariableName") {
      const args = node.parent;
      if (
        args?.name === "ArgList" &&
        node.nextSibling?.name === "AssignOp" &&
        args.parent?.firstChild &&
        value(args.parent.firstChild) === "print" &&
        ["sep", "end"].includes(raw)
      ) {
        emit(node, raw);
        return;
      }
      if (builtins.has(raw)) {
        if (
          args?.name !== "CallExpression" ||
          args.firstChild?.from !== node.from
        )
          reject(node, "内置函数只能直接调用。");
        emit(node, raw === "input" ? "_td_input" : raw);
        return;
      }
      emit(node, variable(raw, node));
      return;
    }
    if (kind === "CallExpression") {
      const callee = node.firstChild;
      if (
        callee?.name !== "VariableName" ||
        !(builtins.has(value(callee)) || functions.has(value(callee)))
      )
        reject(node, "只支持基础内置函数和本文件中的简单函数。");
    }
    if (kind === "FunctionDefinition" && node.parent?.name !== "Script")
      reject(node, "请在文件最外层定义函数。");
    if (kind === "MemberExpression" && !node.getChild("Subscript"))
      reject(node, "不支持访问对象属性或方法。");
    if (kind === "FormatString") {
      // Basic f-strings allow {name}; emit quoted literals and safe variable
      // references instead of giving a second parser an unchecked expression.
      if (!/^f(["'])([^\\\n\r]*)\1$/iu.test(raw))
        reject(node, "请使用单行 f 字符串。");
      const parts = raw.slice(2, -1).split(/(\{[^{}]*\})/u);
      const terms = parts.map((part, index) => {
        if (index % 2) return "str(" + variable(part.slice(1, -1), node) + ")";
        if (/[{}]/.test(part)) reject(node, "f 字符串仅支持 {变量名}。");
        return JSON.stringify(part);
      });
      emit(node, "(" + terms.join(" + ") + ")");
      return;
    }
    if (structures.has(kind)) {
      for (let n = node.firstChild; n; n = n.nextSibling) visit(n, depth + 1);
      return;
    }
    if (
      (["ArithOp", "CompareOp", "UpdateOp", "AssignOp"].includes(kind) &&
        operators.has(raw)) ||
      ((kind === "Boolean" || kind === "None" || keywords.has(kind)) &&
        keywords.has(raw)) ||
      (punctuation.has(kind) && raw === kind)
    ) {
      emit(node, raw);
      return;
    }
    reject(node, "简易运行不支持这段语法。");
  }
  visit(root, 0);
  gap(source.length);
  return output.join("");
}
