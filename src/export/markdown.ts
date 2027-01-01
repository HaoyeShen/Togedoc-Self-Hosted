type PMNode = {
  type?: string;
  text?: string;
  attrs?: Record<string, any>;
  marks?: Array<{ type: string; attrs?: Record<string, any> }>;
  content?: PMNode[];
};

function escapeMd(text: string): string {
  return text.replace(/([\\`*_{}[\]()#+\-.!|>])/g, "\\$1");
}

function formatMdUrl(raw: string): string {
  const url = String(raw || "").trim();
  if (!url) return "";
  return /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url;
}

function renderMarks(text: string, marks: PMNode["marks"] = []): string {
  if (!marks.length) return text;
  let out = text;
  const isCode = marks.some((m) => m.type === "code");
  if (isCode) {
    const ticks = out.includes("`") ? "``" : "`";
    out = `${ticks}${out}${ticks}`;
  }
  for (const mark of marks) {
    if (mark.type === "code") continue;
    if (mark.type === "bold") out = `**${out}**`;
    else if (mark.type === "italic") out = `*${out}*`;
    else if (mark.type === "strike") out = `~~${out}~~`;
    else if (mark.type === "underline") out = `<u>${out}</u>`;
    else if (mark.type === "superscript") out = `<sup>${out}</sup>`;
    else if (mark.type === "subscript") out = `<sub>${out}</sub>`;
    else if (mark.type === "link" && mark.attrs?.href) {
      out = `[${out}](${formatMdUrl(mark.attrs.href)})`;
    }
  }
  return out;
}

function renderInline(nodes: PMNode[] = [], footnotes: Array<{ id: string; text: string }>): string {
  return nodes
    .map((node) => {
      if (node.type === "text") {
        const raw = node.text || "";
        const hasCode = (node.marks || []).some((m) => m.type === "code");
        return renderMarks(hasCode ? raw : escapeMd(raw), node.marks);
      }
      if (node.type === "hardBreak") return "  \n";
      if (node.type === "image") {
        const alt = String(node.attrs?.alt || "图片").replace(/[\[\]]/g, "");
        return `![${alt}](${formatMdUrl(node.attrs?.src || "")})`;
      }
      if (node.type === "mathInline") {
        return `$${node.attrs?.latex || ""}$`;
      }
      if (node.type === "footnote" || node.type === "endnote") {
        const idx = footnotes.length + 1;
        footnotes.push({
          id: String(idx),
          text: String(node.attrs?.text || "").trim() || "脚注",
        });
        return `[^${idx}]`;
      }
      if (node.type === "wordReference") {
        return String(node.attrs?.label || "");
      }
      return renderInline(node.content, footnotes);
    })
    .join("");
}

function renderBlock(
  node: PMNode,
  footnotes: Array<{ id: string; text: string }>,
  indent = "",
): string {
  switch (node.type) {
    case "heading": {
      const level = Math.max(1, Math.min(6, Number(node.attrs?.level || 1)));
      return `${"#".repeat(level)} ${renderInline(node.content, footnotes)}`;
    }
    case "paragraph":
      return renderInline(node.content, footnotes);
    case "horizontalRule":
      return "---";
    case "pageBreak":
      return "\n---\n";
    case "codeBlock": {
      const lang = String(node.attrs?.language || "");
      const code = (node.content || []).map((c) => c.text || "").join("");
      const runs = code.match(/`+/g);
      const maxTicks = runs ? Math.max(...runs.map((r) => r.length)) : 0;
      const fence = "`".repeat(Math.max(3, maxTicks + 1));
      return `${fence}${lang}\n${code}\n${fence}`;
    }
    case "mathBlock": {
      const latex = String(node.attrs?.latex || "");
      return `$$\n${latex}\n$$`;
    }
    case "blockquote": {
      const inner = (node.content || [])
        .map((c) => renderBlock(c, footnotes))
        .join("\n\n");
      return inner
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
    }
    case "callout": {
      const tone = String(node.attrs?.tone || "info").toUpperCase();
      const inner = (node.content || [])
        .map((c) => renderBlock(c, footnotes))
        .join("\n\n");
      const lines = inner.split("\n").map((line) => `> ${line}`);
      return `> [!${tone}]\n${lines.join("\n")}`;
    }
    case "bulletList":
      return (node.content || [])
        .map((item) => {
          const text = (item.content || [])
            .map((c) => renderBlock(c, footnotes, indent + "  "))
            .join("\n" + indent + "  ");
          return `${indent}- ${text}`;
        })
        .join("\n");
    case "orderedList":
      return (node.content || [])
        .map((item, idx) => {
          const text = (item.content || [])
            .map((c) => renderBlock(c, footnotes, indent + "   "))
            .join("\n" + indent + "   ");
          return `${indent}${idx + 1}. ${text}`;
        })
        .join("\n");
    case "taskList":
      return (node.content || [])
        .map((item) => {
          const checked = item.attrs?.checked ? "x" : " ";
          const text = (item.content || [])
            .map((c) => renderBlock(c, footnotes, indent + "  "))
            .join("\n" + indent + "  ");
          return `${indent}- [${checked}] ${text}`;
        })
        .join("\n");
    case "image": {
      const alt = String(node.attrs?.alt || "图片").replace(/[\[\]]/g, "");
      return `![${alt}](${formatMdUrl(node.attrs?.src || "")})`;
    }
    case "table": {
      const rows = (node.content || []).map((row) =>
        (row.content || []).map((cell) =>
          (cell.content || [])
            .map((c) => renderBlock(c, footnotes))
            .join(" ")
            .replace(/(^|[^\\])\|/g, "$1\\|")
            .replace(/\n+/g, "<br>"),
        ),
      );
      if (!rows.length) return "";
      const colCount = Math.max(...rows.map((r) => r.length), 1);
      const padRow = (r: string[]) =>
        `| ${Array.from({ length: colCount }, (_, i) => r[i] || "").join(" | ")} |`;
      const header = padRow(rows[0]);
      const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
      const body = rows.slice(1).map(padRow);
      return [header, sep, ...body].join("\n");
    }
    default:
      return (node.content || [])
        .map((c) => renderBlock(c, footnotes, indent))
        .filter(Boolean)
        .join("\n\n");
  }
}

export function wordJsonToMarkdown(doc: PMNode): string {
  const footnotes: Array<{ id: string; text: string }> = [];
  const body = (doc?.content || [])
    .map((block) => renderBlock(block, footnotes))
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!footnotes.length) return body + "\n";
  const notes = footnotes.map((fn) => `[^${fn.id}]: ${fn.text}`).join("\n");
  return `${body}\n\n${notes}\n`;
}

export function downloadMarkdown(doc: PMNode, fileName: string) {
  const md = wordJsonToMarkdown(doc);
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const safe = (fileName || "未命名文档").replace(/[\\/:*?"<>|]/g, "_");
  link.href = url;
  link.download = safe.toLowerCase().endsWith(".md") ? safe : `${safe}.md`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
